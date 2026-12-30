// Servidor de la simulación en vivo: lleva los valores ya emitidos desde el instructor hasta los estudiantes.
// Nunca recibe el caso ni lo que viene. Usa dos variables de Vercel: DATABASE_URL (Neon) e INSTRUCTOR_KEY.
//
// Tablas en Neon:
//   create table live_sessions (code text primary key, owner text not null, run int not null default 0,
//     total int not null default 0, cm_per_min real not null default 1, paper boolean not null default true,
//     seen_at timestamptz not null default now());
//   create table live_chunks (code text not null references live_sessions on delete cascade, run int not null,
//     start int not null, samples jsonb not null, primary key (code, run, start));
//
// `run` sube cada vez que el instructor parte de nuevo; `total` es cuántos valores se han recibido en esa partida.
// Cada valor viaja como tres números seguidos: FCF (o null), TOCO y 1 si se perdió la señal del TOCO.
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { neon } from '@neondatabase/serverless'

const sql = neon(process.env.DATABASE_URL!)
const EXPIRES_SEC = 600      // sin noticias del instructor por este tiempo, la simulación se borra
const NO_SIGNAL_SEC = 12     // y por este, los estudiantes ven «Sin señal»
const STREAM_MS = 280_000    // Vercel corta a los 300 s: se cierra antes y el navegador sigue donde iba
const MAX_VALUES = 3 * 20_000

const sha = (s: string) => createHash('sha256').update(s).digest()
const same = (a: string, b: string) => timingSafeEqual(sha(a), sha(b))
// Permiso de instructor: depende de la clave, así que al cambiarla en Vercel los anteriores dejan de servir.
const instructorToken = () => createHmac('sha256', process.env.INSTRUCTOR_KEY!).update('instructor').digest('hex')
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))
const reply = (status: number, body: object = {}) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const count = (v: unknown) => Number.isInteger(v) && (v as number) >= 0

export async function POST(request: Request) {
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return reply(400)
  const { action, code, owner } = body

  if (action === 'login') {
    if (typeof body.key === 'string' && same(body.key.trim().toLowerCase(), process.env.INSTRUCTOR_KEY!.trim().toLowerCase())) return reply(200, { token: instructorToken() })
    await sleep(1000) // hace inútil probar claves al azar
    return reply(401)
  }

  if (action === 'create') {
    if (typeof body.token !== 'string' || !same(body.token, instructorToken())) return reply(401)
    await sql`delete from live_sessions where seen_at < now() - make_interval(secs => ${EXPIRES_SEC})`
    const secret = randomBytes(24).toString('hex')
    for (let i = 0; i < 5; i++) {
      const fresh = String(randomInt(100_000, 1_000_000))
      const rows = await sql`insert into live_sessions (code, owner) values (${fresh}, ${sha(secret).toString('hex')}) on conflict do nothing returning code`
      if (rows.length) return reply(200, { code: fresh, owner: secret })
    }
    return reply(503)
  }

  if (typeof code !== 'string' || typeof owner !== 'string') return reply(400)
  const hash = sha(owner).toString('hex')

  if (action === 'push') {
    const { run, from, samples, cmPerMin, paper } = body
    if (!count(run) || !count(from) || !Array.isArray(samples) || samples.length % 3 || samples.length > MAX_VALUES || !(cmPerMin > 0 && cmPerMin < 10)) return reply(400)
    if (!samples.every(v => v === null || typeof v === 'number')) return reply(400)
    const n = samples.length / 3
    // Solo agrega al final. Si el envío no calza con lo que hay (se repitió o se perdió uno), no guarda nada
    // y devuelve cuántos valores tiene, para que el instructor siga desde ahí.
    const rows = await sql`
      with s as (
        select code, case when run = ${run}::int then total else 0 end as had from live_sessions
        where code = ${code} and owner = ${hash} and run <= ${run}::int and seen_at > now() - make_interval(secs => ${EXPIRES_SEC})
        for update
      ), u as (
        update live_sessions t set seen_at = now(), run = ${run}::int, cm_per_min = ${cmPerMin}::real, paper = ${!!paper}::boolean,
          total = s.had + case when s.had = ${from}::int then ${n}::int else 0 end
        from s where t.code = s.code returning t.total
      ), d as (
        delete from live_chunks c using s where c.code = s.code and c.run <> ${run}::int
      ), i as (
        insert into live_chunks select s.code, ${run}::int, ${from}::int, ${JSON.stringify(samples)}::jsonb from s where s.had = ${from}::int and ${n}::int > 0
      )
      select total from u`
    return rows.length ? reply(200, { total: rows[0].total }) : reply(410)
  }

  if (action === 'end') {
    await sql`delete from live_sessions where code = ${code} and owner = ${hash}`
    return reply(200)
  }
  return reply(400)
}

// Lo que ven los estudiantes: una respuesta que queda abierta y va entregando lo nuevo cada segundo.
// `after` (o Last-Event-ID, que el navegador manda solo al reconectarse) dice qué partida y cuántos valores ya tiene.
export function GET(request: Request) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code') ?? ''
  let [run, have] = (request.headers.get('last-event-id') ?? url.searchParams.get('after') ?? '').split(':').map(Number)
  if (!count(run) || !count(have)) { run = -1; have = 0 }

  let open = true
  request.signal.addEventListener('abort', () => { open = false })
  const text = new TextEncoder()
  const stream = new ReadableStream({
    async start(out) {
      const send = (event: string, data: object) => out.enqueue(text.encode(`event: ${event}\nid: ${run}:${have}\ndata: ${JSON.stringify(data)}\n\n`))
      const until = Date.now() + STREAM_MS
      let shown = '', quiet = 0, failures = 0
      try {
        out.enqueue(text.encode('retry: 1000\n\n'))
        while (open && Date.now() < until) {
          const rows = await sql`
            select s.run, s.cm_per_min, s.paper, extract(epoch from now() - s.seen_at)::float8 as idle,
              (select jsonb_agg(c.samples order by c.start) from live_chunks c
                where c.code = s.code and c.run = s.run and c.start >= case when s.run = ${run}::int then ${have}::int else 0 end) as chunks
            from live_sessions s where s.code = ${code}`.catch(() => null)
          if (!open) break
          if (!rows) { if (++failures > 5) break; await sleep(1000); continue } // la base de datos no respondió: insiste
          failures = 0
          const s = rows[0]
          if (!s || s.idle > EXPIRES_SEC) {
            if (s) await sql`delete from live_sessions where code = ${code} and seen_at < now() - make_interval(secs => ${EXPIRES_SEC})`.catch(() => {})
            send('over', {})
            break
          }
          if (s.run !== run) { run = s.run; have = 0; shown = '' }
          const samples = (s.chunks ?? []).flat(), from = have, signal = s.idle < NO_SIGNAL_SEC
          have += samples.length / 3
          const look = `${s.cm_per_min} ${s.paper} ${signal}`
          if (samples.length || look !== shown || ++quiet >= 4) { // si no hay nada nuevo, igual avisa que sigue conectado
            send('live', { run, from, samples, cmPerMin: s.cm_per_min, paper: s.paper, signal })
            shown = look; quiet = 0
          }
          await sleep(1000)
        }
      } catch { /* el estudiante cerró la página */ }
      try { out.close() } catch { /* ya estaba cerrada */ }
    },
    cancel() { open = false },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' } })
}
