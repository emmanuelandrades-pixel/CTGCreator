import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, useId, memo, createContext, useContext } from 'react'
import {
  ArrowLeft, Check, ChevronDown, Copy, Download, FolderOpen, LogOut, Maximize, Minus, MonitorUp, Moon, Pause, Play, Plus, RefreshCw, RotateCcw,
  SkipForward, SlidersHorizontal, SquarePen, Sun, TriangleAlert, Wifi, WifiOff, X, type LucideIcon,
} from 'lucide-react'

// ── Tema de interfaz ──────────────────────────────────────
// Colores tomados del logo. Regla: el celeste es solo de la FCF y el ámbar solo del TOCO;
// lo demás (botones, títulos, selección) va en azul o blanco.
const INK = '#12284a'
// Fondo azul sobre el que descansa el papel, igual en los dos temas.
const STAGE = 'radial-gradient(130% 120% at 70% 18%, #235078 0, #17365f 36%, #102646 74%, #0c1d38 100%)'
const ON_STAGE = { text: '#ffffff', muted: '#c3d5e4' }
const SCRIM = 'rgba(9,20,42,0.62)' // detrás de las ventanas
const SHADOW = '0 16px 34px -10px rgba(3,10,24,0.6)'
const OPEN_SHADOW = '0 6px 14px -9px rgba(9,24,50,0.45)' // bajo la fila abierta del panel

// El tema claro u oscuro cambia los paneles; es independiente del estilo del trazado (papel/pantalla).
interface UITheme {
  panelBg: string; headerText: string
  text: string; textMuted: string; textFaint: string
  border: string; borderStrong: string
  cardBg: string; inputBg: string; inputBorder: string; inputText: string
  accent: string; accentActive: string
  toggleOff: string
  exportPrimaryBg: string; onPrimary: string; exportSecondaryText: string
  fhr: string; fhrText: string; toco: string; tocoText: string // para líneas y barras; para letras
  warn: string
  field: string; fieldOnCard: string // fondo de los menús: sobre el panel y sobre una tarjeta abierta
  edge: string; edgeLine: string     // canto del panel, por donde sale el papel
}
const uiThemeLight: UITheme = {
  panelBg: '#eff4f8', headerText: INK,
  text: '#22395a', textMuted: '#4a6078', textFaint: '#566c84',
  border: '#d3dfe8', borderStrong: '#b9cad7',
  cardBg: '#ffffff', inputBg: '#ffffff', inputBorder: '#b9cad7', inputText: INK,
  accent: INK, accentActive: INK,
  toggleOff: '#a9bccb',
  exportPrimaryBg: INK, onPrimary: '#ffffff', exportSecondaryText: '#22395a',
  fhr: '#0f8fa8', fhrText: '#0b7489', toco: '#c87b14', tocoText: '#8f5608',
  warn: '#a3271b',
  field: '#ffffff', fieldOnCard: '#eff4f8', edge: '#dbe6ee', edgeLine: '#c4d4df',
}
const uiThemeDark: UITheme = {
  panelBg: '#0e1d36', headerText: '#ffffff',
  text: '#d3e0ec', textMuted: '#a9c1d6', textFaint: '#8fa9c1',
  border: '#1c3150', borderStrong: '#35517a',
  cardBg: '#14284a', inputBg: '#0a1730', inputBorder: '#35517a', inputText: '#ffffff',
  accent: '#e8f1f8', accentActive: '#ffffff',
  toggleOff: '#3d5a82',
  exportPrimaryBg: '#e8f1f8', onPrimary: INK, exportSecondaryText: '#d3e0ec',
  fhr: '#5cc6da', fhrText: '#6fd3e4', toco: '#f0ad4e', tocoText: '#f3b04c',
  warn: '#ffb0a3',
  field: '#172b4d', fieldOnCard: '#0a1730', edge: '#1b2f52', edgeLine: '#35517a',
}
const UICtx = createContext<UITheme>(uiThemeLight)
const useUI = () => useContext(UICtx)

// ── Canvas constants ──────────────────────────────────────
const FHR_TOP     = 22
const FHR_BOTTOM  = 262
const TOCO_TOP    = 280
const TOCO_BOTTOM = 370
const CANVAS_H    = 388
const PX_PER_MIN  = 60
const AXIS_W      = 44
const TRANSITION_MIN = 0.4

// ── Types ─────────────────────────────────────────────────
// Formas de desaceleración y de aceleración que se pueden elegir (nombres en decelShapes y ACCEL_SHAPES).
type DecelShape = 'natural'
  | 'u' | 'point' | 'double' | 'slow' | 'over' // barorreceptoras
  | 'v' | 'wide'                               // tardías y precoces
  | 'tub' | 'partial' | 'abrupt'               // prolongadas
type AccelShape = 'natural' | 'round' | 'double' | 'point' | 'flat' | 'slow'
interface Segment {
  id: number
  time: number
  baseline: number
  varAmp: number   // amplitud pico-a-valle de variabilidad, en lpm (se lee en la graduación)
  stv: number      // textura / STV a corto plazo: 0 = liso (sinusoidal) … 1 = dentado (saltatorio)
  artifact: number // 0–100, intensidad de pérdida real de señal (pen-up) desde este tramo
}
interface Decel {
  type: 'variable' | 'variableComplicated' | 'variableComplicatedDuration' | 'variableComplicatedDepth'
      | 'variableComplicatedAmplitude' | 'variableShoulders' | 'late' | 'early' | 'prolonged'
  time: number
  depth: number
  duration: number
  onset?: number    // 'variable'/complicadas/hombros: tiempo de caída (onset→nadir) en segundos, máx 29 ("caída abrupta")
                     // 'early'/'late': tiempo de caída en segundos, sin el límite de 29 (no son barorreceptoras)
  recovery?: number // tiempo de recuperación (nadir→basal) en segundos — incluye 'early'/'late'
  preShoulder?: number  // solo 'variableShoulders': amplitud del hombro previo, en lpm (15-30)
  postShoulder?: number // solo 'variableShoulders': amplitud del hombro posterior, en lpm (0-30)
  innerVar?: number     // solo 'late' (motor 2): variabilidad dentro de la desaceleración, en % de la del tramo (100 si falta)
  shape?: DecelShape    // motor 2; sin valor = la de siempre ('u', 'v' o 'tub'), como se dibujaban todas antes
  variant?: number      // número propio del evento: hace que «Natural» le dé siempre la misma forma
  // 'variableComplicated(Duration|Depth|Amplitude)' son la misma morfología (en U, con nadir bifásico) —
  // solo difieren en qué valor por defecto se precarga al elegirlas, según cuál de los 3 criterios
  // de la "regla de los 60" (duración ≥60s / nadir ≤60 lpm / amplitud ≥60 lpm) se quiere demostrar.
  // 'variableComplicated' (sin sufijo) se mantiene como alias por compatibilidad con JSON antiguos.
}
interface Accel {
  time: number      // minuto de inicio
  amplitude: number // altura en lpm sobre la basal
  duration: number  // duración en segundos
  shape?: AccelShape // motor 2; sin valor = la de siempre ('round')
  variant?: number   // igual que en Decel
}
// Formas de contracción que se pueden elegir (ver contractionWave).
type ContractionShape = 'natural' | 'bell' | 'slow' | 'plateau' | 'double' | 'pushing'
interface Contraction {
  time: number      // minuto del acmé
  duration: number  // en minutos
  amplitude: number // mmHg en el acmé, sobre el tono basal
  shape?: ContractionShape // sin valor = simétrica ('bell'), como se dibujaban todas antes
}
interface TocoSegment {
  id: number
  time: number
  tone: number     // tono uterino basal, en mmHg (hipotonía/hipertonía por tramo)
  noise: number    // 0–100, ruido fino continuo de la línea TOCO
  artifact: number // 0–100, probabilidad de pérdida real de señal (pen-up) del transductor
}
interface CTGConfig {
  segments: Segment[]
  accels: Accel[]
  duration: number
  decels: Decel[]
  contractions: Contraction[]
  activeSegTime: number
  paper: boolean             // estilo papel real (true) o pantalla oscura (false)
  tocoSegments: TocoSegment[]
  activeTocoSegTime: number
  highlight?: Highlight | null // franja que marca el elemento seleccionado (solo en pantalla)
  engine?: number            // motor que dibuja la FCF (ver ENGINE); sin valor = 1
  seed?: number              // motor 2: elige el dibujo. El mismo caso con la misma semilla se ve siempre igual
  cycling?: Cycling | null
}
interface Highlight { t0: number; t1: number; zone: 'fhr' | 'toco'; color: string }

// ── Cycling ───────────────────────────────────────────────
// Alternancia de reposo (variabilidad baja) y actividad (la del tramo), en minutos.
interface Cycling { start: number; rest: number; active: number; restVar: number } // restVar en lpm
// Medidos a término: reposo de 20 a 25 min y actividad de 40 a 60 (Timor-Tritsch 1978, Junge 1981);
// en trabajo de parto, reposo de 25 ± 11 min (Spencer 1986).
const CYCLING_DEFAULT: Cycling = { start: 10, rest: 25, active: 40, restVar: 4 }
const CYCLING_CHANGE = 1.5 // min que tarda en pasar de un estado al otro

// 0 = actividad, 1 = reposo.
function restLevel({ start, rest, active }: Cycling, t: number) {
  if (t < start) return 0
  const u = (t - start) % (rest + active)
  if (u >= rest) return 1 - smoothstep(0, CYCLING_CHANGE, u - rest)
  return start === 0 && t < rest ? 1 : smoothstep(0, CYCLING_CHANGE, u) // si parte en reposo, ya viene en reposo
}
function restPeriods({ start, rest, active }: Cycling, duration: number) {
  const out: [number, number][] = []
  for (let t = start; t < duration; t += rest + active) out.push([round2(t), round2(Math.min(t + rest, duration))])
  return out
}

// ── Maths ─────────────────────────────────────────────────
const hash       = (n: number) => { const s = Math.sin(n * 12.9898) * 43758.5453; return (s - Math.floor(s)) - 0.5 }
const smoothstep = (a: number, b: number, t: number) => { const x = Math.max(0, Math.min(1, (t - a) / (b - a))); return x * x * (3 - 2 * x) }
const clamp      = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const gaussian   = (x: number, c: number, w: number, a: number) => a * Math.exp(-0.5 * ((x - c) / w) ** 2)
const lerp       = (a: number, b: number, t: number) => a + (b - a) * t

const DURATION_MAX = 120 // minutos que puede durar un trazado

const FHR_MIN  = 30
const FHR_MAX  = 240
const fhrToPx  = (fhr: number) => FHR_TOP  + (FHR_MAX - fhr) / (FHR_MAX - FHR_MIN) * (FHR_BOTTOM - FHR_TOP)
const tocoToPx = (p: number)   => TOCO_BOTTOM - (p / 100) * (TOCO_BOTTOM - TOCO_TOP)

// ── Temas de render (papel real / pantalla oscura) ────────
function theme(paper: boolean) {
  return paper ? {
    bg: '#fffdfa',
    hMinor: 'rgba(226,128,120,0.34)', hMajor: 'rgba(205,82,74,0.55)',
    vMinor: 'rgba(226,128,120,0.32)', vMajor: 'rgba(205,82,74,0.55)',
    tocoSep: 'rgba(205,82,74,0.45)',  tocoH:  'rgba(226,128,120,0.30)',
    timeLabel: 'rgba(150,60,55,0.8)',
    fhrLabelBox: 'rgba(255,253,250,0.8)', fhrLabelText: 'rgba(150,60,55,0.8)',
    tocoLabel: 'rgba(120,80,30,0.9)',
    segLine: (a: boolean) => a ? 'rgba(37,99,235,0.7)' : 'rgba(37,99,235,0.3)',
    segTri:  (a: boolean) => a ? 'rgba(37,99,235,0.9)' : 'rgba(37,99,235,0.4)',
    segText: (a: boolean) => a ? '#2563eb' : 'rgba(37,99,235,0.55)',
    toco: 'rgba(40,40,52,0.9)', tocoFill: 'rgba(40,40,52,0.05)',
    fhr: '#151522', fhrGlow: 'rgba(0,0,0,0)', fhrGlowBlur: 0, fhrLineWidth: 1.0,
  } : {
    bg: '#050816',
    hMinor: 'rgba(71,85,105,0.20)',  hMajor: 'rgba(100,116,139,0.32)',
    vMinor: 'rgba(71,85,105,0.22)',  vMajor: 'rgba(100,116,139,0.42)',
    tocoSep: 'rgba(100,116,139,0.3)', tocoH:  'rgba(71,85,105,0.18)',
    timeLabel: 'rgba(100,116,139,0.65)',
    fhrLabelBox: 'rgba(30,41,59,0.85)', fhrLabelText: 'rgba(100,116,139,0.6)',
    tocoLabel: 'rgba(251,191,36,0.7)',
    segLine: (a: boolean) => a ? 'rgba(34,211,238,0.7)' : 'rgba(34,211,238,0.25)',
    segTri:  (a: boolean) => a ? 'rgba(34,211,238,0.9)' : 'rgba(34,211,238,0.35)',
    segText: (a: boolean) => a ? '#22d3ee' : 'rgba(34,211,238,0.5)',
    toco: 'rgba(251,191,36,0.9)', tocoFill: 'rgba(251,191,36,0.06)',
    fhr: '#6EE7FF', fhrGlow: 'rgba(110,231,255,0.3)', fhrGlowBlur: 1.5, fhrLineWidth: 1.2,
  }
}

const varLabel = (amp: number) => {
  if (amp < 2)   return 'Ausente'
  if (amp < 5)   return 'Mínima'
  if (amp <= 25) return 'Normal'
  return 'Marcada'
}
const stvLabel = (k: number) => {
  if (k < 0.12) return 'Liso · sinusoidal'
  if (k < 0.45) return 'Suave'
  if (k < 0.75) return 'Dentado'
  return 'Saltatorio'
}

// ── Segment interpolation ─────────────────────────────────
function getSegmentValues(segments: Segment[], t: number) {
  let idx = 0
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].time <= t) idx = i
    else break
  }
  const cur  = segments[idx]
  const next = segments[idx + 1]
  if (!next) return { baseline: cur.baseline, varAmp: cur.varAmp, stv: cur.stv, artifact: cur.artifact ?? 0 }
  const transStart = next.time - TRANSITION_MIN
  if (t >= transStart) {
    const p = smoothstep(0, 1, (t - transStart) / TRANSITION_MIN)
    return {
      baseline: lerp(cur.baseline, next.baseline, p),
      varAmp:   lerp(cur.varAmp, next.varAmp, p),
      stv:      lerp(cur.stv ?? 0.35, next.stv ?? 0.35, p),
      artifact: lerp(cur.artifact ?? 0, next.artifact ?? 0, p),
    }
  }
  return { baseline: cur.baseline, varAmp: cur.varAmp, stv: cur.stv ?? 0.35, artifact: cur.artifact ?? 0 }
}

// ── TOCO segment interpolation (tono/ruido/artefacto por tramo) ──
function getTocoSegmentValues(tocoSegments: TocoSegment[], t: number) {
  let idx = 0
  for (let i = 0; i < tocoSegments.length; i++) {
    if (tocoSegments[i].time <= t) idx = i
    else break
  }
  const cur  = tocoSegments[idx]
  const next = tocoSegments[idx + 1]
  if (!next) return { tone: cur.tone, noise: cur.noise, artifact: cur.artifact }
  const transStart = next.time - TRANSITION_MIN
  if (t >= transStart) {
    const p = smoothstep(0, 1, (t - transStart) / TRANSITION_MIN)
    return {
      tone:     lerp(cur.tone, next.tone, p),
      noise:    lerp(cur.noise, next.noise, p),
      artifact: lerp(cur.artifact, next.artifact, p),
    }
  }
  return { tone: cur.tone, noise: cur.noise, artifact: cur.artifact }
}

// Inicio que deja el nadir (la mitad de la duración) en su lugar respecto del acmé:
// precoz → coincide con él; tardía (quimiorreceptora) → LATE_LAG_MIN después.
const LATE_LAG_MIN = 1
const symmetricStart = (type: 'early' | 'late', acme: number, duration: number) =>
  Math.max(0.1, parseFloat((acme + (type === 'late' ? LATE_LAG_MIN : 0) - duration / 120).toFixed(2)))

// ── Valores por defecto al crear o cambiar el tipo de una desaceleración ──
// "Por defecto" = se precarga este valor al elegir el tipo, pero sigue
// siendo editable después (no queda bloqueado). El vínculo con la
// contracción es solo al momento del cambio de tipo, no un enlace vivo:
// si luego mueves esa contracción, esta desaceleración ya creada no la sigue.
function computeDecelTypeDefaults(
  newType: Decel['type'], current: Decel, index: number,
  decels: Decel[], contractions: Contraction[], segments: Segment[]
): Partial<Decel> {
  if (newType === 'early' || newType === 'late') {
    // Enganche por posición: la N-ésima precoz/tardía (contando solo las de
    // su mismo tipo que ya existan antes que ella en la lista) se alinea con
    // la N-ésima contracción.
    const rank = decels.slice(0, index).filter(d => d.type === newType).length
    const c = contractions[rank]
    const overrides: Partial<Decel> = newType === 'early' ? { duration: 80, depth: 30 } : { duration: 90, depth: 40 }
    if (c) overrides.time = symmetricStart(newType, c.time, overrides.duration!)
    return overrides
  }
  if (newType === 'prolonged') return { duration: 240, depth: 60 }
  if (newType === 'variableComplicatedDuration') return { duration: 90 }
  if (newType === 'variableComplicatedDepth') {
    // Nadir absoluto en 60 lpm: profundidad = basal vigente en ese punto − 60.
    const sv = getSegmentValues(segments, current.time)
    return { depth: Math.max(10, Math.round(sv.baseline - 60)) }
  }
  if (newType === 'variableComplicatedAmplitude') return { depth: 80 }
  return {}
}

// ── Modo Asistido: genera una propuesta de trazado a partir de
// descriptores clínicos de alto nivel ───────────────────────
// Determinista: los mismos parámetros y la misma versión siempre producen el
// mismo resultado (sin Math.random, igual que el resto del motor). Los eventos
// varían entre sí como en un parto real, en torno al valor pedido. El operador
// recibe esta propuesta ya cargada en modo Manual y puede seguir ajustándola
// con las herramientas de siempre.
type VarBand = 'ausente' | 'minima' | 'normal' | 'marcada'
type AccelBand = 'ninguna' | 'ocasionales' | 'frecuentes' | 'reactivo'
type ContrIntensidad = 'normal' | 'intensa'
type DecelSeveridad = 'leve' | 'moderada' | 'severa'
// Intermitentes: en <50% de las contracciones (1 de cada 3).
// Recurrentes: en >50% (todas).
type DecelFrecuencia = 'recurrentes' | 'intermitentes'

interface AssistedParams {
  duration: number
  baseline: number
  varBand: VarBand
  cycling: Cycling | null
  accelBand: AccelBand
  contrFreq10: number        // contracciones por 10 min
  contrIntensidad: ContrIntensidad
  contrForma: ContractionShape
  accelForma: AccelShape
  decelForma: DecelShape
  decelType: Decel['type'] | 'ninguna'
  decelSeveridad: DecelSeveridad
  decelFrecuencia: DecelFrecuencia
}

// Valores por defecto de una contracción (todos los modos).
const CONTR_FIRST_TIME = 1          // minuto de la primera
const CONTR_DEFAULT_DURATION = 0.5  // min
const CONTR_DEFAULT_AMPLITUDE = 75  // mmHg
const CONTR_DEFAULT_SHAPE: ContractionShape = 'natural'
const CONTR_SHAPES: { value: ContractionShape; label: string }[] = [
  { value: 'natural', label: 'Natural (cada una distinta)' },
  { value: 'bell',    label: 'Simétrica (campana)' },
  { value: 'slow',    label: 'Relajación lenta' },
  { value: 'plateau', label: 'Sostenida (en meseta)' },
  { value: 'double',  label: 'Doble (acoplada)' },
  { value: 'pushing', label: 'Con pujos (expulsivo)' },
]

// Formas de desaceleración y aceleración. Primero «Natural»; después la de siempre, que es la que se
// dibuja si el evento no trae forma. `share`: con qué frecuencia la elige «Natural», según 1.338
// eventos de partos reales (FHRMA).
interface ShapeOption<T> { value: T; label: string; share?: number }
const VARIABLE_SHAPES: ShapeOption<DecelShape>[] = [
  { value: 'natural', label: 'Natural (en U o en punta)' },
  { value: 'u',       label: 'En U', share: 0.6 },
  { value: 'point',   label: 'En punta (V)', share: 0.4 },
  // Las que siguen son signos clásicos de atipia: aparecen solo si se eligen.
  { value: 'double',  label: 'Dos valles (bifásica)' },
  { value: 'slow',    label: 'Recuperación lenta' },
  { value: 'over',    label: 'Con rebote (sobre la basal)' },
]
const GRADUAL_SHAPES: ShapeOption<DecelShape>[] = [
  { value: 'natural', label: 'Natural (V o fondo ancho)' },
  { value: 'v',       label: 'En V', share: 0.75 },
  { value: 'wide',    label: 'De fondo ancho', share: 0.25 },
]
const PROLONGED_SHAPES: ShapeOption<DecelShape>[] = [
  { value: 'natural', label: 'Natural (cada una distinta)' },
  { value: 'tub',     label: 'Pareja (en tina)', share: 0.16 },
  { value: 'partial', label: 'Con recuperaciones parciales', share: 0.68 },
  { value: 'abrupt',  label: 'Caída brusca y regreso lento', share: 0.16 },
]
const ACCEL_SHAPES: ShapeOption<AccelShape>[] = [
  { value: 'natural', label: 'Natural (cada una distinta)' },
  { value: 'round',   label: 'Redondeada', share: 0.58 },
  { value: 'double',  label: 'Doble', share: 0.17 },
  { value: 'point',   label: 'En punta', share: 0.12 },
  { value: 'flat',    label: 'En meseta', share: 0.05 },
  { value: 'slow',    label: 'Regreso lento', share: 0.08 },
]
const decelShapes = (type: Decel['type']) =>
  type === 'late' || type === 'early' ? GRADUAL_SHAPES
  : type === 'prolonged' ? PROLONGED_SHAPES
  : type === 'variableShoulders' ? VARIABLE_SHAPES.filter(o => o.value !== 'over') // ya tiene su hombro posterior
  : VARIABLE_SHAPES

// Al cambiar de tipo se conserva la forma si el nuevo también la tiene.
const keepShape = (type: Decel['type'], shape: DecelShape | undefined) =>
  shape === undefined || decelShapes(type).some(o => o.value === shape) ? shape : 'natural'

const ASSISTED_START: AssistedParams = {
  duration: 20, baseline: 140, varBand: 'normal', cycling: null, accelBand: 'ocasionales',
  contrFreq10: 3, contrIntensidad: 'normal', contrForma: CONTR_DEFAULT_SHAPE, accelForma: 'natural', decelForma: 'natural',
  decelType: 'ninguna', decelSeveridad: 'moderada', decelFrecuencia: 'recurrentes',
}

const VAR_BAND_VALUES: Record<VarBand, { varAmp: number; stv: number }> = {
  ausente: { varAmp: 1,    stv: 0.35 },
  minima:  { varAmp: 3.5,  stv: 0.35 },
  normal:  { varAmp: 14,   stv: 0.35 },
  marcada: { varAmp: 35,   stv: 0.45 },
}
// Profundidad media (lpm) según severidad. "Moderada" es el valor por defecto de cada tipo.
const severityDepth = (type: Decel['type'], sev: DecelSeveridad) => {
  const [leve, moderada, severa] =
    type === 'early' ? [20, 30, 45] : type === 'late' ? [20, 40, 55] : type === 'prolonged' ? [40, 60, 80] : [20, 35, 55]
  return { leve, moderada, severa }[sev]
}
const isRegla60 = (t: Decel['type']) =>
  t === 'variableComplicatedDuration' || t === 'variableComplicatedDepth' || t === 'variableComplicatedAmplitude'

function round2(n: number) { return parseFloat(n.toFixed(2)) }
const comma = (n: number) => String(round2(n)).replace('.', ',') // 2.5 → «2,5»

// Semilla: número que elige el dibujo de un caso. La versión 1 de una propuesta sale de sus propios
// parámetros; cada versión siguiente avanza un paso fijo, así que siempre se puede volver a la anterior.
const seedForVersion = (base: number, version: number) => base + (version - 1) * 1237
// Las formas elegidas y el cycling no entran en la semilla: cambiarlos deja igual el resto del caso.
const assistedSeed = ({ cycling, contrForma, accelForma, decelForma, ...p }: AssistedParams) => {
  let h = 7
  for (const ch of JSON.stringify(Object.entries(p).sort())) h = (h * 31 + ch.charCodeAt(0)) % 9973
  return h + 1
}
// Variación repetible entre −1 y 1 para el elemento i; `trait` separa una característica de otra.
const vary = (seed: number, trait: number, i: number) => 2 * hash(seed * 0.7193 + trait * 57.31 + i * 3.77)

// Forma con que de verdad se dibuja cada evento. La de «Natural» depende de la semilla y del número del
// evento: cambia con otra versión, pero no al moverlo, ajustarlo o quitar otro.
function drawnShape<T>(shape: T | undefined, options: ShapeOption<T>[], luck: number): T {
  if (shape === undefined) return options[1].value
  if (shape !== options[0].value) return shape
  return (options.find(o => (luck -= o.share ?? 0) < 0) ?? options[1]).value
}
const drawnDecelShape = (d: Decel, seed: number) => {
  // Tardías y precoces son uniformes: en un mismo trazado, todas las naturales salen iguales.
  const uniform = d.type === 'late' || d.type === 'early'
  const shape = drawnShape(d.shape, decelShapes(d.type), 0.5 + 0.5 * vary(seed, 13, uniform ? 0 : d.variant ?? 0))
  // Una V larga tendría que recuperarse muy lento, que es un signo de atipia: «Natural» no la usa.
  return d.shape === 'natural' && shape === 'point' && d.duration > 70 ? 'u' : shape
}
const drawnAccelShape = (a: Accel, seed: number) => drawnShape(a.shape, ACCEL_SHAPES, 0.5 + 0.5 * vary(seed, 14, a.variant ?? 0))
// Número para un evento que se agrega a esta lista.
const nextVariant = (list: { variant?: number }[]) => list.reduce((n, e, i) => Math.max(n, (e.variant ?? i) + 1), 0)

function buildAssistedContractions(p: AssistedParams, seed: number): Contraction[] {
  const spacing = 10 / p.contrFreq10
  // Cada contracción se corre un poco de su lugar, sin alterar la frecuencia pedida en cada
  // ventana de 10 min y dejando siempre 80 s o más entre dos acmés.
  const drift = Math.min(0.2 * spacing, 0.9, (spacing - 80 / 60) / 2)
  const [amplitude, spread] = p.contrIntensidad === 'intensa' ? [82, 6] : [CONTR_DEFAULT_AMPLITUDE, 12]
  const out: Contraction[] = []
  for (let i = 0; ; i++) {
    const time = round2(CONTR_FIRST_TIME + i * spacing + (i > 0 ? drift * vary(seed, 1, i) : 0))
    if (time >= p.duration - 0.3) return out
    out.push({
      time,
      duration: round2(CONTR_DEFAULT_DURATION * (1 + 0.2 * vary(seed, 2, i))),
      amplitude: Math.round(amplitude + spread * vary(seed, 3, i)),
      shape: p.contrForma,
    })
  }
}

// Desaceleración tal como aparece al agregarla, antes de aplicar los valores propios de su tipo.
const blankDecel = (type: Decel['type'], time: number): Decel => ({ type, time, depth: 35, duration: 45 })

// Una desaceleración por contracción elegida, cada una con su profundidad y duración.
function buildAssistedDecels(p: AssistedParams, contractions: Contraction[], segments: Segment[], seed: number): Decel[] {
  if (p.decelType === 'ninguna') return []
  const type  = p.decelType
  const usual = { ...blankDecel(type, 1), ...computeDecelTypeDefaults(type, blankDecel(type, 1), 0, [], [], segments) }
  const chosen = contractions.filter((_, i) => p.decelFrecuencia === 'recurrentes' || i % 3 === 0)
  const shallowest = 18                         // más de 15 lpm, para que cuente como desaceleración
  const deepest = Math.max(shallowest, p.baseline - 40) // el nadir no baja de 40 lpm
  const depthOf = (i: number) => {
    const v = vary(seed, 4, i)
    if (type === 'variableComplicatedDepth') return Math.round(usual.depth + 4 + 4 * v) // nadir entre 52 y 60 lpm
    if (type === 'variableComplicatedAmplitude') return Math.round(Math.max(62, Math.min(deepest, usual.depth * (1 + 0.15 * v))))
    const mean = isRegla60(type) ? usual.depth : severityDepth(type, p.decelSeveridad)
    return Math.round(clamp(mean * (1 + (type === 'prolonged' ? 0.25 : 0.35) * v), shallowest, deepest))
  }
  const form = (i: number) => ({ shape: p.decelForma, variant: i })
  const decels: Decel[] = []

  if (type === 'prolonged') {
    chosen.forEach((c, i) => {
      // Dura varios minutos: la siguiente espera a que la FCF se haya recuperado.
      const last = decels[decels.length - 1]
      if (last && c.time < last.time + last.duration / 60 + 1.5) return
      const duration = Math.max(180, Math.round(usual.duration * (1 + 0.25 * vary(seed, 5, i))))
      decels.push({ type, time: c.time, depth: depthOf(i), duration, ...form(i) })
    })
  } else if (type === 'early' || type === 'late') {
    chosen.forEach((c, i) => {
      // Siempre gradual (más de 30 s hasta el nadir) y sin montarse sobre la vecina.
      const gap = Math.min(...[chosen[i - 1], chosen[i + 1]].filter(Boolean).map(o => Math.abs(o.time - c.time) * 60))
      const duration = Math.floor(clamp(usual.duration * (1 + 0.28 * vary(seed, 5, i)), 62, gap - 6))
      decels.push({ type, time: symmetricStart(type, c.time, duration), depth: depthOf(i), duration, ...form(i) })
    })
  } else {
    chosen.forEach((c, i) => {
      // El nadir cae cerca del acmé, no siempre en el mismo punto.
      const onset = Math.round((isRegla60(type) ? 10 : 8) * (1 + 0.25 * vary(seed, 6, i)))
      const shift = Math.min(10, 24 / p.contrFreq10) * vary(seed, 8, i)
      decels.push({
        type, time: Math.max(0.1, round2(c.time + (shift - onset) / 60)), depth: depthOf(i),
        duration: Math.round(Math.max(type === 'variableComplicatedDuration' ? 62 : 25, usual.duration * (1 + 0.28 * vary(seed, 5, i)))),
        onset, recovery: Math.round(defaultRecovery(type, ENGINE) * (1 + 0.3 * vary(seed, 7, i))),
        ...(type === 'variableShoulders' ? { preShoulder: Math.round(18 + 3 * vary(seed, 9, i)) } : {}), ...form(i),
      })
    })
    const room = p.decelForma === 'over' ? 30 : 5 // s libres antes de la siguiente (el rebote necesita más)
    decels.forEach((d, i) => {
      if (decels[i + 1]) d.duration = Math.min(d.duration, Math.floor((decels[i + 1].time - d.time) * 60 - room))
    })
  }
  // Fuera las que el final del trazado cortaría antes del nadir.
  return decels.filter(d => d.time * 60 + Math.min(d.duration / 2, 90) <= p.duration * 60)
}

// Valores por defecto de una aceleración (todos los modos).
const ACCEL_DEFAULT_AMPLITUDE = 30  // lpm
const ACCEL_DEFAULT_DURATION  = 40  // s

function buildAssistedAccels(p: AssistedParams, decels: Decel[], seed: number): Accel[] {
  if (p.accelBand === 'ninguna') return []
  // La primera siempre en el min 5. Reactivo (criterio NST): al menos 2 en 20 min.
  const wanted: number[] = []
  if (p.accelBand === 'reactivo') for (let block = 0; block < p.duration; block += 20) wanted.push(block + 5, block + 13)
  else for (let t = 5; t < p.duration; t += p.accelBand === 'frecuentes' ? 4 : 10) wanted.push(t)

  // Tampoco van en los períodos de reposo del cycling.
  const busy = [...decels.map(d => elementSpan('decel', d)), ...(p.cycling ? restPeriods(p.cycling, p.duration) : [])]
  const out: Accel[] = []
  wanted.forEach((t, i) => {
    const amplitude = Math.round(ACCEL_DEFAULT_AMPLITUDE * (1 + 0.2  * vary(seed, 10, i)))
    const duration  = Math.round(ACCEL_DEFAULT_DURATION  * (1 + 0.25 * vary(seed, 11, i)))
    const ideal = i > 0 ? t + 0.5 * vary(seed, 12, i) : t
    // Si una desaceleración la taparía, se corre al hueco más cercano (hasta 4 min); si no hay, se omite.
    for (let k = 0; k <= 80; k++) {
      const time = round2(ideal + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.1)
      const end = time + duration / 60
      if (time < 0.5 || end > p.duration - 0.1 || busy.some(([a, b]) => time < b + 0.1 && end > a - 0.1)) continue
      out.push({ time, amplitude, duration, shape: p.accelForma, variant: i })
      busy.push([time - 0.4, end + 0.4])
      break
    }
  })
  return out.sort((a, b) => a.time - b.time)
}

// `version` cambia el dibujo completo (ondas y eventos) sin cambiar lo que se pidió.
function generateAssistedProposal(p: AssistedParams, version = 1): AssistedProposal {
  const seed = seedForVersion(assistedSeed(p), version)
  const segments: Segment[] = [{ id: 0, time: 0, baseline: p.baseline, ...VAR_BAND_VALUES[p.varBand], artifact: 0 }]
  const tocoSegments: TocoSegment[] = [{ id: 0, time: 0, tone: 10, noise: 15, artifact: 0 }]
  const contractions = buildAssistedContractions(p, seed)
  const decels = buildAssistedDecels(p, contractions, segments, seed)
  const accels = buildAssistedAccels(p, decels, seed)
  return { segments, accels, decels, contractions, tocoSegments, seed, cycling: p.cycling }
}
interface AssistedProposal {
  segments: Segment[]; accels: Accel[]; decels: Decel[]; contractions: Contraction[]; tocoSegments: TocoSegment[]; seed: number
  cycling: Cycling | null
}

// ── Importar / nombrar casos ──────────────────────────────
interface CaseFile {
  name?: string
  segments: Segment[]; accels: Accel[]; duration: number
  decels: Decel[]; contractions: Contraction[]; tocoSegments: TocoSegment[]
  engine: number; seed: number; cycling: Cycling | null
}

const DECEL_TYPES: Decel['type'][] = [
  'variable', 'variableComplicated', 'variableComplicatedDuration', 'variableComplicatedDepth',
  'variableComplicatedAmplitude', 'variableShoulders', 'late', 'early', 'prolonged',
]

// Solo acepta el formato que exporta la versión actual; devuelve el motivo si no calza.
function parseCaseFile(text: string): { ok: true; data: CaseFile } | { ok: false; error: string } {
  let raw: any
  try { raw = JSON.parse(text) } catch { return { ok: false, error: 'El archivo no es un JSON válido.' } }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'El archivo no contiene un trazado.' }

  const isNum = (v: any) => typeof v === 'number' && Number.isFinite(v)
  const checkList = (key: string, fields: string[], nonEmpty = false): string | null => {
    const list = raw[key]
    if (!Array.isArray(list)) return `Falta la lista "${key}".`
    if (nonEmpty && list.length === 0) return `La lista "${key}" está vacía.`
    for (let i = 0; i < list.length; i++) {
      for (const f of fields) if (!isNum(list[i]?.[f])) return `"${key}" n.º ${i + 1}: falta el campo "${f}" o no es un número.`
    }
    return null
  }

  if (!isNum(raw.duration)) return { ok: false, error: 'Falta la duración del trazado ("duration").' }
  const err =
    checkList('segments', ['id', 'time', 'baseline', 'varAmp', 'stv', 'artifact'], true) ??
    checkList('accels', ['time', 'amplitude', 'duration']) ??
    checkList('decels', ['time', 'depth', 'duration']) ??
    checkList('contractions', ['time', 'duration', 'amplitude']) ??
    checkList('tocoSegments', ['id', 'time', 'tone', 'noise', 'artifact'], true)
  if (err) return { ok: false, error: `${err} Este archivo no corresponde al formato actual de CTG Creator.` }

  const badType = (raw.decels as any[]).findIndex(d => !DECEL_TYPES.includes(d.type))
  if (badType >= 0) return { ok: false, error: `Desaceleración n.º ${badType + 1}: tipo desconocido ("${raw.decels[badType].type}").` }

  const badShape = (name: string, list: any[], shapes: (e: any) => { value: string }[]) => {
    const i = list.findIndex(e => e.shape !== undefined && !shapes(e).some(o => o.value === e.shape))
    return i < 0 ? null : `${name} n.º ${i + 1}: forma desconocida ("${list[i].shape}").`
  }
  const shapeErr =
    badShape('Contracción', raw.contractions, () => CONTR_SHAPES) ??
    badShape('Desaceleración', raw.decels, d => decelShapes(d.type)) ??
    badShape('Aceleración', raw.accels, () => ACCEL_SHAPES)
  if (shapeErr) return { ok: false, error: shapeErr }

  // Los primeros archivos traían "cycling" como sí/no, de una función que ya no existe: se ignora.
  const cy = raw.cycling && typeof raw.cycling === 'object' ? raw.cycling : null
  if (cy && !(['start', 'rest', 'active', 'restVar'].every(k => isNum(cy[k])) && cy.start >= 0 && cy.rest >= 1 && cy.active >= 1 && cy.restVar >= 0))
    return { ok: false, error: 'Los valores de "cycling" no son válidos.' }

  const byTime = <T extends { time: number }>(l: T[]) => [...l].sort((a, b) => a.time - b.time)
  return {
    ok: true,
    data: {
      name: typeof raw.name === 'string' ? raw.name : undefined,
      duration: raw.duration,
      segments: byTime(raw.segments), tocoSegments: byTime(raw.tocoSegments),
      accels: raw.accels, decels: raw.decels, contractions: raw.contractions,
      // Sin marca = guardado antes del motor 2: se sigue dibujando con el original.
      engine: raw.engine === ENGINE ? ENGINE : 1,
      seed: isNum(raw.seed) ? raw.seed : 1,
      cycling: cy && { start: cy.start, rest: cy.rest, active: cy.active, restVar: cy.restVar },
    },
  }
}

// Nombre de archivo a partir del nombre del caso (sin caracteres que los sistemas rechazan).
function caseFileName(name: string, ext: string) {
  const clean = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 80)
  return `${clean || 'trazado-ctg'}.${ext}`
}

// ── Selección de elementos en el trazado ──────────────────
type ElementKind = 'decel' | 'accel' | 'contr'
interface Selection { kind: ElementKind; index: number; source: 'trace' | 'card' | 'guide' }
const FIRST_CARDS: Record<ElementKind, number> = { decel: 0, accel: 0, contr: 0 }
const HIGHLIGHT_COLOR: Record<ElementKind, string> = {
  decel: 'rgba(15,143,168,0.14)', accel: 'rgba(15,143,168,0.14)', contr: 'rgba(217,140,36,0.18)',
}

const DECEL_SHORT_NAME: Record<Decel['type'], string> = {
  variable: 'Barorreceptora simple',
  variableComplicated: 'Barorreceptora complicada',
  variableComplicatedDuration: 'Barorreceptora complicada (duración)',
  variableComplicatedDepth: 'Barorreceptora complicada (nadir)',
  variableComplicatedAmplitude: 'Barorreceptora complicada (amplitud)',
  variableShoulders: 'Barorreceptora con hombros',
  late: 'Quimiorreceptora', early: 'Precoz', prolonged: 'Prolongada',
}

// Minutos que ocupa cada elemento en el trazado (para ubicarlo y resaltarlo).
function elementSpan(kind: ElementKind, el: Decel | Accel | Contraction): [number, number] {
  if (kind === 'contr') {
    const c = el as Contraction
    // Cuántas duraciones se ve antes y después del acmé.
    const [before, after] = { natural: [1, 1.4], bell: [1, 1], slow: [0.8, 1.7], plateau: [1, 1], double: [1, 2.3], pushing: [1.1, 1.1] }[c.shape ?? 'bell']
    return [c.time - Math.max(before * c.duration, 0.4), c.time + Math.max(after * c.duration, 0.4)]
  }
  if (kind === 'accel') { const a = el as Accel; return [a.time, a.time + a.duration / 60] }
  const d = el as Decel
  const pre = d.type === 'variableShoulders' ? 14 / 60 : 0, post = d.shape === 'over' ? (OVERSHOOT_SEC - OVERSHOOT_LEAD) / 60 : 0
  return [d.time - pre, d.time + d.duration / 60 + post]
}

// Busca el elemento bajo el minuto t de la zona clickeada (FCF: desaceleraciones y
// aceleraciones; TOCO: contracciones). Si hay varios, gana el de centro más cercano.
function hitTestElement(
  t: number, zone: 'fhr' | 'toco', decels: Decel[], accels: Accel[], contractions: Contraction[]
): { kind: ElementKind; index: number } | null {
  const TOL = 0.1
  const lists: [ElementKind, (Decel | Accel | Contraction)[]][] =
    zone === 'fhr' ? [['decel', decels], ['accel', accels]] : [['contr', contractions]]
  let best: { kind: ElementKind; index: number; dist: number } | null = null
  for (const [kind, list] of lists) {
    list.forEach((el, index) => {
      const [a, b] = elementSpan(kind, el)
      if (t < a - TOL || t > b + TOL) return
      const dist = Math.abs(t - (a + b) / 2)
      if (!best || dist < best.dist) best = { kind, index, dist }
    })
  }
  return best ? { kind: best.kind, index: best.index } : null
}

function elementLabel(kind: ElementKind, index: number, decels: Decel[]) {
  if (kind === 'decel') return `Desaceleración ${index + 1}, ${DECEL_SHORT_NAME[decels[index].type].toLowerCase()}`
  if (kind === 'accel') return `Aceleración ${index + 1}`
  return `Contracción ${index + 1}`
}

// ── Motor 1 (original) ────────────────────────────────────
// Lo usan los casos guardados sin marca de motor (ver fhrSampler): no cambiar sus fórmulas.
// Modelo de variabilidad de dos componentes, calibrado contra papel real (1 cm/min):
//   - slow  = ondulación lenta (variabilidad a largo plazo, LTV)
//   - beat  = jitter fino (variabilidad a corto plazo, STV)
// Cada componente está normalizado para que su banda pico-a-valle POR MINUTO sea 1,
// por lo que `amp` (varAmp) = amplitud pico-a-valle en lpm → se lee directo en la
// graduación (ej. 28 lpm ≈ 2,8 celdas de 10 lpm). El mezclador `k` (STV/textura)
// va de 0 (liso, sinusoidal) a 1 (dentado, saltatorio); corr(k) mantiene la banda
// constante al cambiar la textura. Referencias CTU-CHB: reducida ~4, normal ~15, marcada ~40.
const SLOW_NORM = 1.697
const BEAT_NORM = 0.836
// BEAT_PERIOD controla la separación de los "dientes" del jitter: ruido de valor
// (hash en rejilla gruesa + smoothstep) en vez de ruido por píxel. P=1.2 → ~6.5
// dientes/min, como en trazados reales (1001 min19-21), evitando el aspecto de
// serrucho con dientes demasiado juntos que daba el hash por píxel (~60/min).
const BEAT_PERIOD = 1.2
const valueNoise = (x: number) => {
  const i = Math.floor(x / BEAT_PERIOD)
  const f = x / BEAT_PERIOD - i
  const u = f * f * (3 - 2 * f)
  return hash(i) + (hash(i + 1) - hash(i)) * u
}
const variabilityAt = (x: number, amp: number, k: number) => {
  const slow = (Math.sin(x / 17) + 0.6 * Math.sin(x / 6.3) + 0.4 * Math.sin(x / 2.7)) / SLOW_NORM
  const beat = valueNoise(x) / BEAT_NORM
  const corr = 1 / Math.sqrt((1 - k) * (1 - k) + k * k)
  return ((1 - k) * slow + k * beat) * corr * amp
}

// ── Deceleration drop ─────────────────────────────────────
function decelDropAt(t: number, x: number, decels: Decel[]) {
  let drop = 0
  decels.forEach((d, i) => {
    const seed   = i * 47.3
    const depth  = d.depth
    const durMin = d.duration / 60
    const startT = d.time
    const endT   = startT + durMin
    let contrib = 0

    if (d.type === 'variable') {
      // Calibrado contra variables "simples" reales (CTU-CHB, ej. caso 1020):
      // onset más abrupto que la recuperación (barorreceptor: oclusión rápida,
      // reapertura algo más lenta), nadir irregular (no una ondulación fina y
      // pareja, sino saltos bruscos de ~20-30% de la profundidad — reutiliza
      // el value-noise del motor de variabilidad para esa textura "sucia"), y
      // un pequeño rebote (overshoot) sobre la basal justo al recuperar.
      const onsetRamp = Math.min(d.onset ?? 8, 29) / 60
      const recovRamp = Math.min(d.recovery ?? 12, 45) / 60
      const overshootW = 14 / 60
      if (t >= startT && t < startT + onsetRamp) {
        const p = (t - startT) / onsetRamp
        const smooth = smoothstep(0, 1, p) * depth
        // irregularidad en la caída: envolvente sin(pi*p) para que sea 0 en los
        // extremos (sin discontinuidad) y máxima a mitad de camino
        const jitter = valueNoise(x * 0.9 + seed * 7) * depth * 0.12 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (t >= startT + onsetRamp && t < endT - recovRamp) {
        const coarse = valueNoise(x * 0.6 + seed * 3) * 0.26
        const fine   = hash(x * 1.1 + seed) * 0.08
        contrib = depth * (1 + coarse + fine)
      } else if (t >= endT - recovRamp && t < endT) {
        // la recuperación no tiene el límite de "abrupta" del onset (<30s) — en
        // la literatura suele ser más lenta e irregular que la caída, e incluso
        // puede superar los 30s sin dejar de ser una variable "simple".
        const p = (endT - t) / recovRamp
        const smooth = smoothstep(0, 1, p) * depth
        const jitter = valueNoise(x * 0.7 + seed * 11) * depth * 0.14 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (t >= endT && t < endT + overshootW) {
        const p = (t - endT) / overshootW
        contrib = -Math.min(9, depth * 0.12) * Math.sin(Math.PI * p)
      }

    } else if (d.type === 'variableComplicated' || d.type === 'variableComplicatedDuration'
            || d.type === 'variableComplicatedDepth' || d.type === 'variableComplicatedAmplitude') {
      // Variable complicada: nadir bifásico (cae, rebote parcial, cae de nuevo)
      // + recuperación lenta, calibrado contra 1016 Ep.B (min 56.6-58.1) y 1024
      // Ventana 2 (min 61-62.7). Mismo onset abrupto que la simple, pero el
      // "plateau" tiene dos valles con un rebote parcial (no completo) entre
      // ellos, y por defecto una recuperación más lenta.
      // Las 3 variantes con sufijo (Duration/Depth/Amplitude) son esta MISMA
      // morfología — solo cambia qué valor por defecto trae precargado cada
      // una, para demostrar uno de los 3 criterios de la "regla de los 60"
      // (duración ≥60s / nadir ≤60 lpm / amplitud ≥60 lpm). Ver computeDecelTypeDefaults.
      const onsetRamp = Math.min(d.onset ?? 10, 29) / 60
      const recovRamp = Math.min(d.recovery ?? 25, 45) / 60
      const overshootW = 14 / 60
      const plateauStart = startT + onsetRamp
      const plateauEnd = endT - recovRamp
      const plateau = Math.max(0.01, plateauEnd - plateauStart)
      const bounceLevel = 0.5 // fracción de la profundidad en el rebote parcial (más alto = rebote más sutil)
      const t_n1     = plateauStart + plateau * 0.26
      const riseDur  = Math.min(plateau * 0.10, 5 / 60)
      const t_bpeak  = t_n1 + riseDur
      const holdDur  = Math.min(plateau * 0.05, 2.5 / 60)
      const t_bhold  = t_bpeak + holdDur
      const fallDur  = Math.min(plateau * 0.07, 3.5 / 60)
      const t_n2s    = t_bhold + fallDur

      if (t >= startT && t < startT + onsetRamp) {
        const p = (t - startT) / onsetRamp
        const smooth = smoothstep(0, 1, p) * depth
        const jitter = valueNoise(x * 0.9 + seed * 7) * depth * 0.12 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (t >= startT + onsetRamp && t < endT - recovRamp) {
        let levelFrac: number
        if (t < t_n1) levelFrac = 1
        else if (t < t_bpeak) levelFrac = lerp(1, bounceLevel, smoothstep(t_n1, t_bpeak, t))
        else if (t < t_bhold) levelFrac = bounceLevel
        else if (t < t_n2s)   levelFrac = lerp(bounceLevel, 1, smoothstep(t_bhold, t_n2s, t))
        else levelFrac = 1
        const coarse = valueNoise(x * 0.6 + seed * 3) * 0.22
        const fine   = hash(x * 1.1 + seed) * 0.07
        contrib = Math.max(0, depth * levelFrac * (1 + coarse + fine))
      } else if (t >= endT - recovRamp && t < endT) {
        const p = (endT - t) / recovRamp
        const smooth = smoothstep(0, 1, p) * depth
        const jitter = valueNoise(x * 0.7 + seed * 11) * depth * 0.14 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (t >= endT && t < endT + overshootW) {
        const p = (t - endT) / overshootW
        contrib = -Math.min(9, depth * 0.12) * Math.sin(Math.PI * p)
      }

    } else if (d.type === 'variableShoulders') {
      // Barorreceptora con hombros: aceleración breve ANTES de la caída
      // (calibrado contra 1024, ambas ventanas: pico +15-18 lpm justo cuando
      // la UC empieza a subir, cayendo abruptamente después). El resto de la
      // forma (onset/nadir/recuperación) es igual a la simple.
      const onsetRamp = Math.min(d.onset ?? 8, 29) / 60
      const recovRamp = Math.min(d.recovery ?? 12, 45) / 60
      const preW = 14 / 60
      const postW = 16 / 60
      const preAmp  = d.preShoulder ?? 16
      const postAmp = d.postShoulder ?? 0

      if (t >= startT - preW && t < startT) {
        const p = (t - (startT - preW)) / preW
        contrib = -preAmp * Math.sin(Math.PI * p)
      } else if (t >= startT && t < startT + onsetRamp) {
        const p = (t - startT) / onsetRamp
        const smooth = smoothstep(0, 1, p) * depth
        const jitter = valueNoise(x * 0.9 + seed * 7) * depth * 0.12 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (t >= startT + onsetRamp && t < endT - recovRamp) {
        const coarse = valueNoise(x * 0.6 + seed * 3) * 0.26
        const fine   = hash(x * 1.1 + seed) * 0.08
        contrib = depth * (1 + coarse + fine)
      } else if (t >= endT - recovRamp && t < endT) {
        const p = (endT - t) / recovRamp
        const smooth = smoothstep(0, 1, p) * depth
        const jitter = valueNoise(x * 0.7 + seed * 11) * depth * 0.14 * Math.sin(Math.PI * p)
        contrib = Math.max(0, smooth + jitter)
      } else if (postAmp > 0 && t >= endT && t < endT + postW) {
        const p = (t - endT) / postW
        contrib = -postAmp * Math.sin(Math.PI * p)
      }

    } else if (d.type === 'late' || d.type === 'early') {
      // Tardía (quimiorreceptora) y precoz (espejo) comparten la misma forma —
      // SIEMPRE simétrica: caída y recuperación valen cada una la mitad de la
      // duración total configurada (sin meseta intermedia posible, a propósito,
      // para que editar "Duración" nunca desarme la simetría). La única
      // diferencia clínica entre ambas es DÓNDE cae el nadir respecto del acmé
      // de la contracción asociada — eso se resuelve al crear/cambiar el tipo
      // (ver computeDecelTypeDefaults), fijando el `time` de inicio; acá solo
      // se dibuja la forma ya posicionada.
      const onsetRamp = durMin / 2
      const recovRamp = durMin / 2
      const plateauStart = startT + onsetRamp
      const plateauEnd = endT - recovRamp
      if (t >= startT && t < plateauStart) {
        contrib = smoothstep(0, 1, (t - startT) / onsetRamp) * depth
      } else if (t >= plateauStart && t < plateauEnd) {
        contrib = depth + hash(x * 0.2 + seed) * depth * 0.05
      } else if (t >= plateauEnd && t <= endT) {
        contrib = smoothstep(0, 1, (endT - t) / recovRamp) * depth
      }

    } else if (d.type === 'prolonged') {
      const ramp = 0.25
      if (t >= startT && t < startT + ramp)
        contrib = smoothstep(0, 1, (t - startT) / ramp) * depth
      else if (t >= startT + ramp && t < endT - ramp)
        contrib = depth + hash(x * 0.2 + seed) * depth * 0.05
      else if (t >= endT - ramp && t <= endT)
        contrib = smoothstep(0, 1, (endT - t) / ramp) * depth
    }

    if (Math.abs(contrib) > Math.abs(drop)) drop = contrib
  })
  return drop
}

// ── Aceleración (subida sobre la basal) ───────────────────
function accelRiseAt(t: number, x: number, accels: Accel[]) {
  let rise = 0
  accels.forEach((a, i) => {
    const seed   = i * 31.7
    const durMin = a.duration / 60
    const startT = a.time
    const endT   = startT + durMin
    if (t >= startT && t <= endT) {
      const p     = (t - startT) / durMin        // 0..1
      const shape = Math.sin(p * Math.PI)         // hump redondeado 0..1..0
      const eased = Math.pow(shape, 0.7)          // ascenso algo más marcado, cima redondeada
      rise = Math.max(rise, a.amplitude * eased + hash(x * 0.5 + seed) * a.amplitude * 0.05)
    }
  })
  return rise
}

// ── Artefacto / pérdida de señal ──────────────────────────
// Modela la pérdida de contacto típica del registro real (la madre se mueve).
// Intensidad por punto de quiebre (0-100, ver Segment.artifact / TocoSegment.artifact):
// escala puramente multiplicativa (sin piso aditivo) para que 0% sea trazo
// perfectamente limpio y 100% deje el trazado casi ilegible (~88% de pérdida).
// Determinista (sin Math.random), reproducible.
function signalLost(t: number, level: number) {
  if (level <= 0) return false
  const p = level / 100
  // zonas "malas" cada ~15 s; solo algunas se degradan
  const zone = hash(Math.floor(t * 4) * 0.13) + 0.5
  if (zone > 0.94 * p) return false
  // dentro de una zona mala, huecos en sub-tramos de ~2.5 s
  const sub = hash(Math.floor(t * 24) * 1.7) + 0.5
  return sub < 0.94 * p
}
function artifactNoise(t: number, x: number, level: number) {
  const p = level / 100
  let n = hash(x * 1.3) * 3 * p              // ruido leve continuo
  const zone = hash(Math.floor(t * 4) * 0.13) + 0.5
  if (zone < 0.94 * p) {                     // spikes ocasionales en zonas malas
    const spike = hash(x * 2.7)
    if (Math.abs(spike) > 0.42) n += spike * 18 * p
  }
  return n
}

// ── TOCO: ruido de línea y artefacto ──────────────────────
// La traza de TOCO real nunca es perfectamente lisa: hay un temblor fino
// continuo (tono uterino inquieto, respiración materna) más picos altos
// ocasionales (roce/golpe del cinturón) que `tocoNoiseAt` reproduce como
// dos componentes independientes, cada uno escalado puramente desde 0 (sin
// piso aditivo) para que 0% sea línea lisa y 100% muestre picos marcados,
// claramente visibles sobre la escala 0-100 de la banda. `tocoSignalLost`
// modela aparte la pérdida real de señal del transductor externo (se
// despega/mueve el cinturón) igual que `signalLost` para la FCF: el trazo
// se interrumpe (pen-up) en vez de solo añadir ruido.
const tocoNoiseAt = (x: number, amt: number) => {
  const p = amt / 100
  const n1 = hash(x * 0.05) * 1.5
  const n2 = hash(x * 0.37) * 0.7
  let n = (n1 + n2) * 3 * p                       // temblor fino continuo
  const spike = hash(x * 2.7)
  if (Math.abs(spike) > 0.38) n += spike * 30 * p // picos altos ocasionales
  return n
}
function tocoSignalLost(t: number, level: number) {
  if (level <= 0) return false
  const p = level / 100
  const zone = hash(Math.floor(t * 3) * 0.19) + 0.5
  if (zone > 0.94 * p) return false
  const sub = hash(Math.floor(t * 20) * 1.3) + 0.5
  return sub < 0.94 * p
}

// ── Motor 2 ───────────────────────────────────────────────
// Calibrado con partos reales: 66 registros de la base FHRMA (Lille), con cada evento marcado
// por expertos, y 552 de la base CTU-UHB (Brno). El dibujo sale solo del caso y de su semilla.

// Ruido suave que no se repite: un valor al azar cada `period` segundos, unidos por una curva.
// `stream` elige la secuencia. Promedio 0, desviación estándar 1.
const computeNoise = (x: number, period: number, stream: number) => {
  const u = x / period, i = Math.floor(u), f = u - i
  const knot = (j: number) => hash((i + j) * 1.618 + stream * 37.719 + period * 3.1)
  const a = knot(-1), b = knot(0), c = knot(1), d = knot(2)
  return (b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))) / 0.262
}
// La pantalla pide siempre los mismos segundos enteros: se recuerdan, para que mover una barra
// en un trazado largo no obligue a calcular toda la línea otra vez.
const noiseMemo = new Map<number, Map<number, Float64Array>>() // stream → period → valor en cada segundo
const noise = (x: number, period: number, stream: number) => {
  if (!(x >= 0 && x < DURATION_MAX * 60 && Number.isInteger(x))) return computeNoise(x, period, stream)
  let byPeriod = noiseMemo.get(stream)
  if (!byPeriod) {
    if (noiseMemo.size >= 60) noiseMemo.clear() // otros casos u otras versiones ya vistas
    noiseMemo.set(stream, byPeriod = new Map())
  }
  let values = byPeriod.get(period)
  if (!values) byPeriod.set(period, values = new Float64Array(DURATION_MAX * 60).fill(NaN))
  const known = values[x]
  return known === known ? known : (values[x] = computeNoise(x, period, stream)) // NaN = aún sin calcular
}
const ease = (p: number) => smoothstep(0, 1, p)
// Rasgo propio de un evento que empieza en el segundo x; cambia de a poco al moverlo.
const eventTrait = (x: number, stream: number, spread: number) => spread * clamp(noise(x, 100, stream), -1.8, 1.8)

// Variabilidad: siete capas de ruido, de la más lenta a la más rápida. Por capa, su separación en
// segundos y su peso con textura (STV) lisa 0 %, normal 35 % y saltatoria 100 %. Los pesos de la normal
// reproducen el ritmo de ventanas reales tranquilas, donde destacan las ondas de 3 a 8 por minuto.
const NORMAL_TEXTURE = 0.35
const VAR_LAYERS = [
  [60, 0.84, 0.84, 0.05], [30, 0.55, 0.40, 0.05], [15, 0.45, 0.20, 0.05], [8, 0.35, 0.23, 0.05],
  [4.5, 0.10, 0.34, 0.40], [2.6, 0, 0.25, 0.90], [1.5, 0, 0.19, 0.10],
]
// Ganancia según la textura, para que la amplitud pedida sea la que se lee en el papel (banda de cada minuto).
const GAIN_BY_TEXTURE = [[0, 0.469], [0.12, 0.469], [0.2, 0.437], [0.35, 0.379], [0.55, 0.314], [0.75, 0.269], [1, 0.26]]
const textureGain = (k: number) => {
  const j = Math.max(1, GAIN_BY_TEXTURE.findIndex(([limit]) => k <= limit))
  const [k0, g0] = GAIN_BY_TEXTURE[j - 1], [k1, g1] = GAIN_BY_TEXTURE[j]
  return lerp(g0, g1, (k - k0) / (k1 - k0))
}
const variability2 = (x: number, amp: number, texture: number, seed: number) => {
  const k = clamp(texture, 0, 1)
  const jagged01 = clamp((k - NORMAL_TEXTURE) / (1 - NORMAL_TEXTURE), 0, 1)
  // Los dientes finos vienen en ráfagas y la amplitud crece y se calma de a poco; el saltatorio es más parejo.
  const uneven = 1 - 0.9 * jagged01
  const burst = clamp(1 + 0.4 * uneven * noise(x, 16, seed + 31), 0.5, 2)
  const swell = clamp(1 + 0.2 * uneven * noise(x, 75, seed + 4), 0.55, 1.7)
  let sum = 0, power = 0
  VAR_LAYERS.forEach(([period, smooth, normal, jagged], j) => {
    const w = k < NORMAL_TEXTURE ? lerp(smooth, normal, k / NORMAL_TEXTURE) : lerp(normal, jagged, jagged01)
    sum += w * noise(x, period, seed + j * 3 + 1) * (j >= 4 ? burst : 1)
    power += w * w
  })
  const irregular = sum / Math.sqrt(power) * swell * textureGain(k)
  // «Liso · sinusoidal»: bajo 12 % aparece una onda regular de unos 4 ciclos por minuto (FIGO: 3 a 5).
  const regular = 1 - smoothstep(0, 0.12, k)
  const sine = regular > 0 ? 0.5 * Math.sin(2 * Math.PI * x / 15 + 0.35 * noise(x, 40, seed + 8)) : 0
  return amp * lerp(irregular, sine, regular)
}
// La basal real no es una recta: ondula unos lpm cada pocos minutos (menos si la variabilidad es baja).
const wander = (x: number, amp: number, seed: number) =>
  2.6 * clamp(0.35 + amp * 0.054, 0.35, 1.15) * noise(x, 170, seed + 5)

// Un evento listo para dibujar (tiempos en segundos).
interface Wave {
  from: number; to: number
  down: boolean                            // true: baja la FCF; false: la sube
  size: number                             // lpm pedidos
  exact: boolean                           // si el trazo debe llegar justo a `size`
  scale: number
  at: (x: number, amp: number) => number   // altura en el segundo x (≥ 0); `amp` = variabilidad del tramo
  keep: (x: number) => number              // parte de la variabilidad que sigue viva adentro (0–1)
}

const isComplicated = (type: Decel['type']) => type.startsWith('variableComplicated')
const bump = (from: number, width: number, size: number): Wave => ({
  from, to: from + width, down: false, size, exact: false, scale: 1, keep: () => 1,
  at: x => size * Math.sin(Math.PI * clamp((x - from) / width, 0, 1)),
})

// Lomo suave (una recuperación parcial, un descenso entre dos cimas): 1 en `at`, 0 a `half` de ahí.
const hump = (x: number, at: number, half: number) => Math.cos(Math.PI / 2 * clamp((x - at) / half, -1, 1)) ** 2

// Segundos que dura el rebote de «Con rebote», desde poco antes del fin de la desaceleración.
const OVERSHOOT_SEC = 42, OVERSHOOT_LEAD = 4

// Segundos de caída y de recuperación que le tocan a una desaceleración según su forma (la tarjeta los muestra).
function decelTimes(d: Decel, shape: DecelShape, seed: number): { fall: number; rise: number } {
  const dur = d.duration
  // Siempre simétricas, con el nadir justo en la mitad.
  if (d.type === 'late' || d.type === 'early') return { fall: dur / 2, rise: dur / 2 }
  if (d.type === 'prolonged') {
    if (shape === 'partial') return { fall: Math.min(0.14 * dur, 32), rise: Math.min(0.2 * dur, 50) }
    if (shape === 'abrupt') return { fall: Math.min(0.12 * dur, 18), rise: dur - Math.min(0.26 * dur, 45) }
    return { fall: Math.min(0.27 * dur, 75), rise: Math.min(0.36 * dur, 110) } // cae en cerca de un minuto y vuelve más lento
  }
  const wantFall = Math.min(d.onset ?? (isComplicated(d.type) ? 10 : 8), 29)
  const wantRise = Math.min(d.recovery ?? defaultRecovery(d.type, 2), 45)
  if (shape === 'point') {
    // El nadir llega antes de los 30 s, para que siga siendo abrupta, y de ahí vuelve directo.
    const fall = Math.min(0.43 + eventTrait(d.time * 60, seed + 27, 0.04), 25 / dur) * dur
    return { fall, rise: dur - fall }
  }
  if (shape === 'slow') {
    const fall = Math.min(wantFall, dur / 4)
    return { fall, rise: dur - fall - Math.min(6, 0.1 * dur) }
  }
  if (shape === 'double') return { fall: Math.min(wantFall, 0.22 * dur), rise: Math.min(25, 0.24 * dur) }
  // Si no caben ambas, se acorta primero la recuperación (sin escalón ni bajar de media duración).
  const fall = Math.min(wantFall, Math.max(dur - wantRise, dur / 2))
  return { fall, rise: Math.min(wantRise, dur - fall) }
}

function decelWaves(d: Decel, seed: number): Wave[] {
  const from = d.time * 60, dur = d.duration, depth = d.depth
  const shape = drawnDecelShape(d, seed), { fall, rise } = decelTimes(d, shape, seed), bottom = dur - fall - rise
  const trait = (k: number, spread: number) => eventTrait(from, seed + 23 + k, spread)
  const wave = (at: Wave['at'], keep: Wave['keep'] = () => 1): Wave =>
    ({ from, to: from + dur, down: true, size: depth, exact: true, scale: 1, at, keep })
  // Avance 0→1 en la caída, 1 en el fondo y 1→0 en la recuperación.
  const progress = (x: number) => clamp(Math.min((x - from) / fall, (from + dur - x) / rise), 0, 1)
  // Irregularidad propia del evento; con poca variabilidad la caída sale lisa.
  const rough = (x: number, slow: number, fast: number) => slow * noise(x, 6.5, seed + 20) + fast * noise(x, 2.4, seed + 21)
  const liveliness = (amp: number) => clamp(amp / 12, 0, 1.25)

  if (d.type === 'late' || d.type === 'early') {
    const inner = d.type === 'late' ? clamp((d.innerVar ?? 100) / 100, 0, 1) : 1
    // De fondo ancho: también parte y termina de a poco, pero llega antes al fondo y ondula menos.
    const wide = shape === 'wide', [slow, fast] = wide ? [0.04, 0.02] : [0.065, 0.03]
    const body = (p: number) => wide ? Math.pow(ease(p / 0.74), 0.8) : 0.75 * ease(p) + 0.25 * p
    return [wave(
      (x, amp) => {
        const p = progress(x)
        return depth * Math.max(0, body(p)
          + Math.sin(Math.PI / 2 * p) * rough(x, slow, fast) * liveliness(amp) * inner)
      },
      x => 1 - (1 - inner) * Math.min(1, 3 * progress(x)),
    )]
  }

  if (d.type === 'prolonged') {
    // Recuperaciones parciales: una cada minuto y medio de fondo, cada una de distinta altura y ancho.
    const n = Math.max(1, Math.round(bottom / 90)), own = (k: number, stream: number) => noise(from + k * 97, 45, seed + stream)
    const partials = shape !== 'partial' ? [] : [...Array(n).keys()].map(k => ({
      at: from + fall + bottom * (k + 0.52 + 0.12 * own(k, 23)) / n,
      half: Math.min(30 + 7 * own(k, 24), 0.5 * bottom / n),
      size: clamp(0.56 + 0.12 * own(k, 25), 0.42, 0.76),
    }))
    const sway = shape === 'abrupt' ? 0.05 : 0.09 // cuánto ondula abajo
    return [wave((x, amp) => {
      const p = progress(x)
      const body = shape === 'abrupt' && x > from + fall ? Math.pow(p, 1.1) : 0.6 * ease(p) + 0.4 * p
      const level = 1 - Math.max(0, ...partials.map(q => q.size * hump(x, q.at, q.half)))
      return depth * Math.max(0, body * level * (0.95 + sway * noise(x, 24, seed + 22))
        + Math.min(1, 1.6 * p) * rough(x, 0.05, 0.022) * liveliness(amp))
    })]
  }

  // Barorreceptoras: caída abrupta, fondo irregular y recuperación más lenta que la caída.
  // Complicada: nadir bifásico, con una recuperación parcial que vuelve a caer.
  const reboundW = clamp(bottom * 0.35, 0, 12), reboundAt = from + fall + bottom * 0.26
  const rebound = isComplicated(d.type) ? 0.45 * clamp(reboundW / 10, 0, 1) : 0
  // Dos valles: una recuperación parcial grande y un segundo valle algo menos hondo.
  const midAt = from + (0.46 + trait(0, 0.035)) * dur, midHalf = clamp(0.19 * dur, 4, 22)
  const midSize = 0.68 + trait(1, 0.07), second = Math.min(1, 0.89 + trait(2, 0.07))
  const level = (x: number) =>
    shape === 'double' ? lerp(1, second, smoothstep(midAt - midHalf, midAt + midHalf, x)) * (1 - midSize * hump(x, midAt, midHalf))
    : shape === 'point' || shape === 'slow' ? 1
    : 1 - rebound * Math.sin(Math.PI * clamp((x - reboundAt) / (reboundW || 1), 0, 1)) ** 2
  const body = (x: number, p: number) => {
    if (shape === 'point') return x < from + fall ? 0.3 * ease(p) + 0.7 * p : Math.pow(p, 1.25 + 0.3 * smoothstep(70, 150, dur) + trait(0, 0.1))
    if (shape === 'slow' && x >= from + fall) return Math.pow(p, 1.1 + trait(0, 0.12))
    return x < from + fall ? ease(p) : 0.5 * ease(p) + 0.5 * p
  }
  const waves = [wave((x, amp) => {
    const p = progress(x)
    return Math.max(0, depth * body(x, p) * level(x)
      + Math.min(depth, 45) * Math.min(1, 1.5 * p) * rough(x, 0.11, 0.06) * (0.35 + 0.65 * liveliness(amp))
        * (shape === 'point' ? 1 - 0.6 * p ** 3 : 1)) // la punta, nítida
  })]
  if (d.type === 'variableShoulders') {
    waves.push(bump(from - 14, 14, d.preShoulder ?? 16))
    if (d.postShoulder) waves.push(bump(from + dur, 16, d.postShoulder))
  } else if (shape === 'over') {
    // Rebote: pasa sobre la basal y vuelve de a poco, sin importar cuánto haya bajado.
    const start = from + dur - OVERSHOOT_LEAD, size = Math.min(17 + trait(0, 2), 0.8 * depth), top = 0.3 + trait(1, 0.04)
    waves.push({ ...bump(start, OVERSHOOT_SEC, size), at: x => {
      const u = clamp((x - start) / OVERSHOOT_SEC, 0, 1)
      return size * (u < top ? ease(u / top) : 1 - ease((u - top) / (1 - top)))
    } })
  } else if (shape !== 'slow') waves.push(bump(from + dur, 14, Math.min(9, depth * 0.12))) // pequeño rebote al recuperar
  return waves
}

function accelWave(a: Accel, seed: number): Wave {
  const from = a.time * 60, dur = a.duration
  const shape = drawnAccelShape(a, seed), round = shape === 'round'
  const trait = (k: number, spread: number) => eventTrait(from, seed + 63 + k, spread)
  const peak = clamp(0.44 + 0.13 * noise(from, 45, seed + 62), 0.25, 0.7) // la cima no siempre queda al medio
  const tip = clamp(peak, 0.36, 0.58), early = 0.21 + trait(0, 0.03)                                    // en punta y regreso lento
  const dipAt = 0.5 + trait(1, 0.05), dip = 0.54 + trait(2, 0.07), second = 0.95 + trait(3, 0.07)       // doble
  const side = clamp(7 / dur, 0.15, 0.3), tilt = trait(1, 0.05)                                         // en meseta
  const envelope = (x: number) => {
    const u = clamp((x - from) / dur, 0, 1)
    if (shape === 'point') return Math.max(0, u < tip ? u / tip : (1 - u) / (1 - tip)) ** 1.15
    if (shape === 'slow') return u < early ? ease(u / early) : 1 - ((u - early) / (1 - early)) ** 1.3 // sube rápido y vuelve de a poco
    if (shape === 'flat') return Math.min(ease(u / side), ease((1 - u) / side)) * (1 + tilt * (2 * u - 1))
    if (shape === 'double') return Math.min(ease(u / 0.2), ease((1 - u) / 0.22)) * lerp(1, second, smoothstep(dipAt - 0.23, dipAt + 0.23, u))
      * (1 - dip * hump(u, dipAt, 0.23))
    return Math.max(0, Math.sin(Math.PI * (u < peak ? 0.5 * u / peak : 0.5 + 0.5 * (u - peak) / (1 - peak))))
  }
  return {
    from, to: from + dur, down: false, size: a.amplitude, exact: true, scale: 1,
    at: x => {
      const e = envelope(x)
      const ripple = e * (0.15 * noise(x, 9, seed + 60) + 0.045 * noise(x, 3, seed + 61))
      // Las formas nuevas ondulan menos que la redondeada, para que se distingan.
      return a.amplitude * Math.max(0, round ? 0.94 * Math.pow(e, 0.7) + ripple : 0.94 * e + (shape === 'flat' ? 0.3 : 0.45) * ripple)
    },
    keep: x => 1 - (shape === 'flat' ? 0.75 : 0.5) * envelope(x), // si no, una onda del fondo podría borrarle la cima
  }
}

// ── FCF en el tiempo ──────────────────────────────────────
// Devuelve la función que da la FCF (lpm) en el minuto t = segundo x, o null donde no hay señal.
// La usan por igual la pantalla y el PNG.
//
// Motores: 1 = el original. Lo usan los casos guardados sin marca de motor: NO cambiar sus
//              funciones (variabilityAt, decelDropAt, accelRiseAt) o dejarían de verse como se guardaron.
//          2 = el actual. Lo usa todo caso nuevo.
const ENGINE = 2
const defaultRecovery = (type: Decel['type'], engine: number) => isComplicated(type) ? 25 : engine >= 2 ? 20 : 12

function fhrSampler(config: CTGConfig): (t: number, x: number) => number | null {
  const { segments, decels, accels, cycling } = config
  const valuesAt = (t: number) => {
    const sv = getSegmentValues(segments, t)
    return cycling && sv.varAmp > cycling.restVar ? { ...sv, varAmp: lerp(sv.varAmp, cycling.restVar, restLevel(cycling, t)) } : sv
  }
  if ((config.engine ?? 1) < 2) return (t, x) => {
    const sv = valuesAt(t)
    // artefacto: pérdida de señal, con la intensidad del tramo activo en este instante
    if (sv.artifact > 0 && signalLost(t, sv.artifact)) return null
    const v    = variabilityAt(x * 0.5, sv.varAmp, sv.stv)
    const drop = decelDropAt(t, x, decels)
    const rise = accelRiseAt(t, x, accels)
    const fhr  = drop > 15
      ? sv.baseline - drop + hash(x * 0.9) * (sv.varAmp * 0.15)
      : sv.baseline + v - drop + rise
    return sv.artifact > 0 ? fhr + artifactNoise(t, x, sv.artifact) : fhr
  }

  const seed = config.seed ?? 1
  const waves = [...decels.flatMap(d => decelWaves(d, seed)), ...accels.map(a => accelWave(a, seed))]
  const background = (x: number, amp: number, k: number, keep: number) =>
    wander(x, amp, seed) + variability2(x, amp, k, seed) * keep

  // Cada evento se ajusta al fondo que le toca para que su punto extremo quede justo en
  // basal ± lo pedido: si la tarjeta dice 40 lpm, en el papel se leen 40. Y si la línea vecina
  // ya venía corrida hacia ese lado, sube lo necesario para que igual se distinga de ella.
  for (const w of waves) {
    if (!w.exact) continue
    const sign = w.down ? -1 : 1
    let near = 0, n = 0 // nivel medio de la línea visible en el minuto de antes y el de después
    for (let k = 4; k <= 60; k += 4) for (const x of [w.from - k, w.to + k]) {
      if (x < 0 || x > config.duration * 60) continue
      const sv = valuesAt(x / 60)
      near += background(x, sv.varAmp, sv.stv ?? 0.35, 1); n++
    }
    near /= n || 1
    const visible = Math.min(w.size, Math.max(17, (w.down ? 0.75 : 0.9) * w.size))
    let top = 0, exact = Infinity, seen = Infinity
    for (let x = Math.ceil(w.from); x <= w.to; x++) {
      const sv = valuesAt(x / 60)
      const h = w.at(x, sv.varAmp)
      if (h <= 0) continue
      const bg = sign * background(x, sv.varAmp, sv.stv ?? 0.35, w.keep(x))
      top   = Math.max(top, h)
      exact = Math.min(exact, (w.size - bg) / h)
      seen  = Math.min(seen, (visible + sign * near - bg) / h)
    }
    if (top > 0) w.scale = clamp(Math.max(exact, seen), 0.6 * w.size / top, 1.6 * w.size / top)
  }

  const shift = seedShift(config)
  return (t, x) => {
    const sv = valuesAt(t)
    if (sv.artifact > 0 && signalLost(t + shift / 60, sv.artifact)) return null
    let fall = 0, lift = 0, keep = 1
    for (const w of waves) {
      if (x <= w.from || x >= w.to) continue
      const h = w.at(x, sv.varAmp) * w.scale
      if (w.down) fall = Math.max(fall, h)
      else lift = Math.max(lift, h)
      keep = Math.min(keep, w.keep(x))
    }
    // Durante una desaceleración no se dibujan aceleraciones ni hombros encima.
    const fhr = sv.baseline + background(x, sv.varAmp, sv.stv ?? 0.35, keep) - fall + lift * (1 - smoothstep(0, 15, fall))
    return sv.artifact > 0 ? fhr + artifactNoise(t + shift / 60, x + shift, sv.artifact) : fhr
  }
}
// Corrimiento (s) con que la semilla cambia también los huecos de señal y el ruido del TOCO.
const seedShift = (config: CTGConfig) => (config.engine ?? 1) < 2 ? 0 : (config.seed ?? 1) * 3660

// ── TOCO en el tiempo ─────────────────────────────────────
// Contracción lista para dibujar (tiempos en minutos, altura en mmHg).
interface ContractionWave { from: number; to: number; at: (t: number) => number }

// Formas vistas en 1.351 contracciones de 62 partos (FHRMA). En todas, el acmé cae en `time` y llega
// justo a `amplitude`, y la duración es, como siempre, cerca del ancho a media altura.
function contractionWave(c: Contraction, seed: number): ContractionWave {
  const shape = c.shape ?? 'bell', sigma = c.duration * 0.48
  if (shape === 'bell') return { from: c.time - 9 * sigma, to: c.time + 9 * sigma, at: t => gaussian(t, c.time, sigma, c.amplitude) }

  const half = 1.1774 * sigma // del acmé a media altura
  // Rasgo propio de esta contracción; cambia de a poco al moverla.
  const luck = (trait: number, spread: number) => eventTrait(c.time * 60, seed + 80 + trait, spread)
  // Colina de altura 1 que a ±1 mide la mitad: flat 2 = campana, más alto = tope más plano.
  const hill = (z: number, flat = 2) => Math.pow(0.5, Math.pow(Math.abs(z), flat))
  const join = (a: number, b: number) => a + b - a * b // suma dos colinas sin pasar de 1
  const wave = (level: (z: number, x: number) => number): ContractionWave => ({
    from: c.time - 5 * half, to: c.time + 7 * half,
    at: t => c.amplitude * level((t - c.time) / half, t * 60),
  })

  if (shape === 'natural' || shape === 'slow') {
    // Sube más rápido de lo que se relaja y deja una cola; algunas naturales traen un repunte chico al final.
    const slow = shape === 'slow'
    const lean = slow ? 0.34 + luck(0, 0.03) : 0.02 + luck(0, 0.09)
    const flat = 2.05 + luck(1, slow ? 0.12 : 0.3)
    const tail = Math.max(0, slow ? 0.17 + luck(2, 0.03) : 0.09 + luck(2, 0.04))
    const hump = slow ? 0 : Math.max(0, luck(3, 0.12) - 0.06), humpAt = 3.1 + luck(4, 0.25)
    return wave((z, x) => {
      const body = join(hill(z / (z < 0 ? 1 - lean : 1 + lean), flat), tail * hill((z - 2.2) / 1.25))
      return Math.max(0, join(body, hump * hill((z - humpAt) / 0.6)) + (slow ? 0.16 : 0.1) * body * (1 - body) * noise(x, 7, seed + 90))
    })
  }
  if (shape === 'plateau') {
    const lean = luck(0, 0.05), flat = 6 + luck(1, 0.7)
    return wave((z, x) => hill(z / (z < 0 ? 1 - lean : 1 + lean), flat)
      * (1 - 0.025 * (1 + clamp(noise(x, 8, seed + 90), -1, 1)) * (1 - hill(z / 0.15))))
  }
  if (shape === 'double') {
    // Un segundo acmé, más bajo, antes de que la primera alcance a relajarse.
    const gap = 2.4 + luck(0, 0.15), second = 0.78 + luck(1, 0.08)
    return wave(z => join(hill(z / 0.85), second * hill((z - gap) / 0.85)))
  }
  // Con pujos: puntas breves cada 10 a 17 s sobre el cuerpo de la contracción.
  const every = clamp(0.62 * half * 60, 10, 17) * (1 + luck(0, 0.06)) / 60 / half
  const body = (z: number) => 0.62 * hill(z / 1.1, 2.6)
  const pushes: { z: number; rise: number }[] = []
  for (let i = -Math.floor(1.15 / every); i * every <= 1.15; i++) {
    const z = i * every
    pushes.push({ z, rise: (i === 0 ? 1 : clamp(0.95 - 0.2 * z * z + luck(5 + i, 0.06), 0.5, 0.98)) - body(z) })
  }
  return wave(z => body(z) + Math.max(...pushes.map(p => p.rise * hill((z - p.z) / (0.28 * every)))))
}

// Devuelve la función que da la presión (mmHg) en el minuto t = segundo x, y si ahí se perdió la señal.
// La usan por igual la pantalla y el PNG.
function tocoSampler(config: CTGConfig): (t: number, x: number) => { v: number; lost: boolean } {
  const { contractions, tocoSegments } = config
  const shift = seedShift(config)
  const waves = contractions.map(c => contractionWave(c, (config.engine ?? 1) < 2 ? 1 : config.seed ?? 1))
  return (t, x) => {
    const tv = getTocoSegmentValues(tocoSegments, t)
    let toco = tv.tone + tocoNoiseAt(x + shift, tv.noise)
    for (const w of waves) if (t > w.from && t < w.to) toco += w.at(t)
    return { v: clamp(toco, 0, 100), lost: tv.artifact > 0 && tocoSignalLost(t + shift / 60, tv.artifact) }
  }
}

// ── Papel ─────────────────────────────────────────────────
// Papel CTG chileno entre las posiciones x0 y x1. La cuadrícula se mide en cm de papel (PX_PER_MIN px
// cada uno, de cm0 a cm1) y es siempre la misma; `cmPerMin` solo decide a qué minuto corresponde cada cm.
function drawPaper(ctx: CanvasRenderingContext2D, th: ReturnType<typeof theme>, x0: number, x1: number, cm0: number, cm1: number, cmPerMin: number) {
  const from = (step: number) => Math.max(1, Math.ceil(cm0 / step)) * step // primera marca visible (nunca en 0)
  ctx.setLineDash([])
  // Horizontal FCF: línea fina cada 10 lpm, marcada cada 30 lpm
  for (let fhr = FHR_MIN; fhr <= FHR_MAX; fhr += 10) {
    const y = fhrToPx(fhr)
    const major = fhr % 30 === 0
    ctx.strokeStyle = major ? th.hMajor : th.hMinor
    ctx.lineWidth   = major ? 0.8 : 0.5
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke()
  }
  // Vertical tiempo: línea clara cada 0,5 cm, oscura cada 3 cm (3 min a 1 cm/min, 1 min a 3 cm/min)
  for (let half = Math.ceil(cm0 * 2); half <= cm1 * 2; half++) {
    const x = (half / 2) * PX_PER_MIN
    const major = half % 6 === 0
    ctx.strokeStyle = major ? th.vMajor : th.vMinor
    ctx.lineWidth   = major ? 1.0 : 0.5
    ctx.beginPath(); ctx.moveTo(x, FHR_TOP);   ctx.lineTo(x, FHR_BOTTOM + 10); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(x, TOCO_TOP - 6); ctx.lineTo(x, TOCO_BOTTOM);  ctx.stroke()
  }
  // Separador FCF / TOCO
  ctx.strokeStyle = th.tocoSep; ctx.lineWidth = 1; ctx.setLineDash([3, 5]); ctx.lineDashOffset = x0
  ctx.beginPath(); ctx.moveTo(x0, TOCO_TOP - 6); ctx.lineTo(x1, TOCO_TOP - 6); ctx.stroke()
  ctx.setLineDash([]); ctx.lineDashOffset = 0
  // Horizontal TOCO cada 25 mmHg (0–100); bordes 0 y 100 algo más marcados
  ;[0, 25, 50, 75, 100].forEach(p => {
    ctx.strokeStyle = th.tocoH; ctx.lineWidth = (p === 0 || p === 100) ? 0.7 : 0.5
    const y = tocoToPx(p)
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke()
  })
  // Minutos, sobre las líneas oscuras
  ctx.fillStyle = th.timeLabel; ctx.font = '9px system-ui'; ctx.textAlign = 'center'
  for (let cm = from(3); cm <= cm1; cm += 3) ctx.fillText(cm / cmPerMin + "'", cm * PX_PER_MIN, CANVAS_H - 3)
  // Escala FCF (lpm) reimpresa cada 10 cm
  ctx.font = '8.5px system-ui'; ctx.textAlign = 'right'
  for (let cm = from(10); cm <= cm1; cm += 10) {
    ;[240, 210, 180, 150, 120, 90, 60, 30].forEach(fhr => {
      const y = fhrToPx(fhr)
      ctx.fillStyle = th.fhrLabelBox
      ctx.fillRect(cm * PX_PER_MIN - 28, y - 7, 26, 13)
      ctx.fillStyle = th.fhrLabelText
      ctx.fillText(String(fhr), cm * PX_PER_MIN - 4, y + 4)
    })
  }
  // Escala TOCO reimpresa cada 5 cm, ALTERNANDO mmHg / kPa (papel chileno):
  // eje izq (0) mmHg · 5 cm kPa · 10 cm mmHg · 15 cm kPa …  Unidad al pie de cada columna.
  // 1 kPa = 7.5 mmHg → kPa 2,4,…12 en mmHg 15,30,…90
  ctx.font = '8px system-ui'; ctx.textAlign = 'right'
  for (let cm = from(5); cm <= cm1; cm += 5) {
    const xr = cm * PX_PER_MIN
    const isKpa = (cm / 5) % 2 === 1   // 5,15,25 → kPa ; 10,20 → mmHg
    const ticks = isKpa ? [2, 4, 6, 8, 10, 12] : [25, 50, 75, 100]
    const unit  = isKpa ? 'kPa' : 'mmHg'
    ticks.forEach(v => {
      const y = tocoToPx(isKpa ? v * 7.5 : v)
      ctx.fillStyle = th.fhrLabelBox
      ctx.fillRect(xr - 22, y - 6, 20, 12)
      ctx.fillStyle = th.tocoLabel
      ctx.fillText(String(v), xr - 4, y + 3)
    })
    ctx.fillStyle = th.fhrLabelBox
    ctx.fillRect(xr - 28, TOCO_BOTTOM - 11, 28, 11)
    ctx.fillStyle = th.tocoLabel
    ctx.fillText(unit, xr - 4, TOCO_BOTTOM - 2)
  }
}

// ── Draw CTG ──────────────────────────────────────────────
// `ratio`: puntos de pantalla por píxel. Con más puntos se dibujan las mismas líneas, solo que más nítidas.
function drawCTG(canvas: HTMLCanvasElement, config: CTGConfig, ratio = 1) {
  const { segments, duration, activeSegTime, paper, tocoSegments, activeTocoSegTime, highlight } = config
  const th = theme(paper)
  const W = Math.round(duration * PX_PER_MIN)
  const k = clamp(ratio, 1, 16000 / W) // los navegadores no aceptan lienzos de más de 16.384 puntos
  canvas.width  = Math.round(W * k)
  canvas.height = Math.round(CANVAS_H * k)
  canvas.style.width = `${W}px`; canvas.style.height = `${CANVAS_H}px`
  const ctx = canvas.getContext('2d')!
  ctx.scale(canvas.width / W, canvas.height / CANVAS_H)

  ctx.fillStyle = th.bg
  ctx.fillRect(0, 0, W, CANVAS_H)

  drawPaper(ctx, th, 0, W, 0, duration, 1)

  // Elemento seleccionado desde el panel: franja suave sobre su zona
  if (highlight) {
    const x0 = Math.max(0, highlight.t0 * PX_PER_MIN), x1 = Math.min(W, highlight.t1 * PX_PER_MIN)
    const [y0, y1] = highlight.zone === 'fhr' ? [FHR_TOP, FHR_BOTTOM] : [TOCO_TOP - 6, TOCO_BOTTOM]
    ctx.fillStyle = highlight.color
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
  }

  // Segment markers
  segments.slice(1).forEach(seg => {
    const x = seg.time * PX_PER_MIN
    const isActive = seg.time === activeSegTime
    ctx.strokeStyle = th.segLine(isActive)
    ctx.lineWidth   = isActive ? 1.5 : 1
    ctx.setLineDash([4, 4])
    ctx.beginPath(); ctx.moveTo(x, FHR_TOP - 5); ctx.lineTo(x, FHR_BOTTOM + 15); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = th.segTri(isActive)
    ctx.beginPath(); ctx.moveTo(x - 5, FHR_TOP - 5); ctx.lineTo(x + 5, FHR_TOP - 5); ctx.lineTo(x, FHR_TOP + 5); ctx.closePath(); ctx.fill()
    ctx.fillStyle = th.segText(isActive)
    ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'left'
    ctx.fillText(seg.time.toFixed(1) + "'", x + 4, FHR_TOP + 3)
  })

  // TOCO segment markers (tono/ruido/artefacto) — triángulo hacia abajo, color ámbar
  tocoSegments.slice(1).forEach(seg => {
    const x = seg.time * PX_PER_MIN
    const isActive = seg.time === activeTocoSegTime
    ctx.strokeStyle = isActive ? 'rgba(245,158,11,0.8)' : 'rgba(245,158,11,0.3)'
    ctx.lineWidth   = isActive ? 1.5 : 1
    ctx.setLineDash([4, 4])
    ctx.beginPath(); ctx.moveTo(x, TOCO_TOP - 6); ctx.lineTo(x, TOCO_BOTTOM + 8); ctx.stroke()
    ctx.setLineDash([])
    ctx.fillStyle = isActive ? 'rgba(245,158,11,0.95)' : 'rgba(245,158,11,0.45)'
    ctx.beginPath(); ctx.moveTo(x - 5, TOCO_BOTTOM + 8); ctx.lineTo(x + 5, TOCO_BOTTOM + 8); ctx.lineTo(x, TOCO_BOTTOM - 2); ctx.closePath(); ctx.fill()
    ctx.fillStyle = isActive ? '#b45309' : 'rgba(180,83,9,0.5)'
    ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'left'
    ctx.fillText(seg.time.toFixed(1) + "'", x + 4, TOCO_BOTTOM + 6)
  })

  // TOCO
  const tocoAt = tocoSampler(config)
  const tocoPath: { v: number; lost: boolean }[] = []
  for (let x = 0; x < W; x++) tocoPath.push(tocoAt(x / PX_PER_MIN, x))
  // Relleno bajo la curva: silueta continua (representa la actividad uterina real,
  // independiente de si el transductor perdió contacto)
  ctx.fillStyle = th.tocoFill
  ctx.beginPath()
  tocoPath.forEach((p, x) => { const y = tocoToPx(p.v); x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y) })
  ctx.lineTo(W, TOCO_BOTTOM); ctx.lineTo(0, TOCO_BOTTOM); ctx.closePath(); ctx.fill()
  // Trazo: se interrumpe (pen-up) donde hay pérdida real de señal por artefacto
  ctx.strokeStyle = th.toco; ctx.lineWidth = 1.5
  ctx.beginPath()
  let tocoPenDown = false
  tocoPath.forEach((p, x) => {
    if (p.lost) { tocoPenDown = false; return }
    const y = tocoToPx(p.v)
    if (!tocoPenDown) { ctx.moveTo(x, y); tocoPenDown = true } else ctx.lineTo(x, y)
  })
  ctx.stroke()

  // FHR
  ctx.strokeStyle = th.fhr; ctx.lineWidth = th.fhrLineWidth
  ctx.shadowColor = th.fhrGlow; ctx.shadowBlur = th.fhrGlowBlur * k
  ctx.beginPath()
  const fhrAt = fhrSampler(config)
  let penDown = false
  for (let x = 0; x < W; x++) {
    const fhr = fhrAt(x / PX_PER_MIN, x)
    if (fhr === null) { penDown = false; continue } // sin señal: se interrumpe el trazo (pen-up)
    const y = fhrToPx(clamp(fhr, FHR_MIN, FHR_MAX))
    if (!penDown) { ctx.moveTo(x, y); penDown = true }
    else ctx.lineTo(x, y)
  }
  ctx.stroke()
  ctx.shadowBlur = 0
}

// ── Simulación en vivo ────────────────────────────────────
// La línea se guarda valor por valor a medida que sale (LIVE_HZ por segundo) y después solo se dibuja:
// lo ya emitido no se vuelve a calcular, así que no puede cambiar. En los segundos enteros el valor es
// exactamente el del editor.
const LIVE_HZ = 4
const PAPER_SPEEDS = [1, 3] // cm/min
interface LiveSample { fhr: number | null; toco: number; tocoLost: boolean }
interface LiveDecel extends Decel { acme?: number; offset?: number } // contracción a la que sigue una tardía o precoz (ver setFrequency)
interface LiveSim {
  samples: LiveSample[]
  clock: number                    // segundos transcurridos
  at: (x: number) => LiveSample    // próximos valores
  plan: CTGConfig                  // lo que falta por salir: el caso más lo que cambie el instructor
  rhythm: Rhythm
  extendAt: number                 // segundo en que hay que planificar más contracciones
  parked: LiveDecel[]              // tardías y precoces que se quedaron sin contracción al bajar la frecuencia
  launched: number
}
interface Rhythm { every: number; amplitude: number; duration: number; shape: ContractionShape | undefined } // every = min entre acmés (0 = sin contracciones)

function liveSampler(config: CTGConfig): (x: number) => LiveSample {
  const fhrAt = fhrSampler(config), tocoAt = tocoSampler(config)
  // Con el motor 2 y buena señal, la FCF es una curva continua y se puede pedir en cualquier instante. Lo demás
  // trae ruido propio de cada segundo: entre dos segundos se une con una recta, como en el editor.
  const continuous = (t: number) => (config.engine ?? 1) >= 2 && getSegmentValues(config.segments, t).artifact === 0
  return x => {
    const x0 = Math.floor(x), f = x - x0
    const fhr0 = fhrAt(x0 / 60, x0), toco0 = tocoAt(x0 / 60, x0)
    if (f === 0) return { fhr: fhr0, toco: toco0.v, tocoLost: toco0.lost }
    const x1 = x0 + 1, toco1 = tocoAt(x1 / 60, x1)
    const between = () => {
      const fhr1 = fhrAt(x1 / 60, x1)
      return fhr0 === null || fhr1 === null ? null : lerp(fhr0, fhr1, f)
    }
    return {
      fhr: continuous(x / 60) ? fhrAt(x / 60, x) : between(),
      toco: lerp(toco0.v, toco1.v, f), tocoLost: toco0.lost || toco1.lost,
    }
  }
}
// Ritmo con que terminan las contracciones del caso (las últimas cuatro).
function caseRhythm(contractions: Contraction[]): Rhythm {
  const last = [...contractions].sort((a, b) => a.time - b.time).slice(-4), n = last.length
  const mean = (f: (c: Contraction) => number) => last.reduce((sum, c) => sum + f(c), 0) / n
  if (!n) return { every: 0, amplitude: CONTR_DEFAULT_AMPLITUDE, duration: CONTR_DEFAULT_DURATION, shape: CONTR_DEFAULT_SHAPE }
  return {
    every: n > 1 ? Math.max(1, (last[n - 1].time - last[0].time) / (n - 1)) : 0,
    amplitude: Math.round(mean(c => c.amplitude)), duration: mean(c => c.duration), shape: last[n - 1].shape,
  }
}
function startLive(config: CTGConfig): LiveSim {
  // Lo que quedó fuera de la duración no se ve en el editor: tampoco aparece aquí.
  const end = config.duration
  const plan = {
    ...config,
    segments: config.segments.filter((s, i) => i === 0 || s.time - TRANSITION_MIN < end),
    tocoSegments: config.tocoSegments.filter((s, i) => i === 0 || s.time - TRANSITION_MIN < end),
    accels: config.accels.filter(a => elementSpan('accel', a)[0] < end),
    decels: config.decels.filter(d => elementSpan('decel', d)[0] < end),
    contractions: config.contractions.filter(c => c.time - 2.2 * c.duration < end),
  }
  const at = liveSampler(plan)
  return { samples: [at(0)], clock: 0, at, plan, rhythm: caseRhythm(plan.contractions), extendAt: end * 60, parked: [], launched: 0 }
}
// Avanza el reloj y agrega al final lo que falte. Devuelve si salió algo nuevo.
function advanceLive(sim: LiveSim, seconds: number) {
  const before = sim.samples.length
  sim.clock += seconds
  while (sim.samples.length <= sim.clock * LIVE_HZ) {
    const x = sim.samples.length / LIVE_HZ
    if (x >= sim.extendAt) changeLive(sim, { contractions: extendContractions(sim, sim.plan.contractions) })
    sim.samples.push(sim.at(x))
  }
  return sim.samples.length > before
}
const liveNow = (sim: LiveSim) => sim.samples.length / LIVE_HZ / 60 // minuto del próximo valor

// Cambia lo que falta por salir. La diferencia con el último valor emitido se reparte en los segundos
// siguientes, así la línea nunca salta, aunque el cambio altere un evento en curso.
const BLEND_SEC = 8
function changeLive(sim: LiveSim, patch: Partial<CTGConfig>) {
  const last = sim.samples.length - 1, x0 = last / LIVE_HZ, out = sim.samples[last]
  const pending = (kind: 'decel' | 'accel') => (e: Decel | Accel) => elementSpan(kind, e)[1] * 60 > x0 - 60
  const next = { ...sim.plan, ...patch, duration: Infinity } // ya no termina en la duración del caso
  sim.plan = { ...next, decels: next.decels.filter(pending('decel')), accels: next.accels.filter(pending('accel')) }
  const fresh = liveSampler(sim.plan), start = fresh(x0)
  const dFhr = out.fhr === null || start.fhr === null ? 0 : out.fhr - start.fhr, dToco = out.toco - start.toco
  sim.at = x => {
    const v = fresh(x), k = 1 - smoothstep(x0, x0 + BLEND_SEC, x)
    return k === 0 ? v : { ...v, fhr: v.fhr === null ? null : v.fhr + dFhr * k, toco: clamp(v.toco + dToco * k, 0, 100) }
  }
}

// Basal y variabilidad: parte de lo que hay en este instante y llega al valor nuevo como en un cambio de tramo.
// Los tramos del caso que aún no llegan siguen en pie.
const goalOf = <T extends { time: number }>(segments: T[], now: number) => // tramo actual, o al que ya se está pasando
  segments.reduce((goal, s) => s.time <= now + TRANSITION_MIN ? s : goal, segments[0])
const restingAt = ({ cycling }: CTGConfig, t: number) => !!cycling && restLevel(cycling, t) > 0.01
function steerLive(sim: LiveSim, patch: { baseline?: number; varAmp?: number }) {
  const now = liveNow(sim), { segments, cycling } = sim.plan, goal = goalOf(segments, now)
  const pin = { ...goal, ...getSegmentValues(segments, now), time: now }
  const patchPlan: Partial<CTGConfig> = {}
  if (patch.varAmp !== undefined && cycling) { // el instructor toma el control de la variabilidad
    if (pin.varAmp > cycling.restVar) pin.varAmp = lerp(pin.varAmp, cycling.restVar, restLevel(cycling, now))
    patchPlan.cycling = null
  }
  changeLive(sim, { ...patchPlan, segments: [
    ...segments.filter(s => s.time < now), pin, { ...goal, ...patch, time: now + TRANSITION_MIN },
    ...segments.filter(s => s.time > now + TRANSITION_MIN).map(s => ({ ...s, time: Math.max(s.time, now + 2 * TRANSITION_MIN) })),
  ] })
}

const CONTR_LEAD = 0.9 // min desde que se pide una contracción hasta su acmé
const nearest = (list: Contraction[], t: number) => // acmé más cercano al minuto t (Infinity si no hay)
  list.reduce((best, c) => Math.abs(c.time - t) < Math.abs(best - t) ? c.time : best, Infinity)
const hasStarted = (c: Contraction, now: number) => elementSpan('contr', c)[0] <= now
// Agrega contracciones al ritmo vigente, para los próximos 20 min (o hasta `until`).
function extendContractions(sim: LiveSim, list: Contraction[], until = 0) {
  const { every, amplitude, duration, shape } = sim.rhythm, now = liveNow(sim)
  sim.extendAt = every ? (now + 10) * 60 : Infinity
  if (!every) return list
  const drift = clamp((every - 80 / 60) / 2, 0, Math.min(0.2 * every, 0.9)) // como en el modo Asistido
  const out = [...list], seed = sim.plan.seed ?? 1
  for (let t = Math.max(now + CONTR_LEAD, ...list.map(c => c.time + every)); t <= Math.max(now + 20, until); t += every) {
    const i = Math.round(t * 60)
    out.push({ time: Math.max(now + CONTR_LEAD, t + drift * vary(seed, 1, i)), amplitude: Math.round(amplitude + 4 * vary(seed, 3, i)), duration: duration * (1 + 0.1 * vary(seed, 2, i)), shape })
  }
  return out
}
function setIntensity(sim: LiveSim, amplitude: number) {
  const now = liveNow(sim)
  sim.rhythm = { ...sim.rhythm, amplitude }
  changeLive(sim, { contractions: sim.plan.contractions.map((c, i) =>
    hasStarted(c, now) ? c : { ...c, amplitude: Math.round(amplitude + 4 * vary(sim.plan.seed ?? 1, 3, i)) }) })
}
// Cambia las contracciones que aún no empiezan. Las tardías y precoces pendientes se van con la contracción
// nueva más cercana; si no alcanzan para todas, las que sobran esperan por si vuelve a subir la frecuencia.
function setFrequency(sim: LiveSim, per10: number) {
  const now = liveNow(sim), { contractions, decels } = sim.plan
  sim.rhythm = { ...sim.rhythm, every: per10 ? 10 / per10 : 0 }
  const link = (d: LiveDecel): LiveDecel | null => {
    if ((d.type !== 'late' && d.type !== 'early') || elementSpan('decel', d)[0] <= now) return null
    if (d.acme !== undefined) return d
    const expected = d.time + d.duration / 120 - (d.type === 'late' ? LATE_LAG_MIN : 0)
    const acme = nearest(contractions, expected)
    return Math.abs(acme - expected) <= 1 ? { ...d, acme, offset: d.time - acme } : null // lejos de toda contracción: no se mueve
  }
  const links = decels.map(link)
  const pool = [...links.filter(d => d !== null), ...sim.parked].filter(d => d.acme! + d.offset! > now).sort((a, b) => a.acme! - b.acme!)
  const next = extendContractions(sim, contractions.filter(c => hasStarted(c, now)), Math.max(0, ...pool.map(d => d.acme!)) + 1)
  const placed: LiveDecel[] = []
  sim.parked = []
  pool.forEach(d => {
    const acme = nearest(next.filter(c => c.time + d.offset! > now), d.acme!)
    if (acme === Infinity || placed.some(q => Math.abs(q.time - q.offset! - acme) < 1e-6)) sim.parked.push(d)
    else placed.push({ ...d, time: acme + d.offset! })
  })
  changeLive(sim, { contractions: next, decels: [...decels.filter((_, i) => !links[i]), ...placed] })
}

// Lanza un evento con los valores por defecto de la app. Las tardías y precoces se acoplan a la próxima
// contracción que no tenga ya la suya; si no viene ninguna en 2 min, se agrega una.
type LiveEvent = 'accel' | 'early' | 'late' | 'variable' | 'prolonged'
function launchLive(sim: LiveSim, type: LiveEvent) {
  const now = liveNow(sim), time = now + 1 / 60, { plan, rhythm } = sim, engine = plan.engine ?? 1
  const form = engine >= ENGINE ? { shape: 'natural' as const, variant: 100 + sim.launched++ } : {}
  if (type === 'accel') return changeLive(sim, { accels: [...plan.accels, { time, amplitude: ACCEL_DEFAULT_AMPLITUDE, duration: ACCEL_DEFAULT_DURATION, ...form }] })
  const blank = blankDecel(type, time)
  const decel: Decel = { ...blank, ...computeDecelTypeDefaults(type, blank, 0, [], [], plan.segments), ...form }
  if (type === 'variable') Object.assign(decel, { onset: 8, recovery: defaultRecovery('variable', engine) })
  if (type === 'variable' || type === 'prolonged') return changeLive(sim, { decels: [...plan.decels, decel] })

  const startFor = (acme: number) => acme + (type === 'late' ? LATE_LAG_MIN : 0) - decel.duration / 120
  const taken = (c: Contraction) => plan.decels.some(d => {
    const [a, b] = elementSpan('decel', d)
    return startFor(c.time) < b && startFor(c.time) + decel.duration / 60 > a
  })
  const coming = plan.contractions.filter(c => startFor(c.time) >= time).sort((a, b) => a.time - b.time)
  const soon = coming.some(c => c.time <= now + 2), next = coming.find(c => !taken(c))
  if (soon && next) return changeLive(sim, { decels: [...plan.decels, { ...decel, time: startFor(next.time) }] })
  const acme = soon ? coming[coming.length - 1].time + 2 : now + CONTR_LEAD
  changeLive(sim, {
    contractions: [...plan.contractions, { time: acme, amplitude: rhythm.amplitude, duration: rhythm.duration, shape: rhythm.shape }],
    decels: [...plan.decels, { ...decel, time: startFor(acme) }],
  })
}

// Lo que está ocurriendo y lo que viene, para el instructor.
interface PlanItem { start: number; end: number; label: string; detail: string; signal: 'fhr' | 'toco' | null; without: Partial<CTGConfig> }
function livePlan(sim: LiveSim): { current: PlanItem[]; coming: PlanItem[] } {
  const now = liveNow(sim), p = sim.plan
  const drop = <T,>(list: T[], el: T) => list.filter(x => x !== el)
  const item = (span: [number, number], label: string, detail: string, signal: PlanItem['signal'], without: Partial<CTGConfig>): PlanItem =>
    ({ start: span[0], end: span[1], label, detail, signal, without })
  const all = [
    ...p.decels.map(d => item(elementSpan('decel', d), `Desaceleración ${DECEL_SHORT_NAME[d.type].toLowerCase()}`, `${Math.round(d.depth)} lpm · ${Math.round(d.duration)} s`, 'fhr', { decels: drop(p.decels, d) })),
    ...p.accels.map(a => item(elementSpan('accel', a), 'Aceleración', `${Math.round(a.amplitude)} lpm · ${Math.round(a.duration)} s`, 'fhr', { accels: drop(p.accels, a) })),
    ...p.contractions.map(c => item(elementSpan('contr', c), 'Contracción', `${Math.round(c.amplitude)} mmHg`, 'toco', { contractions: drop(p.contractions, c) })),
    ...p.segments.map(s => item([s.time - TRANSITION_MIN, s.time - TRANSITION_MIN], 'Cambio de tramo', `basal ${Math.round(s.baseline)} · var. ${round2(s.varAmp)} lpm`, 'fhr', { segments: drop(p.segments, s) })),
    ...p.tocoSegments.map(s => item([s.time - TRANSITION_MIN, s.time - TRANSITION_MIN], 'Cambio del TOCO', `tono ${Math.round(s.tone)} mmHg`, 'toco', { tocoSegments: drop(p.tocoSegments, s) })),
  ]
  if (p.cycling) {
    const resting = restingAt(p, now)
    const rest = restPeriods(p.cycling, now + 60).find(([a, b]) => resting ? a <= now && b + CYCLING_CHANGE > now : a > now)
    if (rest) all.push(item(rest, 'Reposo fetal', `var. ${p.cycling.restVar} lpm · ${p.cycling.rest} min`, null, { cycling: null }))
  }
  all.sort((a, b) => a.start - b.start)
  return { current: all.filter(i => i.start <= now && i.end > now), coming: all.filter(i => i.start > now) }
}

// Dibuja lo emitido en un lienzo de width × height px, con el punto actual siempre a la vista.
// Solo necesita los valores y la velocidad del papel: no sabe nada del caso.
const LIVE_HEAD = 0.9 // el papel empieza a correr cuando el trazo llega a esta parte del ancho
// Segundo en que empieza lo visible cuando se mira el presente.
const liveStart = (count: number, cmPerMin: number, width: number, height: number) =>
  Math.max(0, (count - 1) / LIVE_HZ - (width * CANVAS_H / height - AXIS_W) * LIVE_HEAD / (cmPerMin * PX_PER_MIN / 60))
// `from` es el segundo donde empieza lo visible; sin él, se mira el presente.
function drawLive(canvas: HTMLCanvasElement, samples: LiveSample[], cmPerMin: number, paper: boolean, width: number, height: number, from: number | null = null) {
  const th = theme(paper), dpr = window.devicePixelRatio || 1, scale = height / CANVAS_H * dpr
  const w = Math.round(width * dpr), h = Math.round(height * dpr)
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(scale, 0, 0, scale, 0, 0)
  const W = w / scale, room = W - AXIS_W
  ctx.fillStyle = th.bg; ctx.fillRect(0, 0, W, CANVAS_H + 1)

  const pxPerSample = cmPerMin * PX_PER_MIN / 60 / LIVE_HZ
  const last = samples.length - 1, head = last * pxPerSample
  const x0 = Math.round((from === null ? Math.max(0, head - room * LIVE_HEAD) : from * LIVE_HZ * pxPerSample) * scale) / scale, x1 = x0 + room // en píxeles enteros, para que no tiemble
  ctx.save()
  ctx.beginPath(); ctx.rect(AXIS_W, 0, room, CANVAS_H); ctx.clip()
  ctx.translate(AXIS_W - x0, 0)
  drawPaper(ctx, th, x0, x1, Math.max(0, x0 / PX_PER_MIN - 1), x1 / PX_PER_MIN + 1, cmPerMin)
  // Velocidad del papel, impresa cada 6 cm
  ctx.fillStyle = th.timeLabel; ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'left'
  for (let cm = Math.floor(x0 / PX_PER_MIN / 6) * 6; cm * PX_PER_MIN < x1; cm += 6) ctx.fillText(`${cmPerMin} cm/min`, cm * PX_PER_MIN + 4, FHR_TOP - 8)

  const first = Math.max(0, Math.floor(x0 / pxPerSample) - 1)
  const line = (color: string, width: number, y: (s: LiveSample) => number | null) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'
    ctx.beginPath()
    let penDown = false
    for (let i = first; i <= last; i++) {
      const v = y(samples[i])
      if (v === null) { penDown = false; continue }
      if (penDown) ctx.lineTo(i * pxPerSample, v)
      else { ctx.moveTo(i * pxPerSample, v); penDown = true }
    }
    ctx.stroke()
  }
  ctx.fillStyle = th.tocoFill
  ctx.beginPath(); ctx.moveTo(first * pxPerSample, TOCO_BOTTOM)
  for (let i = first; i <= last; i++) ctx.lineTo(i * pxPerSample, tocoToPx(samples[i].toco))
  ctx.lineTo(head, TOCO_BOTTOM); ctx.closePath(); ctx.fill()
  const tocoY = (s: LiveSample) => s.tocoLost ? null : tocoToPx(s.toco)
  const fhrY = (s: LiveSample) => s.fhr === null ? null : fhrToPx(clamp(s.fhr, FHR_MIN, FHR_MAX))
  line(th.toco, 1.5, tocoY)
  ctx.shadowColor = th.fhrGlow; ctx.shadowBlur = th.fhrGlowBlur
  line(th.fhr, th.fhrLineWidth, fhrY)
  ctx.shadowBlur = 0
  // Punto actual de cada línea
  ;([[fhrY, paper ? '#0891b2' : th.fhr], [tocoY, '#d97706']] as const).forEach(([y, color]) => {
    const v = y(samples[last])
    if (v === null) return
    ctx.fillStyle = color
    ctx.beginPath(); ctx.arc(head, v, 2.6, 0, 2 * Math.PI); ctx.fill()
  })
  ctx.restore()

  // Escala fija a la izquierda
  ctx.textAlign = 'right'
  ctx.fillStyle = th.timeLabel; ctx.font = '9px system-ui'
  ;[240, 210, 180, 150, 120, 90, 60, 30].forEach(fhr => ctx.fillText(String(fhr), AXIS_W - 5, fhrToPx(fhr) + 3))
  ctx.fillStyle = th.tocoLabel; ctx.font = '8px system-ui'
  ;[100, 75, 50, 25].forEach(p => ctx.fillText(String(p), AXIS_W - 5, tocoToPx(p) + 3))
  ctx.font = 'bold 7px system-ui'; ctx.fillText('mmHg', AXIS_W - 5, TOCO_BOTTOM - 2)
}

// ── Comunicación con la pantalla de estudiantes ───────────
// Dos caminos: openLink, entre dos ventanas del mismo computador; publishLive y watchLive, por internet y con un
// código (el servidor está en api/live.ts). Por ambos pasan solo los valores ya emitidos: nada del caso ni de lo que viene.
type LiveMessage =
  | { type: 'all'; samples: LiveSample[]; cmPerMin: number; paper: boolean } // todo lo emitido (al conectarse o partir de nuevo)
  | { type: 'more'; from: number; samples: LiveSample[] }                    // lo nuevo, desde la posición `from`
  | { type: 'speed'; cmPerMin: number }
  | { type: 'hello' }                                                        // la pantalla de estudiantes pide todo
  | { type: 'status'; status: LinkStatus }                                   // cómo está la conexión (solo por internet)
type LinkStatus = 'live' | 'lost' | 'over' | 'unknown' // conectado, sin señal, terminó, el código no existe
interface LiveLink { send: (m: LiveMessage) => void; close: () => void }
function openLink(room: string, onMessage: (m: LiveMessage) => void): LiveLink {
  const channel = new BroadcastChannel(`ctg-en-vivo-${room}`)
  channel.onmessage = ev => onMessage(ev.data)
  return { send: m => channel.postMessage(m), close: () => channel.close() }
}

interface LiveSession { code: string; owner: string } // simulación abierta en el servidor; `owner` permite escribir en ella
const callServer = (body: object) => fetch('/api/live', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000),
})
const packSamples = (samples: LiveSample[]) => samples.flatMap(s => [s.fhr, s.toco, s.tocoLost ? 1 : 0])
function unpackSamples(flat: (number | null)[]) {
  const out: LiveSample[] = []
  for (let i = 0; i < flat.length; i += 3) out.push({ fhr: flat[i], toco: flat[i + 1]!, tocoLost: flat[i + 2] === 1 })
  return out
}

// Instructor: manda cada segundo lo que el servidor aún no tiene. Si se corta internet sigue intentando y se pone al día.
type PublishStatus = 'sending' | 'lost' | 'over'
function publishLive(session: LiveSession, now: () => { run: number; samples: LiveSample[]; cmPerMin: number; paper: boolean }, onStatus: (s: PublishStatus) => void) {
  let run = -1, sent = 0, speed = 0, lastOk = -Infinity, busy = false, stopped = false
  const push = async () => {
    if (busy || stopped) return
    const { samples, cmPerMin, paper, run: current } = now()
    if (current !== run) { run = current; sent = 0 }
    const fresh = samples.slice(sent, sent + 20_000)
    if (!fresh.length && cmPerMin === speed && performance.now() - lastOk < 4000) return // en pausa, avisa cada 4 s que sigue ahí
    busy = true
    try {
      const r = await callServer({ action: 'push', ...session, run: current, from: sent, samples: packSamples(fresh), cmPerMin, paper })
      if (stopped) return
      if (r.status === 410) { stop(); onStatus('over'); return }
      if (!r.ok) throw new Error(String(r.status))
      sent = (await r.json()).total
      speed = cmPerMin; lastOk = performance.now()
      onStatus('sending')
    } catch {
      if (!stopped && performance.now() - lastOk > 5000) onStatus('lost')
    } finally { busy = false }
  }
  const stopTicker = startTicker(push, 1000)
  const stop = () => { stopped = true; stopTicker() }
  push()
  return stop
}

// Estudiante: recibe lo nuevo cada segundo y lo entrega de a poco, para que el trazo avance parejo. Se conecta con `hello`.
function watchLive(code: string, onMessage: (m: LiveMessage) => void): LiveLink {
  let run = -1, have = 0, shown = 0, speed = 0, met = false // have = valores recibidos; shown = ya entregados a la pantalla
  let queue: LiveSample[] = [], due = 0, heard = performance.now(), status: LinkStatus | null = null, source: EventSource | undefined
  const tell = (next: LinkStatus) => { if (next !== status) { status = next; onMessage({ type: 'status', status: next }) } }
  const restart = () => { run = -1; connect() }
  const connect = () => {
    source?.close()
    heard = performance.now()
    const mine = source = new EventSource(`/api/live?code=${code}&after=${run}:${have}`)
    mine.addEventListener('live', ev => {
      const m = JSON.parse((ev as MessageEvent).data)
      heard = performance.now(); met = true
      if (m.run !== run) { run = m.run; have = 0; shown = 0; queue = [] }
      if (m.from !== have) { restart(); return } // se perdió algo: pide todo otra vez
      const samples = unpackSamples(m.samples)
      have += samples.length
      if (!shown && samples.length) { shown = samples.length; speed = m.cmPerMin; onMessage({ type: 'all', samples, cmPerMin: speed, paper: m.paper }) }
      else if (samples.length) { queue.push(...samples); due = heard + 1200 } // el próximo envío llega antes de que se acabe
      if (shown && m.cmPerMin !== speed) { speed = m.cmPerMin; onMessage({ type: 'speed', cmPerMin: speed }) }
      tell(m.signal ? 'live' : 'lost')
    })
    mine.addEventListener('over', () => { close(); tell(met ? 'over' : 'unknown') })
    mine.onerror = () => { if (mine.readyState === EventSource.CLOSED) heard = Math.min(heard, performance.now() - 7000) } // el navegador se rindió: reintenta en 2 s
  }
  const timer = window.setInterval(() => {
    const now = performance.now()
    if (queue.length) {
      const samples = queue.splice(0, Math.ceil(queue.length * 100 / Math.max(100, due - now)))
      onMessage({ type: 'more', from: shown, samples })
      shown += samples.length
    }
    if (now - heard > 9000) { tell('lost'); connect() }
  }, 100)
  const close = () => { window.clearInterval(timer); source?.close() }
  return { send: m => { if (m.type === 'hello') restart() }, close }
}

const STUDENT_PARAM = 'estudiantes' // ?estudiantes=<sala> abre la pantalla de estudiantes
const ROOM = Date.now().toString(36) // una sala por ventana de instructor, para no mezclar dos simulaciones

// Llama a `tick` cada `ms`. Usa un hilo aparte porque el navegador frena los temporizadores
// de una ventana tapada o minimizada, y la del instructor puede quedar así.
function startTicker(tick: () => void, ms: number) {
  const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }))
  const worker = new Worker(url)
  worker.onmessage = tick
  return () => { worker.terminate(); URL.revokeObjectURL(url) }
}

// ── Recuperar una simulación si la página se cierra ───────
// Se guarda en este computador a medida que avanza, siempre antes de enviarla: así, al retomarla, no falta nada de
// lo que ya vieron los estudiantes. Los valores van en bloques para no volver a escribir los anteriores.
const SAVED_KEY = 'ctg-en-vivo', SAVED_BLOCK = 2000, SAVED_MS = 10 * 60_000
interface SavedLive { sim: LiveSim; scenario: Scenario; cmPerMin: number; run: number; session: LiveSession | null }
let savedSim: LiveSim | null = null, savedCount = 0
function saveLive(sim: LiveSim, rest: Omit<SavedLive, 'sim'>) {
  const { samples, at, ...state } = sim
  if (sim !== savedSim) { savedSim = sim; savedCount = 0 }
  try {
    if (samples.length > savedCount) for (let k = Math.floor(savedCount / SAVED_BLOCK); k * SAVED_BLOCK < samples.length; k++)
      localStorage.setItem(`${SAVED_KEY}-${k}`, JSON.stringify(packSamples(samples.slice(k * SAVED_BLOCK, (k + 1) * SAVED_BLOCK))))
    savedCount = samples.length
    localStorage.setItem(SAVED_KEY, JSON.stringify({ ...rest, state, count: savedCount, savedAt: Date.now() }))
  } catch { /* sin espacio o sin permiso: la simulación sigue, solo que no se podrá retomar */ }
}
function clearSavedLive() {
  savedSim = null
  localStorage.removeItem(SAVED_KEY)
  for (let k = 0; localStorage.getItem(`${SAVED_KEY}-${k}`) !== null; k++) localStorage.removeItem(`${SAVED_KEY}-${k}`)
}
function loadSavedLive(): SavedLive | null {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED_KEY) ?? 'null')
    if (!saved) return null
    if (Date.now() - saved.savedAt > SAVED_MS) { clearSavedLive(); return null }
    const { state, count, savedAt, ...rest } = saved, samples: LiveSample[] = []
    for (let k = 0; samples.length < count; k++) samples.push(...unpackSamples(JSON.parse(localStorage.getItem(`${SAVED_KEY}-${k}`)!)))
    const forever = (v: number | null) => v ?? Infinity // JSON no guarda Infinity
    const sim: LiveSim = { ...state, samples: samples.slice(0, count), extendAt: forever(state.extendAt), plan: { ...state.plan, duration: forever(state.plan.duration) } }
    changeLive(sim, {}) // rehace los próximos valores, partiendo del último que salió
    return { ...rest, sim }
  } catch { clearSavedLive(); return null }
}

// ── Exportación PNG con tamaño físico real (solo para descarga) ──
// Papel a 1 cm/min. Banda FCF: 8 cm · banda de escala: 1 cm · banda TOCO: 4 cm.
// DPI = 96: la mayoría de navegadores y visores de imagen IGNORAN el
// metadato de DPI (chunk pHYs) al imprimir y simplemente asumen 96 DPI
// (el estándar CSS/web) — por eso a 300 DPI la impresión salía ~3x más
// grande de lo esperado. Generando el PNG directamente a 96 DPI, "imprimir
// a tamaño real" da las medidas correctas incluso en software que no lee
// esa metadata. Igual se incrusta el pHYs correspondiente (96 DPI) para
// el software que sí la respeta (Preview de macOS, editores profesionales).
const EXPORT_DPI     = 96
const EXPORT_PX_CM   = EXPORT_DPI / 2.54
const EXPORT_FHR_CM  = 8
const EXPORT_MID_CM  = 1
const EXPORT_TOCO_CM = 4

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

// Lo que se imprime: `length` cm de papel y los puntos de ambas curvas (x en px desde el inicio del papel).
interface ExportTrace {
  length: number; cmPerMin: number
  count: number; x: (i: number) => number; end: number // fin del trazo, en px
  fhr: (i: number) => number | null; toco: (i: number) => { v: number; lost: boolean }
}
function caseTrace(config: CTGConfig): ExportTrace {
  const fhrAt = fhrSampler(config), tocoAt = tocoSampler(config)
  const count = Math.round(config.duration * EXPORT_PX_CM), min = (i: number) => i / EXPORT_PX_CM
  return { length: config.duration, cmPerMin: 1, count, x: i => i, end: count, fhr: i => fhrAt(min(i), min(i) * 60), toco: i => tocoAt(min(i), min(i) * 60) }
}
// Lo ocurrido en la simulación en vivo, con todos sus valores.
function liveTrace(samples: LiveSample[], cmPerMin: number): ExportTrace {
  const pxPerSample = cmPerMin * EXPORT_PX_CM / 60 / LIVE_HZ, end = (samples.length - 1) * pxPerSample
  return {
    length: Math.max(8, Math.ceil(end / EXPORT_PX_CM)), cmPerMin, count: samples.length, x: i => i * pxPerSample, end, // al menos 8 cm, para que quepan la velocidad y el logo
    fhr: i => samples[i].fhr, toco: i => ({ v: samples[i].toco, lost: samples[i].tocoLost }),
  }
}
async function buildExportCanvas(trace: ExportTrace): Promise<HTMLCanvasElement> {
  const { length, cmPerMin } = trace
  const th = theme(true) // siempre estilo papel: pensado para imprimir

  const pxCm = EXPORT_PX_CM
  const fhrH  = Math.round(EXPORT_FHR_CM  * pxCm)
  const midH  = Math.round(EXPORT_MID_CM  * pxCm)
  const tocoH = Math.round(EXPORT_TOCO_CM * pxCm)
  const marginTop    = Math.round(0.12 * pxCm)
  const marginBottom = Math.round(0.34 * pxCm)
  const axisW = Math.round(1.15 * pxCm)

  const fhrTop     = marginTop
  const fhrBottom  = fhrTop + fhrH
  const midTop     = fhrBottom
  const midBottom  = midTop + midH
  const tocoTop    = midBottom
  const tocoBottom = tocoTop + tocoH
  const canvasH    = tocoBottom + marginBottom

  const contentW = Math.round(length * pxCm)
  const W = axisW + contentW

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = canvasH
  const ctx = canvas.getContext('2d')!

  const fhrToPxL  = (fhr: number) => fhrTop + (FHR_MAX - fhr) / (FHR_MAX - FHR_MIN) * (fhrBottom - fhrTop)
  const tocoToPxL = (p: number)   => tocoBottom - (p / 100) * (tocoBottom - tocoTop)

  ctx.fillStyle = th.bg
  ctx.fillRect(0, 0, W, canvasH)

  // Grid FCF (solo dentro del área del trazado, no en la franja de marca)
  const gridEndX = axisW + contentW
  for (let fhr = FHR_MIN; fhr <= FHR_MAX; fhr += 10) {
    const y = fhrToPxL(fhr)
    const major = fhr % 30 === 0
    ctx.strokeStyle = major ? th.hMajor : th.hMinor
    ctx.lineWidth = major ? 1.2 : 0.7
    ctx.beginPath(); ctx.moveTo(axisW, y); ctx.lineTo(gridEndX, y); ctx.stroke()
  }
  // Grid TOCO
  ;[0, 25, 50, 75, 100].forEach(p => {
    ctx.strokeStyle = th.tocoH; ctx.lineWidth = (p === 0 || p === 100) ? 1.0 : 0.7
    const y = tocoToPxL(p)
    ctx.beginPath(); ctx.moveTo(axisW, y); ctx.lineTo(gridEndX, y); ctx.stroke()
  })
  // Verticales: finas cada 0.5 cm, oscuras cada 3 cm — SOLO en las bandas
  // FCF y TOCO, sin cruzar la banda intermedia (para que sus bordes se vean
  // limpios y el inicio/fin de cada banda sea identificable)
  for (let half = 0; half <= length * 2; half++) {
    const x = axisW + (half / 2) * pxCm
    const major = half % 6 === 0
    ctx.strokeStyle = major ? th.vMajor : th.vMinor
    ctx.lineWidth = major ? 1.6 : 0.7
    ctx.beginPath(); ctx.moveTo(x, fhrTop); ctx.lineTo(x, fhrBottom); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(x, tocoTop); ctx.lineTo(x, tocoBottom); ctx.stroke()
  }
  // Separadores entre bandas
  ctx.strokeStyle = th.tocoSep; ctx.lineWidth = 1.3
  ;[fhrBottom, midBottom].forEach(y => { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() })

  // Escala FCF fija (eje izquierdo) — agrandada para legibilidad a 96 DPI
  ctx.font = '11px system-ui'; ctx.textAlign = 'right'; ctx.fillStyle = th.fhrLabelText
  ;[240, 210, 180, 150, 120, 90, 60, 30].forEach(fhr => ctx.fillText(String(fhr), axisW - 6, fhrToPxL(fhr) + 4))
  // Escala TOCO fija (eje izquierdo, mmHg)
  ctx.font = '10px system-ui'; ctx.fillStyle = th.tocoLabel
  ;[100, 75, 50, 25, 0].forEach(mmhg => ctx.fillText(String(mmhg), axisW - 6, tocoToPxL(mmhg) + 4))
  ctx.font = 'bold 9px system-ui'
  ctx.fillText('mmHg', axisW - 6, tocoBottom - 4)

  // Escala FCF reimpresa cada 10 cm
  ctx.font = '10px system-ui'; ctx.textAlign = 'right'
  for (let cm = 10; cm <= length; cm += 10) {
    const xr = axisW + cm * pxCm
    ;[240, 210, 180, 150, 120, 90, 60, 30].forEach(fhr => {
      const y = fhrToPxL(fhr)
      ctx.fillStyle = th.fhrLabelBox
      ctx.fillRect(xr - 30, y - 7, 28, 14)
      ctx.fillStyle = th.fhrLabelText
      ctx.fillText(String(fhr), xr - 4, y + 3.5)
    })
  }
  // Escala TOCO reimpresa cada 5 cm, alternando mmHg/kPa
  ctx.font = '9px system-ui'; ctx.textAlign = 'right'
  for (let cm = 5; cm <= length; cm += 5) {
    const xr = axisW + cm * pxCm
    const isKpa = (cm / 5) % 2 === 1
    const ticks = isKpa ? [2, 4, 6, 8, 10, 12] : [25, 50, 75, 100]
    const unit  = isKpa ? 'kPa' : 'mmHg'
    ticks.forEach(v => {
      const y = tocoToPxL(isKpa ? v * 7.5 : v)
      ctx.fillStyle = th.fhrLabelBox
      ctx.fillRect(xr - 24, y - 6.5, 22, 13)
      ctx.fillStyle = th.tocoLabel
      ctx.fillText(String(v), xr - 4, y + 3.5)
    })
    ctx.fillStyle = th.fhrLabelBox
    ctx.fillRect(xr - 30, tocoBottom - 13, 28, 12)
    ctx.fillStyle = th.tocoLabel
    ctx.fillText(unit, xr - 4, tocoBottom - 3)
  }

  // Geometría del bloque de marca (logo + crédito), centrado entre los
  // cm 3 y 6 del papel (cm 4.5), con protección para no desbordar
  // si la duración es muy corta. Se calcula antes del bucle de la velocidad
  // para saber con cuál repetición podría chocar.
  ctx.font = 'bold 7px system-ui'
  const brandLine1 = 'Generado con'
  const brandLine2 = 'CTG Creator'
  const brandTextW = Math.max(ctx.measureText(brandLine1).width, ctx.measureText(brandLine2).width)
  const logoSize   = Math.min(midH - 10, 18)
  const brandGap = 4, brandPad = 6
  const blockW = logoSize + brandGap + brandTextW
  const brandCenter = axisW + 4.5 * pxCm
  const logoX = Math.max(axisW + 4, Math.min(brandCenter - blockW / 2, gridEndX - blockW - 4))
  const brandTextX = logoX + logoSize + brandGap
  const logoY = midTop + (midH - logoSize) / 2

  // Banda intermedia (1 cm): velocidad de registro cada 20 cm
  // (fuente ~30% más chica que la primera versión, para que quepa cómoda)
  ctx.textAlign = 'center'
  ctx.font = 'bold 11px system-ui'; ctx.fillStyle = th.timeLabel
  for (let cm = 0; cm <= length; cm += 20) {
    const xr = axisW + cm * pxCm + (cm === 0 ? pxCm * 0.9 : 0)
    if (xr > logoX - 10 && xr < logoX + blockW + 10) continue // evita chocar con el bloque de marca
    ctx.fillText(`${cmPerMin} cm/min`, xr, midTop + midH * 0.63)
  }

  // Etiquetas de minuto (debajo de la banda TOCO)
  ctx.fillStyle = th.timeLabel; ctx.font = '10px system-ui'; ctx.textAlign = 'center'
  for (let cm = 3; cm <= length; cm += 3) ctx.fillText(cm / cmPerMin + "'", axisW + cm * pxCm, canvasH - marginBottom * 0.25)

  // Logo + crédito, dentro del ancho del trazado
  try {
    const logo = await loadImage('/logo-icon.png')
    ctx.drawImage(logo, logoX, logoY, logoSize, logoSize)
    ctx.textAlign = 'left'; ctx.fillStyle = th.timeLabel
    ctx.font = 'bold 7px system-ui'
    ctx.fillText(brandLine1, brandTextX, midTop + midH * 0.42)
    ctx.fillStyle = th.tocoLabel
    ctx.fillText(brandLine2, brandTextX, midTop + midH * 0.72)
  } catch {
    // si el logo no carga (offline, etc.) se omite sin romper la exportación
  }

  // TOCO (curva)
  const tocoPath: { v: number; lost: boolean }[] = []
  for (let i = 0; i < trace.count; i++) tocoPath.push(trace.toco(i))
  ctx.fillStyle = th.tocoFill
  ctx.beginPath()
  tocoPath.forEach((p, i) => { const x = axisW + trace.x(i), y = tocoToPxL(p.v); i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y) })
  ctx.lineTo(axisW + trace.end, tocoBottom); ctx.lineTo(axisW, tocoBottom); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = th.toco; ctx.lineWidth = 1.5
  ctx.beginPath()
  let tocoPenDown = false
  tocoPath.forEach((p, i) => {
    const x = axisW + trace.x(i)
    if (p.lost) { tocoPenDown = false; return }
    const y = tocoToPxL(p.v)
    if (!tocoPenDown) { ctx.moveTo(x, y); tocoPenDown = true } else ctx.lineTo(x, y)
  })
  ctx.stroke()

  // FCF (curva)
  ctx.strokeStyle = th.fhr; ctx.lineWidth = th.fhrLineWidth
  ctx.shadowColor = th.fhrGlow; ctx.shadowBlur = th.fhrGlowBlur
  ctx.beginPath()
  let penDown = false
  for (let i = 0; i < trace.count; i++) {
    const fhr = trace.fhr(i)
    if (fhr === null) { penDown = false; continue }
    const x = axisW + trace.x(i)
    const y = fhrToPxL(clamp(fhr, FHR_MIN, FHR_MAX))
    if (!penDown) { ctx.moveTo(x, y); penDown = true }
    else ctx.lineTo(x, y)
  }
  ctx.stroke()
  ctx.shadowBlur = 0

  return canvas
}

// ── PNG: incrustar DPI real (chunk pHYs) ──────────────────
function crc32(buf: Uint8Array): number {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1)
    table[n] = c >>> 0
  }
  let crc = 0xFFFFFFFF
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}
function addPhysChunk(pngBytes: Uint8Array, dpi: number): Uint8Array {
  const pxPerMeter = Math.round(dpi / 0.0254)
  const typeAndData = new Uint8Array(13)
  typeAndData.set([0x70, 0x48, 0x59, 0x73], 0) // 'pHYs'
  new DataView(typeAndData.buffer).setUint32(4, pxPerMeter, false)
  new DataView(typeAndData.buffer).setUint32(8, pxPerMeter, false)
  typeAndData[12] = 1 // unidad: metro
  const crc = crc32(typeAndData)
  const chunk = new Uint8Array(4 + 13 + 4)
  new DataView(chunk.buffer).setUint32(0, 9, false) // longitud de datos = 9
  chunk.set(typeAndData, 4)
  new DataView(chunk.buffer).setUint32(17, crc, false)

  const insertAt = 33 // firma PNG (8) + chunk IHDR completo (4+4+13+4=25)
  const out = new Uint8Array(pngBytes.length + chunk.length)
  out.set(pngBytes.subarray(0, insertAt), 0)
  out.set(chunk, insertAt)
  out.set(pngBytes.subarray(insertAt), insertAt + chunk.length)
  return out
}

function downloadPNG(canvas: HTMLCanvasElement, name: string) {
  canvas.toBlob(blob => {
    if (!blob) return
    blob.arrayBuffer().then(buf => {
      const withDpi = addPhysChunk(new Uint8Array(buf), EXPORT_DPI)
      const finalBlob = new Blob([withDpi], { type: 'image/png' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(finalBlob); a.download = caseFileName(name, 'png'); a.click()
    })
  }, 'image/png')
}

// ── Slider ────────────────────────────────────────────────
// Botón − o +: un toque avanza un paso; si se mantiene apretado, sigue avanzando.
function StepButton({ icon: Icon, name, onStep }: { icon: LucideIcon; name: string; onStep: () => boolean }) {
  const U = useUI()
  const step = useRef(onStep)
  step.current = onStep // la del último dibujo, con el valor al día
  const timer = useRef(0)
  const stop = () => window.clearTimeout(timer.current)
  useEffect(() => stop, [])
  const press = (wait: number) => { if (step.current()) timer.current = window.setTimeout(press, wait, 70) }
  return (
    <button
      type="button" aria-label={name}
      onPointerDown={ev => { if (ev.button === 0) press(400) }}
      onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onClick={ev => { if (ev.detail === 0) step.current() }} // con el teclado o un lector de pantalla
      className="w-7 h-7 shrink-0 rounded-md flex items-center justify-center select-none touch-manipulation transition-opacity hover:opacity-60"
      style={{ color: U.text }}
    ><Icon size={15} /></button>
  )
}

// Cada cuánto van las marcas de la regla y las marcas largas. Las largas siguen lo que ya mide el papel
// (30 lpm, 25 mmHg) y el reloj (15 min, 60 s).
function graduation(range: number, step: number, unit: string): [number, number] {
  const every = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20].find(m => m >= step - 1e-9 && range / m <= 36) ?? 50
  if (range / every <= 10) return [every, every]
  if (every === 5 && unit === 'lpm') return [5, 30]
  if (every === 5 && (unit === 'min' || unit === 's')) return [5, 15]
  if (every === 10 && unit === 's') return [10, 60]
  return [every, every * (every === 0.5 ? 10 : 5)]
}
function Ruler({ min, max, step, unit, value, color }: { min: number; max: number; step: number; unit: string; value: number; color: string }) {
  const U = useUI()
  const [every, long] = graduation(max - min, step, unit), per = Math.round(long / every)
  const at = (v: number) => `${100 * clamp((v - min) / (max - min), 0, 1)}%`
  const marks = []
  for (let i = Math.ceil(min / every - 1e-6); i * every <= max + 1e-6; i++) {
    const x = at(i * every), big = i % per === 0
    marks.push(<line key={i} x1={x} x2={x} y1={13} y2={big ? 21 : 17} stroke={i * every <= value + 1e-6 ? color : big ? U.toggleOff : U.borderStrong} />)
  }
  return (
    <svg className="ruler-marks" width="100%" height={24} shapeRendering="crispEdges" aria-hidden="true">
      {marks}
      <line x1={0} x2="100%" y1={12.5} y2={12.5} stroke={U.borderStrong} />
      <line x1={0} x2={at(value)} y1={12.5} y2={12.5} stroke={color} strokeWidth={3} />
    </svg>
  )
}

// Todos los números del panel se ajustan igual: escribiendo el valor, con − / + o moviendo la marca de la regla.
// `step` es el paso de la regla y `jump` el de los botones, que además redondean (37 → 40).
// Con `typedMax` se puede escribir un valor mayor que el tope de la regla.
function Slider({ label, value, min, max, step = 1, jump = step, typedMax = max, unit = '', onChange, color, note }: {
  label: string; value: number; min: number; max: number; step?: number; jump?: number; typedMax?: number
  unit?: string; onChange: (v: number) => void; color?: string; note?: string
}) {
  const U = useUI()
  const c = color ?? U.accent
  const [draft, setDraft] = useState<string | null>(null) // número a medio escribir; null = muestra el valor vigente
  const typing = useRef(0)
  useEffect(() => () => window.clearTimeout(typing.current), [])
  const valid = (text: string) => text !== '' && Number(text) >= min && Number(text) <= typedMax

  const set = (v: number) => {
    window.clearTimeout(typing.current)
    setDraft(null)
    if (v !== value) onChange(v)
  }
  // Mientras se escribe, espera una pausa: así el trazado no salta con el «1» de un «14,5».
  const type = (text: string) => {
    setDraft(text)
    window.clearTimeout(typing.current)
    if (valid(text)) typing.current = window.setTimeout(() => onChange(Number(text)), 350)
  }
  const accept = () => {
    if (draft !== null) set(draft === '' ? value : clamp(Number(draft), min, typedMax))
  }
  // Avanza al próximo múltiplo de `jump`; devuelve false si ya estaba en el tope.
  const nudge = (dir: 1 | -1) => {
    const from = draft !== null && valid(draft) ? Number(draft) : value
    const next = round2((dir > 0 ? Math.floor(from / jump + 1e-6) + 1 : Math.ceil(from / jump - 1e-6) - 1) * jump)
    const to = dir > 0 ? Math.max(from, Math.min(max, next)) : clamp(next, min, max)
    set(to)
    return to !== from
  }

  const text = draft ?? String(round2(value))
  return (
    <div className="mb-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-ui leading-tight flex flex-wrap items-baseline gap-x-1.5" style={{ color: U.text }}>
          <span>{label}</span>{note && <span className="text-note leading-tight first-letter:uppercase inline-block" style={{ color: U.textMuted }}>{note}</span>}
        </span>
        <span className="flex items-baseline shrink-0">
          <input
            type="number" inputMode="decimal" step="any" min={min} max={typedMax} aria-label={label} title="Escribe el valor"
            value={text}
            onChange={ev => type(ev.target.value)}
            onBlur={accept}
            onKeyDown={ev => {
              if (ev.key === 'Enter') accept()
              if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') { ev.preventDefault(); nudge(ev.key === 'ArrowUp' ? 1 : -1) }
            }}
            onWheel={ev => ev.currentTarget.blur()} // al bajar por el panel, la rueda no cambia el número
            className="ruler-value figure"
            style={{ width: `${Math.max(2, text.length) * 0.53 + 0.6}em`, marginRight: unit ? 1 : -3, color: U.headerText, '--box': U.inputBg, '--line': U.inputBorder, '--ink': U.accent } as React.CSSProperties}
          />
          {unit && <span className="text-note" style={{ color: U.textMuted }}>{unit}</span>}
        </span>
      </div>
      <div className="flex items-center gap-1 -mx-1.5">
        <StepButton icon={Minus} name={`Disminuir ${label}`} onStep={() => nudge(-1)} />
        <div className="ruler" style={{ '--mark': U.accent } as React.CSSProperties}>
          <Ruler min={min} max={max} step={step} unit={unit} value={value} color={c} />
          <input
            type="range" min={min} max={max} step={step} value={value} aria-label={label}
            onChange={ev => set(round2(Number(ev.target.value)))}
          />
        </div>
        <StepButton icon={Plus} name={`Aumentar ${label}`} onStep={() => nudge(1)} />
      </div>
    </div>
  )
}

// ── Toggle ────────────────────────────────────────────────
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  const U = useUI()
  return (
    <div className="flex items-center justify-between mb-3">
      <span className="text-ui" style={{ color: U.text }}>{label}</span>
      <button
        type="button" role="switch" aria-checked={value} aria-label={label}
        onClick={() => onChange(!value)}
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-lg transition-colors"
        style={{ background: value ? U.accent : U.toggleOff }}
      >
        <span
          className="inline-block h-3.5 w-3.5 rounded-sm transition-all"
          style={{ marginLeft: value ? 19 : 3, background: value ? U.onPrimary : '#ffffff' }}
        />
      </button>
    </div>
  )
}

// ── SelectField (selector categórico genérico) ─────────────
function SelectField<T extends string>({ label, value, options, onChange, note }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; note?: string
}) {
  const U = useUI()
  return (
    <div className="mb-2.5">
      <label className="text-note block mb-1" style={{ color: U.textMuted }}>{label}</label>
      <span className="relative block">
        <select
          value={value} aria-label={label}
          onChange={ev => onChange(ev.target.value as T)}
          className="appearance-none w-full text-ui font-semibold rounded-lg pl-2.5 pr-8 py-2 text-ellipsis"
          style={{ background: 'var(--field)', color: U.inputText }}
        >
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: U.textMuted }} />
      </span>
      {note && <p className="text-note mt-1" style={{ color: U.textMuted }}>{note}</p>}
    </div>
  )
}

// ── Miniaturas ────────────────────────────────────────────
// Las dibuja el mismo motor del trazado, así que muestran lo que de verdad saldrá.
type Picture =
  | { kind: 'none' }
  | { kind: 'type'; type: Decel['type'] }                     // con su contracción, para ver el desfase
  | { kind: 'decel'; type: Decel['type']; shape: DecelShape }
  | { kind: 'accel'; shape: AccelShape }
  | { kind: 'contr'; shape: ContractionShape }
  | { kind: 'var'; band: VarBand }
interface Drawing { fhr?: string; toco?: string; guide?: string; mark?: string; text?: { x: number; y: number; s: string } }
const PIC_W = 100, PIC_H = 44, PIC_SEED = 77

function computeDrawing(pic: Picture): Drawing {
  // De `seconds` de trazado a un dibujo de PIC_W × PIC_H; `lo`–`hi` (lpm o mmHg) ocupa de `bottom` a `top`.
  const line = (seconds: number, lo: number, hi: number, top: number, bottom: number, at: (x: number) => number) =>
    Array.from({ length: 161 }, (_, i) => {
      const y = bottom - (clamp(at(i / 160 * seconds), lo, hi) - lo) / (hi - lo) * (bottom - top)
      return `${i ? 'L' : 'M'}${(i / 160 * PIC_W).toFixed(1)} ${y.toFixed(1)}`
    }).join('')
  const config = (seconds: number, events: Partial<CTGConfig>): CTGConfig => ({
    duration: seconds / 60, decels: [], accels: [], contractions: [], activeSegTime: -1, activeTocoSegTime: -1, paper: true,
    segments: [{ id: 0, time: 0, baseline: 140, varAmp: 3, stv: 0.35, artifact: 0 }],
    tocoSegments: [{ id: 0, time: 0, tone: 8, noise: 0, artifact: 0 }], engine: ENGINE, seed: PIC_SEED, ...events,
  })
  const fhr = (c: CTGConfig) => { const f = fhrSampler(c); return (x: number) => f(x / 60, x) ?? 140 }
  const toco = (c: CTGConfig) => { const f = tocoSampler(c); return (x: number) => f(x / 60, x).v }

  if (pic.kind === 'none') return { fhr: line(180, 45, 160, 4, 28, fhr(config(180, {}))) }

  if (pic.kind === 'var') {
    const c = config(120, {})
    c.segments = [{ ...c.segments[0], ...VAR_BAND_VALUES[pic.band] }]
    return { fhr: line(120, 108, 180, 2, PIC_H - 2, fhr(c)) }
  }

  if (pic.kind === 'contr') {
    // «Natural»: tres seguidas, para que se vea que cada una sale distinta.
    const natural = pic.shape === 'natural', long = pic.shape === 'pushing' || pic.shape === 'plateau'
    const c = config(natural ? 500 : 190, { contractions: (natural ? [1.4, 4.2, 6.9] : [1.4]).map((time, i) =>
      ({ time, duration: long ? 0.8 : 0.6, amplitude: natural ? [75, 62, 80][i] : 78, shape: pic.shape })) })
    return { toco: line(c.duration * 60, 0, 95, 4, PIC_H - 3, toco(c)) }
  }

  if (pic.kind === 'accel') {
    const shapes: AccelShape[] = pic.shape === 'natural' ? ['round', 'double', 'point'] : [pic.shape]
    const c = config(shapes.length * 85, { accels: shapes.map((shape, i) => ({ time: (18 + 85 * i) / 60, amplitude: 30, duration: 50, shape })) })
    return { fhr: line(c.duration * 60, 130, 175, 4, PIC_H - 4, fhr(c)) }
  }

  if (pic.kind === 'decel') {
    const { type } = pic, long = type === 'prolonged', gradual = type === 'late' || type === 'early'
    const sizeOf = (shape: DecelShape) => long ? 240 : gradual || isComplicated(type) ? 90 : shape === 'slow' ? 70 : shape === 'double' ? 60 : 45
    const shapes = pic.shape === 'natural' ? decelShapes(type).filter(o => o.share).map(o => o.value) : [pic.shape]
    const slot = long ? 330 : gradual || isComplicated(type) ? 150 : 115, before = long ? 40 : gradual ? 30 : 22
    const c = config(shapes.length * slot, { decels: shapes.map((shape, i) =>
      ({ ...blankDecel(type, (before + slot * i) / 60), depth: 50, duration: sizeOf(shape), shape })) })
    return { fhr: line(c.duration * 60, 84, 168, 4, PIC_H - 4, fhr(c)) }
  }

  // Tipo: la FCF arriba y la contracción abajo, con los valores con que se crea.
  const { type } = pic, seconds = type === 'prolonged' ? 360 : 180, acme = type === 'prolonged' ? 70 : 60
  const contractions: Contraction[] = [{ time: acme / 60, duration: 0.5, amplitude: 75, shape: 'bell' }]
  const blank = blankDecel(type, (acme - 12) / 60)
  const d: Decel = { ...blank, ...computeDecelTypeDefaults(type, blank, 0, [], contractions, config(seconds, {}).segments), shape: decelShapes(type)[1].value }
  const c = config(seconds, { decels: [d], contractions })
  const px = (sec: number) => +(sec / seconds * PIC_W).toFixed(1), py = (v: number) => +(29 - (v - 50) / 115 * 26).toFixed(1)
  const from = px(d.time * 60), to = px(d.time * 60 + d.duration), tick = (x: number, y: number) => `M${x} ${y - 1.5}V${y + 1.5}`
  const drawing: Drawing = {
    fhr: line(seconds, 50, 165, 3, 29, fhr(c)), toco: line(seconds, 0, 100, 32, PIC_H - 1, toco(c)),
    guide: type === 'late' || type === 'early' ? `M${px(acme)} 2V${PIC_H - 1}` : undefined,
  }
  // La marca señala el criterio de la «regla de los 60» que se cumple.
  if (type === 'variableComplicatedDuration') { drawing.mark = `M${from} 24H${to}${tick(from, 24)}${tick(to, 24)}`; drawing.text = { x: to + 2, y: 26.5, s: `${d.duration} s` } }
  if (type === 'variableComplicatedDepth') { drawing.mark = `M0 ${py(60)}H${PIC_W}`; drawing.text = { x: 2, y: py(60) - 2, s: '60 lpm' } }
  if (type === 'variableComplicatedAmplitude') {
    const x = to + 5, half = (y: number) => `M${x - 1.5} ${y}h3`
    drawing.mark = `M${x} ${py(140)}V${py(140 - d.depth)}${half(py(140))}${half(py(140 - d.depth))}`; drawing.text = { x: x + 3, y: py(100) + 2, s: `${d.depth} lpm` }
  }
  return drawing
}
const drawings = new Map<string, Drawing>()
const drawingOf = (pic: Picture) => {
  const key = JSON.stringify(pic)
  if (!drawings.has(key)) drawings.set(key, computeDrawing(pic))
  return drawings.get(key)!
}

function Thumb({ picture }: { picture: Picture }) {
  const U = useUI(), d = drawingOf(picture)
  const stroke = { fill: 'none', strokeWidth: 1.5, strokeLinejoin: 'round' as const, vectorEffect: 'non-scaling-stroke' as const }
  return (
    <svg viewBox={`0 0 ${PIC_W} ${PIC_H}`} className="block w-full" aria-hidden="true">
      {d.guide && <path d={d.guide} {...stroke} strokeWidth={1} stroke={U.textFaint} strokeDasharray="2 2" />}
      {d.mark && <path d={d.mark} {...stroke} strokeWidth={1} stroke={U.text} />}
      {d.text && <text x={d.text.x} y={d.text.y} fontSize={7} fontWeight={600} fill={U.text}>{d.text.s}</text>}
      {d.toco && <path d={d.toco} {...stroke} stroke={U.toco} />}
      {d.fhr && <path d={d.fhr} {...stroke} stroke={U.fhr} />}
    </svg>
  )
}

// ── Menú con miniaturas ───────────────────────────────────
// Se abre dentro del panel, bajo el botón. Flechas para recorrerlo, Escape para cerrar.
interface PictureOption<T> { value: T; label: string; hint?: string }
function PictureField<T extends string>({ label, value, options, picture, shown, onChange, note }: {
  label: string; value: T; options: PictureOption<T>[]; picture: (v: T) => Picture
  shown?: T // lo que muestra el botón cerrado, si no es la miniatura de `value`
  onChange: (v: T) => void; note?: string
}) {
  const U = useUI()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null)
  const listId = useId(), current = options.find(o => o.value === value)!
  const [name, aside] = current.hint ? [current.label, current.hint] : current.label.replace(')', '').split(' (') // «Natural (cada una distinta)» en dos líneas
  const close = () => { setOpen(false); button.current?.focus({ preventScroll: true }) }

  useEffect(() => {
    if (!open) return
    list.current?.scrollIntoView({ block: 'nearest' })
    list.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true })
    // Con `click` y no al apretar, para que nada se mueva bajo el puntero a mitad de un gesto.
    const outside = (ev: MouseEvent) => { if (!root.current?.contains(ev.target as Node)) setOpen(false) }
    document.addEventListener('click', outside)
    return () => document.removeEventListener('click', outside)
  }, [open])

  const onKeyDown = (ev: React.KeyboardEvent) => {
    if (!open) return
    if (ev.key === 'Escape') { ev.preventDefault(); close(); return }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 }[ev.key]
    if (!step) return
    ev.preventDefault()
    const items = [...list.current!.querySelectorAll<HTMLElement>('[role=option]')]
    items[clamp(items.indexOf(document.activeElement as HTMLElement) + step, 0, items.length - 1)].focus()
  }
  return (
    <div ref={root} className="mb-2.5" onKeyDown={onKeyDown}>
      <span className="text-note block mb-1" style={{ color: U.textMuted }}>{label}</span>
      <button ref={button} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}
        data-value={value} onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2.5 text-left rounded-lg px-2 py-1.5"
        style={{ background: 'var(--field)', boxShadow: open ? `inset 0 0 0 1.5px ${U.accent}` : undefined, color: U.inputText }}>
        <span className="block flex-shrink-0" style={{ width: 76 }}><Thumb picture={picture(shown ?? value)} /></span>
        <span className="flex-1 min-w-0 text-ui font-semibold leading-tight">
          {name}
          {aside && <span className="text-note font-normal leading-tight block mt-0.5" style={{ color: U.textMuted }}>{aside[0].toUpperCase() + aside.slice(1)}</span>}
        </span>
        <ChevronDown size={16} aria-hidden="true" className="shrink-0 transition-transform" style={{ color: U.textMuted, transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      {open && (
        <div ref={list} id={listId} role="listbox" aria-label={label} className="grid grid-cols-2 gap-1 mt-1.5">
          {options.map(o => {
            const selected = o.value === value
            return (
              <button key={o.value} type="button" role="option" aria-selected={selected} data-value={o.value}
                onClick={() => { onChange(o.value); close() }}
                className="rounded-lg py-1.5 px-1.5 text-left flex flex-col transition-opacity hover:opacity-80"
                style={{ background: 'var(--field)', boxShadow: selected ? `inset 0 0 0 2px ${U.accent}` : undefined, color: U.inputText }}>
                <Thumb picture={picture(o.value)} />
                <span data-name className="text-note font-semibold leading-tight mt-1 block">{o.label}</span>
                {o.hint && <span className="text-note leading-tight mt-0.5 block" style={{ color: U.textMuted }}>{o.hint}</span>}
              </button>
            )
          })}
        </div>
      )}
      {note && <p className="text-note mt-1" style={{ color: U.textMuted }}>{note}</p>}
    </div>
  )
}

const DECEL_TYPE_OPTIONS: PictureOption<Decel['type']>[] = [
  { value: 'variable', label: 'Barorreceptora simple' },
  { value: 'variableComplicatedDuration', label: 'Barorreceptora complicada', hint: 'Regla de los 60: duración ≥60 s' },
  { value: 'variableComplicatedDepth', label: 'Barorreceptora complicada', hint: 'Regla de los 60: nadir ≤60 lpm' },
  { value: 'variableComplicatedAmplitude', label: 'Barorreceptora complicada', hint: 'Regla de los 60: amplitud ≥60 lpm' },
  { value: 'variableShoulders', label: 'Barorreceptora con hombros' },
  { value: 'late', label: 'Quimiorreceptora', hint: 'Nadir 1 min después del acmé' },
  { value: 'early', label: 'Precoz (espejo)', hint: 'Nadir coincide con el acmé' },
  { value: 'prolonged', label: 'Prolongada', hint: '4 min' },
]
const typePicture = (type: Decel['type'] | 'ninguna'): Picture => type === 'ninguna' ? { kind: 'none' } : { kind: 'type', type }
const decelPicture = (type: Decel['type']) => (shape: DecelShape): Picture => ({ kind: 'decel', type, shape })
const accelPicture = (shape: AccelShape): Picture => ({ kind: 'accel', shape })
const contrPicture = (shape: ContractionShape): Picture => ({ kind: 'contr', shape })

// ── Selector «Forma» de una desaceleración o aceleración ──
// `shape` es la elegida (sin valor = la de siempre) y `drawn` la que se ve. En «Natural» dice cuál tomó.
// El motor anterior no tiene formas.
const shapeName = <T,>(options: ShapeOption<T>[], shape: T) => options.find(o => o.value === shape)!.label
const shortShapeName = <T,>(options: ShapeOption<T>[], shape: T) => shapeName(options, shape).split(' (')[0]
function ShapeField<T extends string>({ shape, drawn, options, picture, engine, uniform, onChange }: {
  shape: T | undefined; drawn: T; options: ShapeOption<T>[]; picture: (s: T) => Picture; engine: number; uniform?: boolean; onChange: (s: T) => void
}) {
  const U = useUI()
  if (engine !== ENGINE) return (
    <p className="text-note mb-2.5" style={{ color: U.textFaint }}>
      Para elegir la forma, activa el motor nuevo (pestaña General).
    </p>
  )
  const name = shapeName(options, drawn)
  return (
    <PictureField label="Forma" value={shape ?? options[1].value} shown={drawn} options={options} picture={picture} onChange={onChange}
      note={shape === options[0].value ? `En este trazado: ${name[0].toLowerCase()}${name.slice(1)}${uniform ? ', igual en todas' : ''}` : undefined} />
  )
}

// ── CyclingField (General y Asistido) ──────────────────────
function CyclingField({ value: c, onChange, duration, varAmp }: {
  value: Cycling | null; onChange: (c: Cycling | null) => void; duration: number
  varAmp: number // la mayor variabilidad del trazado
}) {
  const U = useUI()
  const last = useRef(CYCLING_DEFAULT) // para recuperar los valores al apagar y volver a encender
  useEffect(() => { if (c) last.current = c }, [c])
  const set = (k: keyof Cycling) => (v: number) => onChange({ ...c!, [k]: v })
  const periods = c ? restPeriods(c, duration) : []
  return (
    <div className="mb-2.5">
      <Toggle label="Cycling" value={!!c} onChange={on => onChange(on ? last.current : null)} />
      <p className="text-note -mt-1.5 mb-2" style={{ color: U.textFaint }}>
        Alterna períodos de reposo fetal (variabilidad baja) y de actividad (la variabilidad elegida).
      </p>
      {c && (
        <div className="-mx-3.5 px-3.5 pt-3 pb-1 mb-4 border-y" style={{ background: U.cardBg, borderColor: U.border }}>
          <Slider label="Primer reposo" value={c.start}  min={0} max={duration} unit="min" onChange={set('start')} />
          <Slider label="Reposo"        value={c.rest}   min={5} max={90} jump={5} unit="min" onChange={set('rest')} />
          <Slider label="Actividad"     value={c.active} min={5} max={90} jump={5} unit="min" onChange={set('active')} />
          <Slider label="Variabilidad en reposo" value={c.restVar} min={0} max={10} step={0.5} unit="lpm" color={U.fhr}
            note={varLabel(c.restVar)} onChange={set('restVar')} />
          <p className="text-note mb-2" style={{ color: U.textMuted }}>
            {periods.length ? `Reposo en: ${periods.map(([a, b]) => `min ${comma(a)} a ${comma(b)}`).join(', ')}` : 'El trazado termina antes del primer reposo.'}
          </p>
          {varAmp <= c.restVar && (
            <Warning>No hay variabilidad mayor que la de reposo: el cycling no se va a notar.</Warning>
          )}
        </div>
      )}
    </div>
  )
}

const VAR_BAND_OPTIONS: PictureOption<VarBand>[] = [
  { value: 'ausente', label: 'Ausente', hint: 'Menos de 2 lpm' }, { value: 'minima', label: 'Mínima', hint: '2 a menos de 5 lpm' },
  { value: 'normal', label: 'Normal', hint: '5 a 25 lpm' }, { value: 'marcada', label: 'Marcada', hint: 'Más de 25 lpm' },
]
const varPicture = (band: VarBand): Picture => ({ kind: 'var', band })

// ── AssistedPanel (modo Asistido) ──────────────────────────
function AssistedPanel({ params: p, onChange, onGenerate, hasExistingWork }: {
  params: AssistedParams; onChange: (p: AssistedParams) => void
  onGenerate: () => void; hasExistingWork: boolean
}) {
  const U = useUI()
  const set = <K extends keyof AssistedParams>(k: K, v: AssistedParams[K]) => onChange({ ...p, [k]: v })

  return (
    <div className="flex-1 px-3.5 py-3 overflow-y-auto">
      <p className="text-note mb-3" style={{ color: U.textFaint }}>
        Describe el caso a alto nivel; el motor arma una propuesta que después puedes ajustar con las herramientas manuales de siempre.
      </p>

      <SectionTitle>Trazado</SectionTitle>
      <Slider label="Duración" value={p.duration} min={5} max={DURATION_MAX} unit="min" onChange={v => set('duration', v)} />
      <Slider label="FCF Basal" value={p.baseline} min={60} max={210} jump={5} unit="lpm" color={U.fhr} onChange={v => set('baseline', v)} />
      <PictureField label="Variabilidad" value={p.varBand} options={VAR_BAND_OPTIONS} picture={varPicture} onChange={v => set('varBand', v)} />
      <CyclingField value={p.cycling} onChange={v => set('cycling', v)} duration={p.duration} varAmp={VAR_BAND_VALUES[p.varBand].varAmp} />
      <SelectField label="Aceleraciones" value={p.accelBand} onChange={v => set('accelBand', v)} options={[
        { value: 'ninguna', label: 'Ninguna' }, { value: 'ocasionales', label: 'Ocasionales (~1 cada 10 min)' },
        { value: 'frecuentes', label: 'Frecuentes (~1 cada 4 min)' }, { value: 'reactivo', label: 'Reactivo (criterio NST)' },
      ]} />
      {p.accelBand !== 'ninguna' && (
        <PictureField label="Forma de las aceleraciones" value={p.accelForma} options={ACCEL_SHAPES} picture={accelPicture} onChange={v => set('accelForma', v)} />
      )}

      <SectionTitle>Contracciones</SectionTitle>
      <Slider label="Frecuencia" value={p.contrFreq10} min={1} max={6} unit="en 10 min" color={U.toco}
        note={p.contrFreq10 > 5 ? 'Taquisistolia' : undefined}
        onChange={v => set('contrFreq10', v)} />
      <SelectField label="Intensidad" value={p.contrIntensidad} onChange={v => set('contrIntensidad', v)} options={[
        { value: 'normal', label: 'Normal' }, { value: 'intensa', label: 'Intensa' },
      ]} />
      <PictureField label="Forma" value={p.contrForma} options={CONTR_SHAPES} picture={contrPicture} onChange={v => set('contrForma', v)} />

      <SectionTitle>Desaceleraciones</SectionTitle>
      <PictureField label="Tipo" value={p.decelType} options={[{ value: 'ninguna', label: 'Ninguna' }, ...DECEL_TYPE_OPTIONS]} picture={typePicture}
        onChange={v => onChange({ ...p, decelType: v, decelForma: v === 'ninguna' ? p.decelForma : keepShape(v, p.decelForma) })} />
      {p.decelType !== 'ninguna' && (
        <PictureField label="Forma" value={p.decelForma} options={decelShapes(p.decelType)} picture={decelPicture(p.decelType)} onChange={v => set('decelForma', v)} />
      )}
      {p.decelType !== 'ninguna' && !isRegla60(p.decelType as Decel['type']) && (
        <SelectField label="Severidad" value={p.decelSeveridad} onChange={v => set('decelSeveridad', v)} options={[
          { value: 'leve', label: 'Leve' }, { value: 'moderada', label: 'Moderada' }, { value: 'severa', label: 'Severa' },
        ]} />
      )}
      {p.decelType !== 'ninguna' && (
        <SelectField label="Frecuencia de aparición" value={p.decelFrecuencia} onChange={v => set('decelFrecuencia', v)} options={[
          { value: 'recurrentes', label: 'Recurrentes (>50% de las contracciones)' },
          { value: 'intermitentes', label: 'Intermitentes (<50% de las contracciones)' },
        ]} />
      )}

      {hasExistingWork && (
        <Warning>Esto va a reemplazar el trazado que ya tienes armado.</Warning>
      )}
      <button
        onClick={onGenerate}
        className="w-full py-2.5 rounded-lg text-ui font-semibold transition-colors mt-2"
        style={{ background: U.exportPrimaryBg, color: U.onPrimary }}
      >Generar propuesta</button>
    </div>
  )
}

// ── SectionTitle ──────────────────────────────────────────
function SectionTitle({ children }: { children: React.ReactNode }) {
  const U = useUI()
  return <h2 className="title text-lead mb-2.5 mt-5 first:mt-1 pb-1.5 border-b" style={{ color: U.headerText, borderColor: U.borderStrong }}>{children}</h2>
}

// Marca: el logo y el nombre, siempre juntos y siempre iguales.
function Brand({ size, color }: { size: number; color: string }) {
  return (
    <span className="flex items-center" style={{ gap: size * 0.26, color }}>
      <img src="/logo.svg" alt="" width={size} height={size} className="shrink-0" />
      <span className="brand leading-tight" style={{ fontSize: Math.max(17, size * 0.42) }}>CTG Creator</span>
    </span>
  )
}

// Botón de solo ícono (quitar, duplicar). No activa la tarjeta que lo contiene.
function IconButton({ icon: Icon, label, name = label, onClick }: { icon: LucideIcon; label: string; name?: string; onClick: () => void }) {
  const U = useUI()
  return (
    <button type="button" title={label} aria-label={name} onClick={ev => { ev.stopPropagation(); onClick() }}
      className="shrink-0 w-7 h-7 flex items-center justify-center rounded-md transition-opacity hover:opacity-60" style={{ color: U.textMuted }}>
      <Icon size={16} />
    </button>
  )
}

// Aviso dentro del panel.
function Warning({ children }: { children: React.ReactNode }) {
  const U = useUI()
  return <p className="text-note flex gap-1.5 my-2" style={{ color: U.warn }}><TriangleAlert size={15} className="shrink-0 mt-0.5" /> {children}</p>
}

// ── Silueta de un evento ──────────────────────────────────
// Lo que un evento aporta al trazado, segundo a segundo (lpm o mmHg): la dibuja el mismo motor, sin variabilidad.
interface Effect { from: number; values: number[] } // `from`: segundo del primer valor
const effects = new WeakMap<object, Effect & { key: string }>() // los eventos no se modifican: al cambiar uno, se crea otro
function effectOf(kind: ElementKind, el: Decel | Accel | Contraction, engine: number, seed: number): Effect {
  const key = `${engine}/${seed}`, known = effects.get(el)
  if (known?.key === key) return known
  const [t0, t1] = elementSpan(kind, el), from = Math.max(0, Math.floor(t0 * 60) - 60), to = Math.ceil(t1 * 60) + 60
  const config: CTGConfig = {
    duration: to / 60 + 1, activeSegTime: -1, activeTocoSegTime: -1, paper: true, engine, seed,
    decels: kind === 'decel' ? [el as Decel] : [], accels: kind === 'accel' ? [el as Accel] : [], contractions: kind === 'contr' ? [el as Contraction] : [],
    segments: [{ id: 0, time: 0, baseline: 140, varAmp: 0, stv: 0.35, artifact: 0 }],
    tocoSegments: [{ id: 0, time: 0, tone: 0, noise: 0, artifact: 0 }],
  }
  // El trazado con el evento menos el trazado sin él.
  const fhr = fhrSampler(config), still = fhrSampler({ ...config, decels: [], accels: [] }), toco = tocoSampler(config)
  const all = Array.from({ length: to - from + 1 }, (_, i) => {
    const x = from + i
    return kind === 'contr' ? toco(x / 60, x).v : fhr(x / 60, x)! - still(x / 60, x)!
  })
  const seen = all.map((v, i) => Math.abs(v) > 0.8 ? i : -1).filter(i => i >= 0)
  const first = Math.max(0, (seen[0] ?? 1) - 1), effect = { key, from: from + first, values: all.slice(first, (seen[seen.length - 1] ?? 1) + 2) }
  effects.set(el, effect)
  return effect
}

// En la lista del panel, todas a la misma escala, para compararlas.
const OUTLINE_W = 58, OUTLINE_H = 34
function outlineOf(kind: ElementKind, el: Decel | Accel | Contraction, engine: number, seed: number) {
  const { values } = effectOf(kind, el, engine, seed)
  const top = Math.max(0, ...values), low = Math.min(0, ...values)
  const sx = Math.min(0.44, OUTLINE_W / values.length), sy = Math.min(kind === 'contr' ? 0.34 : 0.5, (OUTLINE_H - 2) / (top - low || 1))
  const base = kind === 'decel' ? top * sy + 1 : OUTLINE_H - 1, left = (OUTLINE_W - (values.length - 1) * sx) / 2
  const line = values.map((v, i) => `L${(left + i * sx).toFixed(1)} ${(base - v * sy).toFixed(1)}`).join('')
  return { base, path: `M${left.toFixed(1)} ${base}${line}L${(OUTLINE_W - left).toFixed(1)} ${base}Z` }
}
function Outline({ kind, el, engine, seed, name }: { kind: ElementKind; el: Decel | Accel | Contraction; engine: number; seed: number; name: string }) {
  const U = useUI(), color = kind === 'contr' ? U.toco : U.fhr
  const { base, path } = useMemo(() => outlineOf(kind, el, engine, seed), [kind, el, engine, seed])
  return (
    <svg width={OUTLINE_W} height={OUTLINE_H} viewBox={`0 0 ${OUTLINE_W} ${OUTLINE_H}`} role="img" aria-label={`Forma: ${name}`} className="shrink-0 overflow-visible">
      <path d={`M0 ${base}H${OUTLINE_W}`} stroke={U.borderStrong} />
      <path d={path} fill={color} fillOpacity={0.2} stroke={color} strokeWidth={1.4} strokeLinejoin="round" />
    </svg>
  )
}

// ── Fila de un evento ─────────────────────────────────────
// Abierta muestra sus controles; cerrada, sus valores y su silueta. En cada lista hay una sola abierta.
interface CardProps {
  open: boolean; selected: boolean; traceDuration: number
  onSelect: () => void; onRemove: () => void; onDuplicate?: () => void
}
function EventCard({ kind, index, title, details, outline, open, selected, onSelect, onRemove, onDuplicate, children }: Omit<CardProps, 'traceDuration'> & {
  kind: ElementKind; index: number; title: string; details: string[]; outline: React.ReactNode; children: React.ReactNode
}) {
  const U = useUI()
  // El número va marcado cuando el evento está señalado en el trazado.
  const number = (
    <span className="text-note font-semibold shrink-0 rounded-sm text-center" style={{ minWidth: 20, marginLeft: -4, background: selected ? U.accent : undefined, color: selected ? U.onPrimary : U.textMuted }}>{index + 1}</span>
  )
  return (
    <div data-card={`${kind}-${index}`} onClick={onSelect}
      className={`-mx-3.5 px-3.5 border-t ${open ? 'relative pt-2 pb-1.5' : 'py-2.5 flex items-center gap-2 cursor-pointer transition-colors'}`}
      style={{ borderColor: U.border, background: open ? U.cardBg : undefined, boxShadow: open ? OPEN_SHADOW : undefined, '--field': open ? U.fieldOnCard : undefined } as React.CSSProperties}>
      {open ? <>
        <div className="flex items-center gap-2">
          {number}
          <button type="button" aria-expanded={true} className="title text-lead leading-tight flex-1 text-left" style={{ color: U.headerText }}>{title}</button>
          <span className="flex items-center -mr-1.5">
            {onDuplicate && <IconButton icon={Copy} label="Duplicar" onClick={onDuplicate} />}
            <IconButton icon={X} label="Quitar" onClick={onRemove} />
          </span>
        </div>
        <div className="mt-1.5">{children}</div>
      </> : <>
        <span className="self-start mt-px flex">{number}</span>
        <span className="flex-1 min-w-0">
          <button type="button" aria-expanded={false} className="text-ui font-semibold leading-tight text-left block" style={{ color: U.headerText }}>{title}</button>
          <span className="text-note tight flex flex-wrap gap-x-[7px] mt-0.5" style={{ color: U.textMuted }}>{details.map((d, i) => <span key={i} className="whitespace-nowrap">{d}</span>)}</span>
        </span>
        {outline}
      </>}
    </div>
  )
}

// ── Fila de un tramo (FCF o TOCO) ─────────────────────────
function SegmentRow({ time, active, onSelect, onRemove, children }: { time: number; active: boolean; onSelect: () => void; onRemove: () => void; children: React.ReactNode }) {
  const U = useUI()
  return (
    <div onClick={onSelect} className="-mx-3.5 px-3.5 py-2 border-t cursor-pointer transition-colors" style={{ borderColor: U.border, background: active ? U.cardBg : undefined }}>
      <div className="flex items-center justify-between">
        <button type="button" aria-pressed={active} className={`text-ui text-left ${active ? 'title' : 'font-semibold'}`} style={{ color: U.headerText }}>
          {time === 0 ? 'Inicio' : `Desde el minuto ${comma(time)}`}
        </button>
        {time !== 0 && <span className="-my-1 -mr-1.5"><IconButton icon={X} label="Quitar tramo" onClick={onRemove} /></span>}
      </div>
      <div className="text-note flex gap-x-2.5 flex-wrap whitespace-nowrap" style={{ color: U.textMuted }}>{children}</div>
    </div>
  )
}
// Controles del tramo elegido, a todo el ancho del panel.
function SegmentEditor({ time, children }: { time: number; children: React.ReactNode }) {
  const U = useUI()
  return (
    <div className="-mx-3.5 px-3.5 pt-3 pb-1.5 mb-6 border-t relative" style={{ background: U.cardBg, borderColor: U.border, boxShadow: OPEN_SHADOW }}>
      <p className="title text-lead mb-2.5" style={{ color: U.headerText }}>{time === 0 ? 'Desde el inicio' : `Desde el minuto ${comma(time)}`}</p>
      {children}
    </div>
  )
}

// ── DecelCard ─────────────────────────────────────────────
function DecelCard({ decel, index, decels, contractions, segments, engine, seed, onChange, ...card }: CardProps & {
  decel: Decel; index: number; decels: Decel[]; contractions: Contraction[]; segments: Segment[]; engine: number; seed: number
  onChange: (d: Decel) => void
}) {
  const U = useUI()
  const gradual = decel.type === 'early' || decel.type === 'late'
  const shapes = decelShapes(decel.type), shape = engine === ENGINE ? drawnDecelShape(decel, seed) : shapes[1].value
  const { fall, rise } = decelTimes(decel, shape, seed)
  const changeType = (newType: Decel['type']) => {
    const defaults = computeDecelTypeDefaults(newType, decel, index, decels, contractions, segments)
    // onset/recovery se resetean a "sin definir" en cada cambio de tipo para que
    // el valor por defecto de caída/recuperación del tipo nuevo se muestre bien
    // (si no, el valor explícito que trae el botón "+ Agregar" se quedaba pegado).
    onChange({ ...decel, onset: undefined, recovery: undefined, innerVar: undefined, type: newType, ...defaults, shape: keepShape(newType, decel.shape) })
  }
  return (
    <EventCard {...card} kind="decel" index={index} title={DECEL_SHORT_NAME[decel.type]}
      details={[`min ${comma(decel.time)}`, `${comma(decel.depth)} lpm`, `${comma(decel.duration)} s`]}
      outline={<Outline kind="decel" el={decel} engine={engine} seed={seed} name={shortShapeName(shapes, shape)} />}>
      <PictureField label="Tipo" value={decel.type} picture={typePicture} onChange={changeType}
        options={decel.type === 'variableComplicated' // solo existe en casos antiguos: se muestra, pero no se ofrece
          ? [{ value: decel.type, label: DECEL_SHORT_NAME[decel.type] }, ...DECEL_TYPE_OPTIONS] : DECEL_TYPE_OPTIONS} />
      <ShapeField shape={decel.shape} drawn={shape} options={shapes} picture={decelPicture(decel.type)} engine={engine} uniform={gradual}
        onChange={v => onChange({ ...decel, shape: v, variant: decel.variant ?? index })} />
      <Slider label="Inicio"      value={decel.time}     min={0}  max={card.traceDuration} step={0.1} unit="min" onChange={v => onChange({ ...decel, time: v })} />
      <Slider label="Profundidad" value={decel.depth}    min={5}  max={150} jump={5} unit="lpm" color={U.fhr} onChange={v => onChange({ ...decel, depth: v })} />
      <Slider label="Duración"    value={decel.duration} min={10} max={300} typedMax={600} jump={5} unit="s" onChange={v => onChange({ ...decel, duration: v })} />
      {gradual && (
        <p className="text-note mt-1 mb-2" style={{ color: U.textFaint }}>
          Caída y recuperación: <b style={{ color: U.text }}>{Math.round(decel.duration / 2)} s</b> cada una
          (la mitad de la duración total, para que la forma sea simétrica; se ajustan con «Duración»)
        </p>
      )}
      {decel.type === 'late' && engine === ENGINE && (() => {
        const inner = decel.innerVar ?? 100
        return (
          <Slider
            label="Variabilidad en la desaceleración" value={inner}
            min={0} max={100} step={10} unit="%" color={U.fhr}
            note={inner >= 70 ? 'conservada' : inner >= 30 ? 'reducida' : 'muy reducida'}
            onChange={v => onChange({ ...decel, innerVar: v })}
          />
        )
      })()}
      {decel.type.startsWith('variable') && (() => {
        const onset = decel.onset ?? (isComplicated(decel.type) ? 10 : 8)
        const recovery = decel.recovery ?? defaultRecovery(decel.type, engine)
        // En punta, las dos las da la forma; con dos valles o recuperación lenta, solo la recuperación.
        const ownFall = shape !== 'point', ownRise = ownFall && shape !== 'double' && shape !== 'slow'
        const seconds = (v: number) => <b style={{ color: U.text }}>{Math.round(v)} s</b>
        return (
          <div className="mt-2">
            {ownFall && (
              <Slider
                label="Caída (onset→nadir)" value={onset}
                min={2} max={29} step={1} unit="s"
                note={!ownRise && fall < onset - 0.5 ? `en el dibujo: ${Math.round(fall)} s` : 'abrupta: <30 s'}
                onChange={v => onChange({ ...decel, onset: v })}
              />
            )}
            {ownRise ? (
              <Slider
                label="Recuperación (nadir→basal)" value={recovery}
                min={3} max={45} step={1} unit="s"
                note={recovery > 30 ? 'sin límite: >30 s es válido' : undefined}
                onChange={v => onChange({ ...decel, recovery: v })}
              />
            ) : (
              <p className="text-note mt-1 mb-2" style={{ color: U.textFaint }}>
                {!ownFall && <>Caída: {seconds(fall)} · </>}Recuperación: {seconds(rise)}
                {' '}({ownFall ? 'la da la forma y cambia con «Duración»; para regularla' : 'las da la forma y cambian con «Duración»; para regularlas'}, elige «En U»)
              </p>
            )}
            {decel.type === 'variableShoulders' && (
              <>
                <Slider
                  label="Hombro previo (amplitud)" value={decel.preShoulder ?? 16}
                  min={15} max={30} step={1} unit="lpm" color={U.fhr}
                  onChange={v => onChange({ ...decel, preShoulder: v })}
                />
                <Slider
                  label="Hombro posterior (amplitud)" value={decel.postShoulder ?? 0}
                  min={0} max={30} step={1} unit="lpm" color={U.fhr}
                  note={(decel.postShoulder ?? 0) === 0 ? 'ausente' : undefined}
                  onChange={v => onChange({ ...decel, postShoulder: v })}
                />
              </>
            )}
          </div>
        )
      })()}
    </EventCard>
  )
}

// ── AccelCard ─────────────────────────────────────────────
function AccelCard({ accel, index, engine, seed, onChange, ...card }: CardProps & {
  accel: Accel; index: number; engine: number; seed: number; onChange: (a: Accel) => void
}) {
  const U = useUI()
  const shape = drawnAccelShape(accel, seed)
  return (
    <EventCard {...card} kind="accel" index={index} title="Aceleración"
      details={[`min ${comma(accel.time)}`, `${comma(accel.amplitude)} lpm`, `${comma(accel.duration)} s`]}
      outline={<Outline kind="accel" el={accel} engine={engine} seed={seed} name={shortShapeName(ACCEL_SHAPES, shape)} />}>
      <ShapeField shape={accel.shape} drawn={shape} options={ACCEL_SHAPES} picture={accelPicture} engine={engine}
        onChange={v => onChange({ ...accel, shape: v, variant: accel.variant ?? index })} />
      <Slider label="Inicio"   value={accel.time}      min={0}  max={card.traceDuration} step={0.1} unit="min" onChange={v => onChange({ ...accel, time: v })} />
      <Slider label="Amplitud" value={accel.amplitude} min={5}  max={45}  typedMax={80}  jump={5} unit="lpm" color={U.fhr} onChange={v => onChange({ ...accel, amplitude: v })} />
      <Slider label="Duración" value={accel.duration}  min={10} max={120} typedMax={600} jump={5} unit="s" onChange={v => onChange({ ...accel, duration: v })} />
    </EventCard>
  )
}

// ── ContractionCard ───────────────────────────────────────
function ContractionCard({ c, index, engine, seed, onChange, ...card }: CardProps & {
  c: Contraction; index: number; engine: number; seed: number; onChange: (c: Contraction) => void
}) {
  const U = useUI()
  const shape = c.shape ?? 'bell'
  return (
    <EventCard {...card} kind="contr" index={index} title="Contracción"
      details={[`min ${comma(c.time)}`, `${comma(c.amplitude)} mmHg`, `${comma(c.duration)} min`]}
      outline={<Outline kind="contr" el={c} engine={engine} seed={seed} name={CONTR_SHAPES.find(o => o.value === shape)!.label.split(' (')[0]} />}>
      <PictureField label="Forma" value={shape} options={CONTR_SHAPES} picture={contrPicture} onChange={v => onChange({ ...c, shape: v })} />
      <Slider label="Acmé"       value={c.time}      min={0}   max={card.traceDuration} step={0.1} unit="min" onChange={v => onChange({ ...c, time: v })} />
      <Slider label="Duración"   value={c.duration}  min={0.2} max={2.5} typedMax={10} step={0.05} jump={0.1} unit="min" onChange={v => onChange({ ...c, duration: v })} />
      <Slider label="Intensidad" value={c.amplitude} min={10}  max={100} jump={5} unit="mmHg" color={U.toco} onChange={v => onChange({ ...c, amplitude: v })} />
    </EventCard>
  )
}

// ── Y-axis overlay ────────────────────────────────────────
function YAxis({ paper }: { paper: boolean }) {
  const bg   = paper ? '#fffdfa' : '#050816'
  const fhrC = paper ? 'rgba(150,60,55,0.85)' : 'rgba(148,163,184,0.75)'
  const uaC  = paper ? 'rgba(120,80,30,0.9)'  : 'rgba(251,191,36,0.6)'
  return (
    <div style={{
      position: 'sticky', left: 0, flexShrink: 0, width: AXIS_W, height: CANVAS_H,
      pointerEvents: 'none', zIndex: 10,
      background: `linear-gradient(to right, ${bg} 65%, transparent)`
    }}>
      {[240, 210, 180, 150, 120, 90, 60, 30].map(fhr => (
        <div key={fhr} style={{
          position: 'absolute', top: fhrToPx(fhr) - 7, left: 0, width: AXIS_W - 4,
          textAlign: 'right', fontSize: 9, color: fhrC
        }}>{fhr}</div>
      ))}
      {/* Graduación TOCO en mmHg (escala principal, papel chileno); unidad abajo */}
      {[100, 75, 50, 25].map(mmhg => (
        <div key={'t' + mmhg} style={{
          position: 'absolute', top: tocoToPx(mmhg) - 6, left: 0, width: AXIS_W - 4,
          textAlign: 'right', fontSize: 8, color: uaC
        }}>{mmhg}</div>
      ))}
      <div style={{
        position: 'absolute', top: TOCO_BOTTOM - 10, left: 0, width: AXIS_W - 4,
        textAlign: 'right', fontSize: 7, color: uaC, fontWeight: 'bold'
      }}>mmHg</div>
      {/* Sombra del panel sobre el papel que sale de él */}
      <div style={{ position: 'absolute', inset: '0 auto 0 0', width: 26, background: 'linear-gradient(90deg, rgba(18,30,54,0.32), transparent)' }} />
    </div>
  )
}

// ── Guía de eventos ───────────────────────────────────────
// Bajo el papel y a su misma escala de tiempo: cada evento con su forma, su nombre y la medida que lo define.
// Existe solo en el editor: los estudiantes nunca la ven.
const GUIDE_NAMES: Record<Decel['type'], string[]> = { // del más largo al más corto, según el espacio que haya
  variable: ['Barorreceptora simple', 'Barorreceptora', 'Barorr.'],
  variableComplicated: ['Barorreceptora complicada', 'Barorr. complicada', 'Barorr.'],
  variableComplicatedDuration: ['Barorreceptora complicada', 'Barorr. complicada', 'Barorr.'],
  variableComplicatedDepth: ['Barorreceptora complicada', 'Barorr. complicada', 'Barorr.'],
  variableComplicatedAmplitude: ['Barorreceptora complicada', 'Barorr. complicada', 'Barorr.'],
  variableShoulders: ['Barorreceptora con hombros', 'Barorr. con hombros', 'Barorr.'],
  late: ['Quimiorreceptora', 'Quimiorr.'], early: ['Precoz'], prolonged: ['Prolongada', 'Prolong.'],
}
const GUIDE = { line: '#4d6f92', mark: '#a9c1d6', text: '#c3d5e4', fhr: '#5cc6da', fhrOn: '#35b7ce', toco: '#f0ad4e', tocoOn: '#e9a13b' }
const timeText = (seconds: number) => {
  const s = Math.round(seconds), rest = s % 60
  return s < 120 ? `${s} s` : `${Math.floor(s / 60)} min${rest ? ` ${rest} s` : ''}`
}

// Lo que se mide en cada desaceleración, en segundos del trazado. Quimiorreceptora y precoz: del acmé al nadir.
// Barorreceptora: la caída hasta el nadir. Prolongada: cuánto dura. El nadir es el mismo que usa el motor.
interface Measure { from: number; to: number; text: string; acme?: Contraction }
function decelMeasure(d: Decel, contractions: Contraction[], engine: number, seed: number): Measure | null {
  const start = d.time * 60
  if (d.type === 'prolonged') return { from: start, to: start + d.duration, text: `Dura ${timeText(d.duration)}` }
  if (d.type !== 'late' && d.type !== 'early') {
    // El motor anterior usa siempre la caída elegida, sin acortarla.
    const fall = engine === ENGINE ? decelTimes(d, drawnDecelShape(d, seed), seed).fall : Math.min(d.onset ?? (isComplicated(d.type) ? 10 : 8), 29)
    return { from: start, to: start + fall, text: `Cae en ${timeText(fall)}` }
  }
  // Su contracción es la más cercana a donde debería estar el acmé, a no más de 1 min (igual que en la simulación).
  const nadir = start + d.duration / 2, expected = nadir / 60 - (d.type === 'late' ? LATE_LAG_MIN : 0)
  const time = nearest(contractions, expected)
  if (Math.abs(time - expected) > 1) return null
  const lag = Math.round(nadir - time * 60)
  return { from: time * 60, to: nadir, acme: contractions.find(c => c.time === time), text: Math.abs(lag) <= 2 ? 'Coincide' : lag > 0 ? timeText(lag) : `${timeText(-lag)} antes` }
}

interface GuideProps {
  decels: Decel[]; accels: Accel[]; contractions: Contraction[]; engine: number; seed: number; duration: number
  width: number; room: number // `room`: alto libre bajo el papel
  selected: { kind: ElementKind; index: number } | null
  onSelect: (kind: ElementKind, index: number) => void; onAdd: (kind: ElementKind) => void
}
const letters = (s: string) => s.length * 6.6 // ancho de un texto de 13 px, con algo de holgura
const fitting = (options: string[], space: number) => options.find(s => letters(s) <= space) ?? ''

// De arriba abajo: nombres, formas, medidas y contracciones, cada cosa en su fila para que nada se tape.
const EventGuide = memo(function EventGuide({ decels, accels, contractions, engine, seed, duration, width, room, selected, onSelect, onAdd }: GuideProps) {
  const end = duration * 60, at = (seconds: number) => AXIS_W + seconds * PX_PER_MIN / 60 // la misma escala del papel
  const events = useMemo(() => {
    const shown = <T extends Decel | Accel | Contraction>(kind: ElementKind, list: T[]) => list
      .map((el, index) => ({ kind, el, index, ...effectOf(kind, el, engine, seed) }))
      .map(e => ({ ...e, up: Math.max(0, ...e.values), down: -Math.min(0, ...e.values) }))
      .filter(e => e.from < end).sort((a, b) => a.from - b.from)
    const D = shown('decel', decels), A = shown('accel', accels), C = shown('contr', contractions)

    // Cada medida va en la primera fila donde no choque con la anterior; la que no cabe en ninguna se ve al elegirla.
    const free = [0, 0]
    const measures = new Map(D.map(e => {
      const m = decelMeasure(e.el, contractions, engine, seed), text = m?.text ?? 'Sin contracción cerca', w = letters(text)
      const [x1, x2] = m ? [at(m.from), at(m.to)] : [at(e.from), at(e.from)], after = m ? Math.max(x1, x2) + 8 : x1
      const textX = after + w <= width ? after : m ? Math.min(x1, x2) - w - 4 : width - w // al final del papel, a la izquierda de la flecha
      const row = m && m.to > end ? -1 : free.findIndex(x => Math.min(x1, x2, textX) > x)
      if (row >= 0) free[row] = Math.max(x1, x2, textX + w) + 8
      return [e.index, { ...m, text, x1, x2, textX, row, known: !!m }]
    }))

    // Nombres: el más largo que quepa antes del evento siguiente. Entre una aceleración y una desaceleración, manda la segunda.
    const top = [...D, ...A].sort((a, b) => a.from - b.from || (a.kind === 'accel' ? -1 : 1))
    let taken = 0
    const names = new Map(top.map((e, i) => {
      const x = e.kind === 'decel' ? Math.max(at(e.from), taken) : at(e.from)
      const until = (next?: { from: number }) => (next ? at(next.from) : width + 8) - x - 10, space = until(top[i + 1])
      const size = `+${comma((e.el as Accel).amplitude ?? 0)}`, number = String(e.index + 1)
      const options = e.kind === 'decel' ? GUIDE_NAMES[(e.el as Decel).type].map(n => `${number} ${n}`) : []
      const text = e.kind === 'accel' ? (x < taken ? '' : fitting([`${size} lpm`, size], space))
        : fitting(options, space) || fitting(options.slice(-1), until(top.slice(i + 1).find(o => o.kind === 'decel'))) || number
      if (text) taken = x + letters(text) + 6
      return [e, { x, text, reach: Math.max(e.values.length, Math.min(letters(text), space + 8)) }] // `reach`: hasta dónde llega su zona de clic
    }))
    return { D, A, C, measures, names, rows: free[1] ? 2 : 1 }
  }, [decels, accels, contractions, engine, seed, end, width])
  const { D, A, C, measures, names, rows } = events, top = [...D, ...A]

  // Alturas: las del papel; se achican todas por igual si no caben. En pantallas bajas no van los títulos.
  const titled = room >= 252, max = (list: number[]) => Math.max(0, ...list)
  const kFhr = fhrToPx(0) - fhrToPx(1), kToco = tocoToPx(0) - tocoToPx(1)
  const natural = [max(top.map(e => e.up)) * kFhr, max(D.map(e => e.down)) * kFhr, max(C.map(e => e.up)) * kToco]
  const fixed = (titled ? 162 : 94) + (rows - 1) * 17, total = natural[0] + natural[1] + natural[2]
  const f = Math.min(1, Math.max(32, room - fixed) / (total || 1)), k = kFhr * f, kt = kToco * f
  const spare = Math.max(0, room - fixed - total * f), air = Math.min(16, spare * 0.15), apart = Math.min(44, spare * 0.35)
  const nameY = (titled ? 58 : 23) + air, base = nameY + 10 + natural[0] * f, measureY = base + natural[1] * f + 20
  const titleY = measureY + (rows - 1) * 17 + (titled ? 16 : 10) + apart
  const baseT = titleY + (titled ? 30 : 4) + natural[2] * f, height = baseT + (titled ? 28 : 26)

  const rowY = (row: number) => measureY + Math.max(0, row) * 17
  const isOn = (kind: ElementKind, index: number) => selected?.kind === kind && selected.index === index
  const press = (kind: ElementKind, index: number, label: string) => ({
    className: 'guide-event', role: 'button', tabIndex: 0, 'aria-label': label, 'aria-pressed': isOn(kind, index), onClick: () => onSelect(kind, index),
    onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onSelect(kind, index) } },
  })
  const shape = (e: { kind: ElementKind; index: number; from: number; values: number[] }, y: number, scale: number) => {
    const values = e.values.slice(0, Math.max(2, Math.ceil(end - e.from) + 1)) // hasta donde termina el trazado
    const on = isOn(e.kind, e.index), toco = e.kind === 'contr', color = toco ? GUIDE.toco : GUIDE.fhr
    return <path className="guide-shape" fill={on ? (toco ? GUIDE.tocoOn : GUIDE.fhrOn) : color} fillOpacity={on ? 1 : 0.23} stroke={on ? (toco ? '#ffd9a0' : '#9be6f3') : color}
      strokeWidth={1.4} strokeLinejoin="round" d={`M${at(e.from)} ${y}${values.map((v, i) => `L${at(e.from + i).toFixed(1)} ${(y - v * scale).toFixed(1)}`).join('')}L${at(e.from + values.length - 1)} ${y}Z`} />
  }
  const label = (on: boolean) => on ? { fill: '#fff', fontWeight: 640 } : {}
  const axis = (y: number, dir: 1 | -1) => (
    <path d={`M${AXIS_W} ${y}H${at(end)}${Array.from({ length: Math.floor(duration) + 1 }, (_, m) => `M${at(m * 60)} ${y}v${dir * (m % 3 ? 3 : 7)}`).join('')}`} stroke={GUIDE.line} fill="none" />
  )
  const heading = (y: number, title: string, kind: ElementKind, empty: boolean, none: string, action: string, note?: string) => (titled || empty) && (
    <div className="sticky w-max max-w-full h-0" style={{ left: AXIS_W, top: 0 }}>
      <div className="absolute flex items-baseline gap-x-4 text-note whitespace-nowrap" style={{ top: y - 18, textShadow: '0 0 3px #15305a, 0 0 3px #15305a, 0 0 6px #15305a' }}>
        {titled && <h2 className="title text-ui" style={{ color: ON_STAGE.text }}>{title}</h2>}
        {empty ? <p>{titled ? 'Aún no hay' : none}. <button type="button" onClick={() => onAdd(kind)} className="underline underline-offset-4 hover:text-white" style={{ textDecorationColor: GUIDE.mark }}>{action}</button></p>
          : note && <p>{note}</p>}
      </div>
    </div>
  )

  return (
    <section aria-label="Guía de eventos" className="relative" style={{ width, height, color: ON_STAGE.muted }}>
      <svg width={width} height={height} className="absolute inset-0" fontSize={13} fill={GUIDE.text}>
        {axis(base, -1)}{axis(baseT, 1)}
        {C.map((e, i) => {
          const near = Math.min(...[C[i - 1], C[i + 1]].map(o => o ? Math.abs(o.el.time - e.el.time) * PX_PER_MIN : Infinity))
          return (
            <g key={`c${e.index}`} {...press('contr', e.index, `Contracción ${e.index + 1}, acmé en el minuto ${comma(e.el.time)}`)}>
              <rect x={at(e.from)} y={baseT - e.up * kt - 6} width={e.values.length} height={e.up * kt + 30} fill="transparent" />
              {shape(e, baseT, kt)}
              {e.el.time <= duration && <text x={at(e.el.time * 60)} y={baseT + 21} textAnchor="middle" {...label(isOn('contr', e.index))}>{comma(e.el.amplitude)}{near > 62 && ' mmHg'}</text>}
            </g>
          )
        })}
        {D.map(e => { // las líneas van antes que los textos, para no cruzarlos
          const on = isOn('decel', e.index), m = measures.get(e.index)!, y = rowY(m.row)
          if (!m.known || (m.row < 0 && !on)) return null
          const low = base + e.down * k, peak = m.acme && baseT - (C.find(c => c.el === m.acme)?.up ?? 0) * kt - 4
          const wide = Math.abs(m.x2 - m.x1) >= 16, dir = m.x2 < m.x1 ? -1 : 1
          return (
            <g key={`m${e.index}`} pointerEvents="none" stroke={on ? '#fff' : GUIDE.mark} fill="none" strokeWidth={on ? 1.5 : 1} strokeOpacity={on ? 1 : 0.75}>
              {m.text === 'Coincide' ? <path d={`M${m.x1} ${peak}V${low + 5}`} strokeDasharray="3 3" /> : <>
                {peak && <path d={`M${m.x1} ${peak}V${y - 6}M${m.x2} ${low + 5}V${y + 6}`} strokeDasharray="3 3" />}
                <path d={`M${m.x1} ${y}H${m.x2}${wide ? `M${m.x1 + 5 * dir} ${y - 4}l${-5 * dir} 4l${5 * dir} 4M${m.x2 - 5 * dir} ${y - 4}l${5 * dir} 4l${-5 * dir} 4` : `M${m.x1} ${y - 4}v8M${m.x2} ${y - 4}v8`}`} />
              </>}
            </g>
          )
        })}
        {D.map(e => {
          const on = isOn('decel', e.index), m = measures.get(e.index)!, { x, text: name, reach } = names.get(e)!, number = String(e.index + 1), y = rowY(m.row)
          return (
            <g key={`d${e.index}`} {...press('decel', e.index, `Desaceleración ${number}, ${DECEL_SHORT_NAME[e.el.type].toLowerCase()}, minuto ${comma(e.el.time)}. ${m.text}`)}>
              <rect x={at(e.from) - 2} y={nameY - 14} width={reach + 4} height={y + 22 - nameY} fill="transparent" />
              {shape(e, base, k)}
              <text x={x} y={nameY} {...label(on)}>
                <tspan fill={on ? '#fff' : GUIDE.mark}>{number}</tspan>{name.slice(number.length)}
              </text>
              {(m.row >= 0 || on) && <text className="guide-measure" x={m.textX} y={y + 4.5} {...label(on)}>{m.text}</text>}
            </g>
          )
        })}
        {A.map(e => { // al final: las que caen sobre una desaceleración también se pueden elegir
          const { x, text, reach } = names.get(e)!, y = text ? nameY - 14 : base - e.up * k - 6
          return (
            <g key={`a${e.index}`} {...press('accel', e.index, `Aceleración ${e.index + 1}, minuto ${comma(e.el.time)}`)}>
              <rect x={x - 2} y={y} width={reach + 4} height={base - y} fill="transparent" />
              {shape(e, base, k)}
              <text x={x} y={nameY} {...label(isOn('accel', e.index))}>{text}</text>
            </g>
          )
        })}
      </svg>
      {heading(titled ? 33 : nameY, 'Desaceleraciones y aceleraciones', 'decel', !top.length, 'Aún no hay desaceleraciones ni aceleraciones', 'Agregar una desaceleración',
        D.some(e => measures.get(e.index)!.acme) ? 'La línea punteada sube desde el acmé; la flecha llega al nadir' : undefined)}
      {heading(titled ? titleY + 12 : baseT - 6, 'Contracciones', 'contr', !C.length, 'Aún no hay contracciones', 'Agregar una contracción')}
    </section>
  )
}, (a, b) => (['decels', 'accels', 'contractions', 'engine', 'seed', 'duration', 'width', 'room'] as const).every(key => a[key] === b[key])
  && a.selected?.kind === b.selected?.kind && a.selected?.index === b.selected?.index) // mover el mouse sobre el papel no la redibuja

// Puntos de pantalla por píxel; cambia al mover la ventana a otra pantalla o al usar el zoom.
function usePixelRatio() {
  const [ratio, setRatio] = useState(window.devicePixelRatio || 1)
  useEffect(() => {
    const media = window.matchMedia(`(resolution: ${ratio}dppx)`), update = () => setRatio(window.devicePixelRatio || 1)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [ratio])
  return ratio
}

// Papel en blanco a continuación del trazado, para que la cinta llegue siempre al borde de la ventana.
function BlankPaper({ from, width, paper, ratio }: { from: number; width: number; paper: boolean; ratio: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!, x0 = from * PX_PER_MIN, th = theme(paper), k = Math.max(1, ratio)
    canvas.width = Math.round(width * k); canvas.height = Math.round(CANVAS_H * k)
    ctx.scale(canvas.width / width, canvas.height / CANVAS_H)
    ctx.fillStyle = th.bg; ctx.fillRect(0, 0, width, CANVAS_H)
    ctx.translate(-x0, 0)
    drawPaper(ctx, th, x0, x0 + width, from, from + width / PX_PER_MIN + 1, 1)
  }, [from, width, paper, ratio])
  return <canvas ref={ref} aria-hidden="true" style={{ display: 'block', width, height: CANVAS_H, cursor: 'default' }} />
}

// ── Portada: la cinta de papel ────────────────────────────
// Caso de ejemplo impreso en la cinta. Lo dibuja el mismo motor de la app, y da la vuelta sin que se note la unión.
const RIBBON_MIN = 17
const RIBBON_CASE: CTGConfig = {
  engine: 2, seed: 11, duration: 18, paper: true, cycling: null, activeSegTime: 0, activeTocoSegTime: 0,
  segments: [{ id: 0, time: 0, baseline: 142, varAmp: 15, stv: 0.35, artifact: 0 }],
  tocoSegments: [{ id: 0, time: 0, tone: 10, noise: 14, artifact: 0 }],
  accels: [
    { time: 0.9, amplitude: 24, duration: 35, shape: 'natural', variant: 0 },
    { time: 5.6, amplitude: 22, duration: 32, shape: 'natural', variant: 1 },
    { time: 11.4, amplitude: 26, duration: 40, shape: 'natural', variant: 2 },
  ],
  decels: [
    { type: 'variableShoulders', time: 3.2, depth: 52, duration: 50, preShoulder: 16, postShoulder: 14 },
    { type: 'late', time: 8.3, depth: 36, duration: 90, variant: 1, shape: 'natural' },
    { type: 'variable', time: 13.6, depth: 55, duration: 48, shape: 'over' },
  ],
  contractions: [
    { time: 3.6, duration: 0.62, amplitude: 72, shape: 'natural' },
    { time: 8.4, duration: 0.7, amplitude: 80, shape: 'natural' },
    { time: 13.9, duration: 0.6, amplitude: 66, shape: 'natural' },
  ],
}

// El papel impreso, estirado: es la imagen que recubre la cinta.
function ribbonPaper() {
  const W = 4096, H = 512, perMin = W / RIBBON_MIN, seconds = RIBBON_MIN * 60, blend = 40
  const fhrAt = fhrSampler(RIBBON_CASE), tocoAt = tocoSampler(RIBBON_CASE)
  const looped = (at: (x: number) => number) => Array.from({ length: seconds }, (_, x) =>
    x < blend ? at(seconds + x) * (1 - x / blend) + at(x) * (x / blend) : at(x))
  const fhr = looped(x => fhrAt(x / 60, x) ?? 142), toco = looped(x => tocoAt(x / 60, x).v)
  const yFhr = (v: number) => 18 + (200 - v) / 130 * 300, yToco = (v: number) => 490 - v / 100 * 140

  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const g = canvas.getContext('2d')!
  const line = (alpha: number, x: number, y: number, w: number, h: number) => { g.fillStyle = `rgba(40,86,120,${alpha})`; g.fillRect(x, y, w, h) }
  g.fillStyle = '#f4f8fb'; g.fillRect(0, 0, W, H)
  for (let i = 0; i <= RIBBON_MIN * 2; i++) line(i % 2 ? 0.10 : 0.26, i * perMin / 2 - 1, 0, i % 2 ? 1.5 : 2, H)
  for (let v = 80; v <= 200; v += 10) line(v % 30 ? 0.09 : 0.22, 0, yFhr(v), W, 1.6)
  for (let v = 0; v <= 100; v += 25) line(0.13, 0, yToco(v), W, 1.5)
  g.fillStyle = '#17335b'; g.fillRect(0, 334, W, 3)
  const trace = (values: number[], y: (v: number) => number) => {
    g.beginPath()
    for (let i = -20; i <= seconds + 20; i++) g.lineTo(i / 60 * perMin, y(values[(i + seconds) % seconds]))
  }
  g.lineJoin = 'round'
  trace(toco, yToco); g.lineTo(W + 100, yToco(0)); g.lineTo(-100, yToco(0)); g.closePath()
  g.fillStyle = 'rgba(245,170,62,0.72)'; g.fill()
  trace(toco, yToco); g.strokeStyle = '#d98c24'; g.lineWidth = 6; g.stroke()
  trace(fhr, yFhr); g.strokeStyle = '#0f9fba'; g.lineWidth = 7; g.stroke()
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, 5); g.fillRect(0, H - 5, W, 5)
  return canvas
}

// Recorrido de la cinta en el espacio: por dónde pasa su centro y hacia dónde queda su borde superior.
const RIBBON_PATH = [[-13, -5.2, 5.2], [-7, -3.9, 4.2], [-1.4, -2.5, 3.2], [4, -0.6, 1.9], [7.4, 1.3, -1.2], [5.6, 2.9, -5], [-0.6, 4, -8], [-9, 5, -11], [-20, 6, -14]]
const RIBBON_UP = [[-0.2, 1, -0.15], [-0.22, 1, -0.1], [-0.25, 1, 0], [-0.25, 1, 0.05], [-0.05, 1, 0.1], [0.12, 1, 0.15], [0.1, 1, 0.1], [0.1, 1, 0], [0.1, 1, 0]]
const RIBBON_WIDTH = 2.5, RIBBON_EYE = 15 // ancho del papel y distancia desde donde se mira

ribbonMesh.once = undefined as ReturnType<typeof ribbonMesh> | undefined
function ribbonMesh(): { vertices: Float32Array; faces: Uint16Array } {
  const N = 420, M = 8
  const curve = (points: number[][], t: number) => { // Catmull-Rom
    const last = points.length - 1, i = Math.min(last - 1, Math.floor(t * last)), u = t * last - i
    const a = points[Math.max(0, i - 1)], b = points[i], c = points[i + 1], d = points[Math.min(last, i + 2)]
    return b.map((_, k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u * u * u))
  }
  const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i])
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const unit = (a: number[]) => { const l = Math.hypot(...a); return a.map(v => v / l) }
  const center = Array.from({ length: N + 1 }, (_, i) => curve(RIBBON_PATH, i / N))
  const length = [0]
  for (let i = 1; i <= N; i++) length.push(length[i - 1] + Math.hypot(...sub(center[i], center[i - 1])))
  const vertices: number[] = [], faces: number[] = []
  for (let i = 0; i <= N; i++) {
    const along = unit(sub(center[Math.min(N, i + 1)], center[Math.max(0, i - 1)]))
    const lean = curve(RIBBON_UP, i / N), up = unit(sub(lean, along.map(v => v * dot(lean, along))))
    const face = unit([along[1] * up[2] - along[2] * up[1], along[2] * up[0] - along[0] * up[2], along[0] * up[1] - along[1] * up[0]])
    for (let j = 0; j <= M; j++) {
      const v = j / M - 0.5, bulge = 0.1 * RIBBON_WIDTH * (v * v - 0.08) // el papel se curva apenas a lo ancho
      vertices.push(...center[i].map((q, k) => q + up[k] * RIBBON_WIDTH * v + face[k] * bulge), ...unit(face.map((q, k) => q - up[k] * 0.35 * v)),
        length[i], j / M, length[i] / length[length.length - 1])
    }
  }
  for (let i = N - 1; i >= 0; i--) for (let j = 0; j < M; j++) { // de atrás hacia adelante, para que lo cercano tape a lo lejano
    const a = i * (M + 1) + j, b = a + M + 1
    faces.push(a, b, a + 1, b, b + 1, a + 1)
  }
  return { vertices: new Float32Array(vertices), faces: new Uint16Array(faces) }
}

// Cómo se mira la cinta: en pantallas verticales, más de cerca y corrida a la derecha. `drop` es cuánto baja (1 = media pantalla).
const ribbonView = (w: number, h: number) => w < h
  ? { zoom: 1 / Math.tan(17 * Math.PI / 180), right: 0.35, drop: 0.1 }
  : { zoom: 1 / Math.tan(15 * Math.PI / 180), right: 0, drop: 0.03 }

// Cuánto debe bajar la cinta para que su borde superior no toque ningún texto de la columna.
function ribbonDrop(column: Element, w: number, h: number) {
  const { zoom, right, drop } = ribbonView(w, h), gap = Math.max(18, h * 0.03)
  const edge: { x: number; y: number }[] = [] // borde superior del tramo cercano, de izquierda a derecha
  const { vertices } = ribbonMesh.once ??= ribbonMesh()
  for (let i = 8 * 9; i < vertices.length; i += 9 * 9) {
    const away = RIBBON_EYE - vertices[i + 2], x = (zoom * h / w * vertices[i] / away + right + 1) / 2 * w
    if (edge.length && x < edge[edge.length - 1].x) break // aquí la cinta da la vuelta
    edge.push({ x, y: zoom * vertices[i + 1] / away })
  }
  const boxes = [...column.querySelectorAll('input, .cover-go')].map(el => el.getBoundingClientRect())
  const texts = document.createTreeWalker(column, NodeFilter.SHOW_TEXT), range = document.createRange()
  while (texts.nextNode()) { range.selectNodeContents(texts.currentNode); boxes.push(...range.getClientRects()) }
  return boxes.reduce((most, box) => {
    const over = edge.find(q => q.x >= box.right)
    return over ? Math.max(most, 2 * (box.bottom + gap) / h - 1 + over.y) : most
  }, drop)
}

const RIBBON_VERTEX = `attribute vec3 p, n, q; uniform mat4 m; varying vec3 P, N, Q;
void main() { P = p; N = n; Q = q; gl_Position = m * vec4(p, 1.); }`
const RIBBON_FRAGMENT = `#extension GL_OES_standard_derivatives : enable
precision highp float;
varying vec3 P, N, Q; // punto, orientación y (largo, ancho, avance de 0 a 1)
uniform sampler2D paper; uniform float offset, perUnit, shown, back; uniform vec3 eye;
void main() {
  vec3 view = normalize(eye - P), n = normalize(N);
  bool front = dot(n, view) > 0.;
  if (!front) n = -n;
  vec3 print = texture2D(paper, vec2(Q.x * perUnit + offset, 1. - Q.y)).rgb;
  vec3 color = front ? print : mix(vec3(.888, .904, .916), print, .10); // el reverso deja ver apenas lo impreso
  vec3 sun = normalize(vec3(-.45, .55, 1.));
  vec3 light = vec3(.20, .29, .42) * (.725 + .275 * dot(n, sun)) + vec3(1.04, .99, .92) * pow(max(dot(n, sun), 0.), 1.2) * .93;
  if (!front) light *= vec3(.27, .46, .60);
  color = color * light + pow(max(dot(reflect(-sun, n), view), 0.), 26.) * .10;
  float haze = smoothstep(-3.5, -11., P.z), soft = fwidth(Q.y) * 1.2;
  color = mix(color, vec3(.07, .15, .28), haze * .5);
  float alpha = smoothstep(0., soft, Q.y) * smoothstep(0., soft, 1. - Q.y) * (1. - haze);
  alpha *= smoothstep(0., fwidth(Q.z) * 1.5, Q.z - 1. + shown); // el papel sale desde el fondo
  if (!front) alpha *= back;
  float grain = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255. * step(.004, alpha); // evita franjas en el degradado
  gl_FragColor = vec4(pow(min(color, vec3(1.)), vec3(.92)) * alpha + grain, alpha + grain);
}`

const RIBBON_ENTER = 1500 // ms que tarda el papel en salir
interface RibbonScene { canvas: HTMLCanvasElement; draw: (elapsed: number, drop: number) => void; born: number; dispose: () => void }

// null si el equipo no puede dibujar en 3D: en ese caso se muestra la imagen fija.
function makeRibbon(): RibbonScene | null {
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl', { antialias: true, alpha: true })
  if (!gl) return null
  gl.getExtension('OES_standard_derivatives')
  const program = gl.createProgram()!
  for (const [type, source] of [[gl.VERTEX_SHADER, RIBBON_VERTEX], [gl.FRAGMENT_SHADER, RIBBON_FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)

  const { vertices, faces } = ribbonMesh.once ??= ribbonMesh()
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW)
  for (const [i, name] of ['p', 'n', 'q'].entries()) {
    const at = gl.getAttribLocation(program, name)
    gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 36, i * 12)
  }
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ribbonPaper())
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic')
  if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
  const at = (name: string) => gl.getUniformLocation(program, name)
  const uMatrix = at('m'), uOffset = at('offset'), uShown = at('shown'), uBack = at('back')
  gl.uniform3f(at('eye'), 0, 0, RIBBON_EYE)
  gl.uniform1f(at('perUnit'), 1 / (1.5 * RIBBON_MIN))
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  const draw = (elapsed: number, drop: number) => {
    const w = canvas.clientWidth, h = canvas.clientHeight, scale = Math.min(2, devicePixelRatio), W = Math.round(w * scale), H = Math.round(h * scale)
    if (!W || !H) return
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H }
    gl.viewport(0, 0, W, H)
    const { zoom, right } = ribbonView(w, h), near = 0.1, far = 100, depth = (far + near) / (near - far)
    gl.uniformMatrix4fv(uMatrix, false, [zoom * h / w, 0, 0, 0, 0, zoom, 0, 0, -right, drop, depth, -1,
      right * RIBBON_EYE, -drop * RIBBON_EYE, 2 * near * far / (near - far) - depth * RIBBON_EYE, RIBBON_EYE])
    gl.uniform1f(uBack, w < h ? 0 : 1) // en vertical no se ve el reverso: quedaría detrás del título
    gl.uniform1f(uOffset, 0.1 + elapsed / 1000 * 0.0045)
    gl.uniform1f(uShown, 1 - 0.7 * (1 - Math.min(1, elapsed / RIBBON_ENTER)) ** 3)
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawElements(gl.TRIANGLES, faces.length, gl.UNSIGNED_SHORT, 0)
  }
  return { canvas, draw, born: performance.now(), dispose: () => gl.getExtension('WEBGL_lose_context')?.loseContext() }
}

// La cinta sigue su curso al pasar de la entrada a la bienvenida. Se libera al salir de la portada.
let ribbonScene: RibbonScene | null = null, ribbonRelease = 0

function Ribbon() {
  const host = useRef<HTMLDivElement>(null)
  const [still, setStill] = useState(false)
  useLayoutEffect(() => {
    window.clearTimeout(ribbonRelease)
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const box = host.current!, column = box.parentElement!.querySelector('.cover-column')!
    let frame = 0, last = 0, late = 0, elapsed = 0, drop = 0, goal = 0, moving = false
    let redraw = () => {}
    const measure = () => { goal = ribbonDrop(column, box.clientWidth, box.clientHeight) }
    const resize = new ResizeObserver(() => { measure(); if (!moving) { drop = goal; redraw() } })
    const start = () => {
      const scene = ribbonScene ??= makeRibbon()
      measure(); drop = goal
      if (!scene) {
        redraw = () => box.style.setProperty('--drop', `${(drop - ribbonView(box.clientWidth, box.clientHeight).drop) * box.clientHeight / 2}px`)
        setStill(true)
      } else {
        box.append(scene.canvas)
        scene.canvas.addEventListener('webglcontextlost', () => { if (ribbonScene === scene) { ribbonScene = null; stop(); scene.canvas.remove(); start() } }, { once: true })
        redraw = () => scene.draw(elapsed, drop)
        const step = (now: number) => {
          frame = requestAnimationFrame(step)
          if (now - last < 30) return // 30 cuadros por segundo bastan y gastan menos batería
          late = last && now - last > 70 ? late + 1 : Math.max(0, late - 1)
          last = now; elapsed = now - scene.born; drop += (goal - drop) * 0.14
          if (late > 10) settle() // equipo lento: la cinta queda quieta
          else redraw()
        }
        const settle = () => { cancelAnimationFrame(frame); moving = false; elapsed = Math.max(elapsed, RIBBON_ENTER); drop = goal; redraw() }
        if (calm) settle(); else { moving = true; elapsed = performance.now() - scene.born; redraw(); frame = requestAnimationFrame(step) }
      }
      resize.observe(box); resize.observe(column)
    }
    const stop = () => { cancelAnimationFrame(frame); moving = false; resize.disconnect() }
    // La primera vez espera a que se vea el texto, que es lo que la persona necesita.
    const wait = ribbonScene ? 0 : window.setTimeout(start, 30)
    if (ribbonScene) start()
    return () => {
      window.clearTimeout(wait); stop()
      ribbonScene?.canvas.remove()
      ribbonRelease = window.setTimeout(() => { const scene = ribbonScene; ribbonScene = null; scene?.dispose() }, 1000)
    }
  }, [])
  return (
    <div ref={host} aria-hidden="true" className="cover-ribbon">
      {still && <picture><source media="(orientation: portrait)" srcSet="/cinta-vertical.webp" /><img src="/cinta.webp" alt="" /></picture>}
    </div>
  )
}

// Una sola escena para entrar, retomar y empezar un caso: cambia la columna de texto, la cinta sigue.
function Cover({ leaving = false, children }: { leaving?: boolean; children: React.ReactNode }) {
  return (
    <div className="cover" style={{ background: STAGE, opacity: leaving ? 0 : 1, pointerEvents: leaving ? 'none' : undefined }}>
      <Ribbon />
      <main className="cover-column">
        <div className="cover-brand">
          <img src="/logo.svg" alt="" />
          <p><span className="brand">CTG Creator</span><small>Emmanuel Andrades, Universidad de Talca</small></p>
        </div>
        {children}
      </main>
      <p className="cover-credit">Emmanuel Andrades<br />Universidad de Talca</p>
    </div>
  )
}

function WelcomeContent({ onAssisted, onBlank, onImport }: {
  onAssisted: () => void; onBlank: () => void; onImport: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onBlank() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onBlank])
  return (
    <>
      <h1>¿Cómo quieres empezar?</h1>
      <div className="cover-options">
        {[
          { icon: SlidersHorizontal, title: 'Crear desde una descripción', desc: 'Eliges los hallazgos y la app arma el trazado.', onClick: onAssisted },
          { icon: SquarePen, title: 'Empezar en blanco', desc: 'Partes de un trazado normal y agregas cada elemento.', onClick: onBlank },
          { icon: FolderOpen, title: 'Importar un caso', desc: 'Abres un archivo JSON que exportaste antes.', onClick: onImport },
        ].map(o => (
          <button key={o.title} onClick={o.onClick}>
            <o.icon size="1.45em" />
            <span><b>{o.title}</b>{o.desc}</span>
          </button>
        ))}
      </div>
    </>
  )
}

// Ofrece retomar una simulación que quedó a medias.
function ResumeContent({ saved, onResume, onDiscard }: { saved: SavedLive; onResume: () => void; onDiscard: () => void }) {
  return (
    <>
      <h1>Quedó una simulación sin terminar</h1>
      <p className="cover-hint">
        {saved.scenario.name || 'Caso sin nombre'}, detenida en {clockText(saved.sim.clock)}.
        {saved.session && ` Al retomarla, los estudiantes siguen con el código ${spacedCode(saved.session.code)}.`}
      </p>
      <div className="cover-actions">
        <button autoFocus onClick={onResume} className="cover-go">Retomar</button>
        <button onClick={onDiscard} className="cover-link">Borrarla</button>
      </div>
    </>
  )
}

// ── Pantalla de simulación en vivo ────────────────────────
function Segmented({ label, value, options, onChange }: {
  label: string; value: number; options: { value: number; label: string }[]; onChange: (v: number) => void
}) {
  const U = useUI()
  return (
    <div className="flex items-center gap-2" role="group" aria-label={label}>
      <span className="text-note" style={{ color: U.textMuted }}>{label}</span>
      <div className="flex rounded-lg border overflow-hidden" style={{ borderColor: U.borderStrong }}>
        {options.map((o, i) => (
          <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={o.value === value}
            className="px-3 py-2 text-ui font-semibold whitespace-nowrap transition-colors"
            style={{
              background: o.value === value ? U.accent : U.cardBg, color: o.value === value ? U.onPrimary : U.textMuted,
              borderLeft: i ? `1px solid ${U.borderStrong}` : undefined,
            }}
          >{o.label}</button>
        ))}
      </div>
    </div>
  )
}

const clockText = (seconds: number) => {
  const s = Math.floor(seconds), two = (n: number) => String(n).padStart(2, '0')
  return s < 3600 ? `${two(Math.floor(s / 60))}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`
}

const LIVE_EVENTS: { type: LiveEvent; label: string; picture: Picture }[] = [
  { type: 'accel', label: 'Aceleración', picture: accelPicture('natural') },
  { type: 'variable', label: 'Barorreceptora', picture: typePicture('variable') },
  { type: 'early', label: 'Precoz', picture: typePicture('early') },
  { type: 'late', label: 'Quimiorreceptora', picture: typePicture('late') },
  { type: 'prolonged', label: 'Prolongada', picture: typePicture('prolonged') },
]

// Controles del instructor. onChange avisa que cambió el plan.
function InstructorPanel({ sim, onChange }: { sim: LiveSim; onChange: () => void }) {
  const U = useUI()
  const now = liveNow(sim), { plan, rhythm } = sim
  const goal = goalOf(plan.segments, now), resting = restingAt(plan, now)
  const varAmp = resting ? Math.min(goal.varAmp, plan.cycling!.restVar) : goal.varAmp
  const per10 = rhythm.every ? Math.round(10 / rhythm.every) : 0
  const run = (action: () => void) => { action(); onChange() }
  return (
    <aside className="shrink-0 border-l overflow-y-auto px-3.5 py-3" aria-label="Panel del instructor"
      style={{ width: 288, background: U.panelBg, borderColor: U.border }}>
      <SectionTitle>Lanzar ahora</SectionTitle>
      <div className="grid grid-cols-2 gap-1.5">
        {LIVE_EVENTS.map(e => (
          <button key={e.type} onClick={() => run(() => launchLive(sim, e.type))}
            className="rounded-lg border px-2 pt-1.5 pb-1 text-note font-semibold text-left transition-colors"
            style={{ borderColor: U.borderStrong, background: U.cardBg, color: U.text }}>
            <Thumb picture={e.picture} />
            {e.label}
          </button>
        ))}
      </div>
      <p className="text-note mt-1.5" style={{ color: U.textFaint }}>Precoz y quimiorreceptora se acoplan a la próxima contracción.</p>

      <SectionTitle>Frecuencia cardíaca fetal</SectionTitle>
      <Slider label="FCF Basal" value={Math.round(goal.baseline)} min={60} max={210} jump={5} unit="lpm" color={U.fhr}
        onChange={v => run(() => steerLive(sim, { baseline: v }))} />
      <Slider label="Variabilidad" value={varAmp} min={0} max={90} step={0.5} jump={1} unit="lpm" color={U.fhr}
        note={varLabel(varAmp)} onChange={v => run(() => steerLive(sim, { varAmp: v }))} />
      {plan.cycling && (
        <p className="text-note mb-1" style={{ color: U.textFaint }}>
          {resting ? 'Feto en reposo. ' : ''}Si cambias la variabilidad, se apaga el reposo y actividad del caso.
        </p>
      )}

      <SectionTitle>Contracciones</SectionTitle>
      <Slider label="Frecuencia en 10 min" value={per10} min={0} max={8} color={U.toco}
        note={per10 === 0 ? 'Sin contracciones' : per10 > 5 ? 'Taquisistolia' : undefined} onChange={v => run(() => setFrequency(sim, v))} />
      <Slider label="Intensidad" value={rhythm.amplitude} min={20} max={100} jump={5} unit="mmHg" color={U.toco}
        onChange={v => run(() => setIntensity(sim, v))} />
      <p className="text-note" style={{ color: U.textFaint }}>Cambian las que aún no empiezan. Las quimiorreceptoras y precoces pendientes las siguen.</p>
    </aside>
  )
}

// Lista de lo que viene, en orden de llegada, bajo el trazado. `caseEnd` = minuto en que termina el caso diseñado.
function ComingList({ sim, caseEnd, onChange }: { sim: LiveSim; caseEnd: number; onChange: () => void }) {
  const U = useUI()
  const { current, coming } = livePlan(sim), now = liveNow(sim)
  const end: PlanItem = { start: caseEnd, end: caseEnd, label: 'Fin del caso', detail: 'sigue con los últimos valores', signal: null, without: {} }
  const items = now < caseEnd ? [...coming, end].sort((a, b) => a.start - b.start) : coming
  const listRef = useRef<HTMLOListElement>(null)
  const first = items[0] && `${items[0].label} ${items[0].start}`
  useEffect(() => { if (listRef.current) listRef.current.scrollLeft = 0 }, [first]) // lo más próximo, siempre a la vista
  return (
    <section className="flex items-stretch gap-3 px-3 pb-3 shrink-0" aria-label="Lo que viene">
      <div className="shrink-0 flex flex-col justify-center" style={{ width: 150 }}>
        <p className="title text-lead" style={{ color: ON_STAGE.text }}>Lo que viene</p>
        <p className="text-note leading-tight" style={{ color: ON_STAGE.muted }}>
          {current.length ? `Ahora: ${current.map(i => i.label.toLowerCase()).join(', ')}` : 'Ahora: sin eventos'}
        </p>
      </div>
      <ol ref={listRef} className="flex-1 min-w-0 flex gap-2 overflow-x-auto pb-1">
        {items.length === 0 && <li className="self-center text-note" style={{ color: ON_STAGE.muted }}>Nada pendiente: el trazado sigue con los valores del panel.</li>}
        {items.map((i, k) => (
          <li key={`${i.label}-${i.start.toFixed(3)}-${k}`} className="shrink-0 flex items-start gap-1 rounded-lg border pl-2.5 pr-1 py-1.5"
            style={{ background: U.cardBg, borderColor: U.border, paddingRight: i === end ? 10 : undefined }}>
            <div className="whitespace-nowrap leading-tight">
              <p className="text-note tabular-nums" style={{ color: U.textMuted }}>min {clockText(i.start * 60)}</p>
              <p className="text-ui font-semibold" style={{ color: i.signal ? U[`${i.signal}Text`] : U.text }}>{i.label}</p>
              <p className="text-note" style={{ color: U.textMuted }}>{i.detail}</p>
            </div>
            {i !== end && (
              <IconButton icon={X} label="Quitar antes de que aparezca" name={`Quitar ${i.label.toLowerCase()} del minuto ${clockText(i.start * 60)}`}
                onClick={() => { changeLive(sim, i.without); onChange() }} />
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

// Lo que marca el monitor: se lee una vez por segundo.
function liveReadout(samples: LiveSample[]) {
  const s = samples[Math.floor((samples.length - 1) / LIVE_HZ) * LIVE_HZ]
  return {
    fhr: s.fhr === null ? '---' : String(Math.round(s.fhr)),
    toco: s.tocoLost ? '---' : String(Math.round(s.toco)),
    time: clockText((samples.length - 1) / LIVE_HZ),
  }
}

// Lienzo que ocupa todo el espacio disponible. Devuelve la función que lo vuelve a dibujar.
// Con `slide`, el papel se puede arrastrar para mirar lo anterior.
function useLiveCanvas(samples: () => LiveSample[] | null, cmPerMin: number, paper: boolean, { maxHeight = Infinity, slide = false } = {}) {
  const areaRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [back, setBack] = useState<number | null>(null) // segundo donde empieza lo que se mira; null = el presente
  const grab = useRef<{ x: number; from: number } | null>(null)
  useEffect(() => {
    const area = areaRef.current!
    const minCm = 6 // en un teléfono vertical, el papel se achica para que se vean al menos estos cm
    const watch = new ResizeObserver(() => setSize({
      width: area.clientWidth, height: Math.min(area.clientHeight, maxHeight, area.clientWidth * CANVAS_H / (AXIS_W + minCm * PX_PER_MIN)),
    }))
    watch.observe(area)
    return () => watch.disconnect()
  }, [])
  const draw = useRef(() => {})
  draw.current = () => {
    const line = samples()
    if (line && canvasRef.current && size.width > AXIS_W && size.height > 0) drawLive(canvasRef.current, line, cmPerMin, paper, size.width, size.height, back)
  }
  useEffect(() => draw.current(), [size, cmPerMin, paper, back])
  const present = () => liveStart(samples()!.length, cmPerMin, size.width, size.height)
  const handlers = slide && {
    onPointerDown: (e: React.PointerEvent) => {
      if (!samples()) return
      e.currentTarget.setPointerCapture(e.pointerId)
      grab.current = { x: e.clientX, from: back ?? present() }
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!grab.current || !samples()) return
      const from = Math.max(0, grab.current.from - (e.clientX - grab.current.x) / (cmPerMin * PX_PER_MIN / 60 * size.height / CANVAS_H))
      setBack(from >= present() ? null : from)
    },
    onPointerUp: () => { grab.current = null },
    onPointerCancel: () => { grab.current = null },
  }
  const view = (
    <div ref={areaRef} className={`w-full h-full flex overflow-hidden ${slide ? 'items-start' : 'items-center'}`}>
      <canvas ref={canvasRef} {...handlers} style={{ display: 'block', width: size.width, height: size.height, borderRadius: 2, touchAction: slide ? 'none' : undefined }} />
    </div>
  )
  return { view, draw, past: back !== null, toPresent: () => { grab.current = null; setBack(null) } }
}

interface Scenario { name: string; config: CTGConfig }

function LiveScreen({ initial, resume, onExit }: { initial: Scenario; resume: SavedLive | null; onExit: () => void }) {
  const U = useUI()
  const [scenario, setScenario] = useState(initial)
  const simRef = useRef<LiveSim>()
  const sim = simRef.current ??= resume?.sim ?? startLive(initial.config)
  const [running, setRunning] = useState(false)
  const [rate, setRate] = useState(1)           // avance del tiempo
  const [cmPerMin, setCmPerMin] = useState(resume?.cmPerMin ?? 1) // velocidad del papel
  const [, refresh] = useState(0)               // vuelve a escribir los números cuando cambia el segundo
  const [, replan] = useState(0)                // y el panel cuando el instructor cambia algo
  const fileRef = useRef<HTMLInputElement>(null)
  const { paper, duration } = scenario.config
  const { view, draw } = useLiveCanvas(() => simRef.current!.samples, cmPerMin, paper, { maxHeight: CANVAS_H * 2.4 })

  // Pantalla de estudiantes en este computador: recibe todo al conectarse o partir de nuevo, y después solo lo que va saliendo.
  const link = useRef<LiveLink>()
  const sendAll = useRef(() => {})
  sendAll.current = () => link.current?.send({ type: 'all', samples: simRef.current!.samples, cmPerMin, paper })
  useEffect(() => {
    link.current = openLink(ROOM, m => { if (m.type === 'hello') sendAll.current() })
    return () => link.current!.close()
  }, [])
  useEffect(() => { sendAll.current(); draw.current() }, [scenario])
  useEffect(() => link.current!.send({ type: 'speed', cmPerMin }), [cmPerMin])
  const openStudents = () => {
    const w = window.open(`${window.location.pathname}?${STUDENT_PARAM}=${ROOM}`, 'ctg-estudiantes', 'popup,width=1280,height=720')
    if (!w) window.alert('El navegador bloqueó la ventana. Permite las ventanas emergentes para este sitio y vuelve a intentarlo.')
  }

  // Estudiantes conectados por internet, con un código.
  const [session, setSession] = useState(resume?.session ?? null)
  const [sending, setSending] = useState<PublishStatus>('sending')
  const [showCode, setShowCode] = useState(false)
  const [creating, setCreating] = useState(false)
  const run = useRef(resume?.run ?? 0) // sube cada vez que se parte de nuevo
  const save = useRef(() => {})
  save.current = () => { if (sim.clock > 0 || session) saveLive(simRef.current!, { scenario, cmPerMin, run: run.current, session }) }
  const canSave = useRef(false)
  const outgoing = useRef(() => ({ run: 0, samples: [] as LiveSample[], cmPerMin, paper }))
  outgoing.current = () => {
    if (canSave.current) save.current() // primero se guarda y después se envía
    return { run: run.current, samples: simRef.current!.samples, cmPerMin, paper }
  }
  useEffect(() => session ? publishLive(session, () => outgoing.current(), setSending) : undefined, [session])
  const connectStudents = async () => {
    if (session && sending !== 'over') { setShowCode(true); return }
    setCreating(true)
    try {
      const r = await callServer({ action: 'create', token: instructorToken() })
      if (r.status === 401) { forgetInstructor(); window.alert('La clave de instructor cambió. Vuelve a entrar con la clave nueva para conectar estudiantes; esta simulación puede seguir sin ellos.'); return }
      if (!r.ok) throw new Error(String(r.status))
      run.current = 0
      setSending('sending')
      setSession(await r.json())
      setShowCode(true)
    } catch { window.alert('No se pudo crear el código. Revisa la conexión a internet e inténtalo de nuevo.') } finally { setCreating(false) }
  }
  // Guarda lo ocurrido por si la página se cierra. Si hay otra simulación abierta en otra pestaña, se guarda solo esa.
  useEffect(() => {
    let release = () => {}, gone = false
    navigator.locks?.request(SAVED_KEY, { ifAvailable: true }, lock => {
      if (!lock || gone) return
      canSave.current = true
      return new Promise<void>(done => { release = done })
    })
    const stop = startTicker(() => { if (canSave.current) save.current() }, 2000)
    const onLeave = (ev: BeforeUnloadEvent) => {
      if (canSave.current) save.current()
      if (simRef.current!.clock > 0) ev.preventDefault() // el navegador pregunta antes de cerrar
    }
    window.addEventListener('beforeunload', onLeave)
    return () => { gone = true; canSave.current = false; release(); stop(); window.removeEventListener('beforeunload', onLeave) }
  }, [])
  const finish = () => {
    if (session) callServer({ action: 'end', ...session }).catch(() => {}) // si no hay internet, se borra sola a los 10 min
    if (canSave.current) { canSave.current = false; clearSavedLive() }
    onExit()
  }

  // El avance se mide con el reloj del computador, así el tiempo es exacto aunque la pantalla se atrase.
  useEffect(() => {
    if (!running) return
    let last = performance.now()
    return startTicker(() => {
      const now = performance.now(), sim = simRef.current!, from = sim.samples.length
      const fresh = advanceLive(sim, Math.min((now - last) / 1000, 60) * rate) // si el computador se durmió, no lo recupera entero
      last = now
      if (!fresh) return
      link.current!.send({ type: 'more', from, samples: sim.samples.slice(from) })
      draw.current()
      refresh(Math.floor(sim.clock))
    }, 40)
  }, [running, rate])

  const exportLive = async () =>
    downloadPNG(await buildExportCanvas(liveTrace(sim.samples.slice(), cmPerMin)), `${scenario.name || 'simulacion'} - en vivo ${clockText(sim.clock).replace(/:/g, '.')}`)

  const mayDiscard = (question: string) => sim.clock < 60 || window.confirm(question)
  const restart = (next: Scenario) => {
    setRunning(false)
    simRef.current = startLive(next.config)
    run.current++
    setScenario({ ...next }) // objeto nuevo: obliga a dibujar otra vez aunque el caso sea el mismo
  }
  const loadScenario = (file: File) => {
    setRunning(false)
    file.text().then(text => {
      const parsed = parseCaseFile(text)
      if (parsed.ok === false) { window.alert(`No se pudo cargar "${file.name}".\n\n${parsed.error}`); return }
      if (!mayDiscard('Se va a borrar lo ocurrido en esta simulación (puedes guardarlo antes con «Exportar PNG»). ¿Cargar el nuevo escenario?')) return
      const { name, ...c } = parsed.data
      restart({ name: name || file.name.replace(/\.json$/i, ''), config: { ...c, paper, activeSegTime: 0, activeTocoSegTime: 0 } })
    })
  }

  const shown = liveReadout(sim.samples)
  const caseOver = sim.clock >= duration * 60
  const status = caseOver ? 'Caso terminado: sigue con los últimos valores'
    : running ? 'En curso' : sim.clock > 0 ? 'En pausa' : 'Listo para iniciar'
  const secondary = 'disabled:opacity-50 inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-ui font-semibold whitespace-nowrap transition-colors'
  const secondaryStyle = { borderColor: U.borderStrong, color: U.exportSecondaryText, background: U.cardBg }

  return (
    <div className="fixed inset-0 z-40 flex flex-col" role="dialog" aria-label="Simulación en vivo" style={{ background: STAGE }}>
      <div className="px-4 py-2.5 border-b flex items-center gap-5 shrink-0 flex-wrap" style={{ background: U.panelBg, borderColor: U.border }}>
        <button className={secondary} style={secondaryStyle}
          onClick={() => {
            const students = session && sending !== 'over' ? ' y se cerrará para los estudiantes conectados' : ''
            const question = `Se va a borrar lo ocurrido en esta simulación${students} (puedes guardarlo antes con «Exportar PNG»). ¿Volver al editor?`
            if (students ? window.confirm(question) : mayDiscard(question)) finish()
          }}>
          <ArrowLeft size={14} /> Volver al editor
        </button>
        <div className="min-w-0">
          <p className="text-lead font-bold truncate" style={{ color: U.headerText }}>{scenario.name || 'Simulación en vivo'}</p>
          <p className="text-note" style={{ color: U.textMuted }}>{status} · caso de {duration} min</p>
        </div>
        {session && sending !== 'over' ? (
          <button onClick={connectStudents} title="Mostrar el código en grande"
            className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border text-left" style={{ borderColor: U.borderStrong, background: U.cardBg }}>
            {sending === 'lost' ? <WifiOff size={18} className="shrink-0" style={{ color: U.warn }} /> : <Wifi size={18} className="shrink-0" style={{ color: U.headerText }} />}
            <span>
              <span className="block text-lead font-bold tabular-nums leading-tight" style={{ color: U.headerText }}>Código {spacedCode(session.code)}</span>
              <span className="block text-note leading-tight" style={{ color: sending === 'lost' ? U.warn : U.textMuted }}>
                {sending === 'lost' ? 'Sin internet: los estudiantes no ven lo nuevo' : 'Transmitiendo a los estudiantes'}
              </span>
            </span>
          </button>
        ) : (
          <button className={secondary} style={secondaryStyle} disabled={creating} onClick={connectStudents}>
            <Wifi size={14} /> {creating ? 'Creando código…' : session ? 'El código venció: crear otro' : 'Conectar estudiantes'}
          </button>
        )}
        <div className="ml-auto flex items-baseline gap-6 tabular-nums" style={{ color: U.headerText }}>
          {[
            { name: 'FCF', value: shown.fhr, unit: 'lpm', color: U.fhrText },
            { name: 'TOCO', value: shown.toco, unit: 'mmHg', color: U.tocoText },
            { name: 'Tiempo', value: shown.time, unit: '', color: U.headerText },
          ].map(n => (
            <div key={n.name} className="flex items-baseline gap-1.5">
              <span className="text-note" style={{ color: U.textMuted }}>{n.name}</span>
              <span className="text-2xl font-bold leading-none text-right" style={{ color: n.color, minWidth: '1.8em' }}>{n.value}</span>
              {n.unit && <span className="text-note" style={{ color: U.textMuted }}>{n.unit}</span>}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 flex">
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 min-h-0 p-3">{view}</div>
          <ComingList sim={sim} caseEnd={duration} onChange={() => replan(n => n + 1)} />
        </div>
        <InstructorPanel sim={sim} onChange={() => replan(n => n + 1)} />
      </div>

      <div className="px-3 py-2.5 border-t flex items-center gap-x-3 gap-y-2 shrink-0 flex-wrap" style={{ background: U.panelBg, borderColor: U.border }}>
        <div className="flex items-center gap-2">
          <button onClick={() => setRunning(r => !r)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-ui font-semibold transition-colors"
            style={{ background: U.exportPrimaryBg, color: U.onPrimary, minWidth: 112 }}>
            {running ? <><Pause size={14} /> Pausar</> : <><Play size={14} /> {sim.clock > 0 ? 'Continuar' : 'Iniciar'}</>}
          </button>
          <button className={secondary} style={secondaryStyle}
            onClick={() => { if (mayDiscard('Se va a borrar lo ocurrido, incluidos tus cambios (puedes guardarlo antes con «Exportar PNG»). ¿Reiniciar el caso desde el minuto 0?')) restart(scenario) }}>
            <RotateCcw size={14} /> Reiniciar
          </button>
        </div>
        <Segmented label="Papel" value={cmPerMin} onChange={setCmPerMin} options={PAPER_SPEEDS.map(v => ({ value: v, label: `${v} cm/min` }))} />
        <Segmented label="Avance del tiempo" value={rate} onChange={setRate} options={[1, 5, 10].map(v => ({ value: v, label: `${v}×` }))} />
        <input ref={fileRef} type="file" accept=".json,application/json" className="hidden"
          onChange={ev => {
            const file = ev.target.files?.[0]
            ev.target.value = ''
            if (file) loadScenario(file)
          }}
        />
        <button className={`${secondary} ml-auto`} style={secondaryStyle} disabled={sim.clock === 0} title={`Descarga todo lo ocurrido hasta ahora, a ${cmPerMin} cm/min`} onClick={exportLive}>
          <Download size={14} /> Exportar PNG
        </button>
        <button className={secondary} style={secondaryStyle} onClick={() => fileRef.current?.click()}>
          <FolderOpen size={14} /> Cargar escenario
        </button>
        <button className={secondary} style={secondaryStyle} onClick={openStudents}>
          <MonitorUp size={14} /> Abrir pantalla de estudiantes
        </button>
      </div>
      {showCode && session && <CodeDialog code={session.code} onClose={() => setShowCode(false)} />}
    </div>
  )
}

// Código en grande, para mostrarlo al curso.
const spacedCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`
const cleanCode = (text: string) => text.replace(/\D/g, '').slice(0, 6)
function CodeDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const U = useUI()
  const [copied, setCopied] = useState(false)
  const copy = () => navigator.clipboard.writeText(`${window.location.origin}/?${CODE_PARAM}=${code}`).then(() => setCopied(true), () => window.alert('No se pudo copiar el enlace.'))
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: SCRIM }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Código para los estudiantes" onClick={e => e.stopPropagation()}
        className="w-full rounded-2xl border shadow-2xl text-center" style={{ maxWidth: 760, background: U.panelBg, borderColor: U.borderStrong, padding: 'clamp(24px, 5vw, 48px)' }}>
        <p style={{ color: U.textMuted, fontSize: 'clamp(16px, 2.4vw, 24px)' }}>Entra a</p>
        <p className="font-bold break-all" style={{ color: U.headerText, fontSize: 'clamp(20px, 4vw, 38px)' }}>{window.location.host}</p>
        <p className="mt-6" style={{ color: U.textMuted, fontSize: 'clamp(16px, 2.4vw, 24px)' }}>Elige Estudiante y escribe el código</p>
        <p className="figure tabular-nums whitespace-nowrap" style={{ color: U.accent, fontSize: 'clamp(52px, 13vw, 132px)', lineHeight: 1.15 }}>{spacedCode(code)}</p>
        <div className="flex justify-center gap-3 mt-7 flex-wrap">
          <button onClick={copy} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border text-lead font-semibold"
            style={{ borderColor: U.borderStrong, color: U.exportSecondaryText, background: U.cardBg }}>
            {copied ? <><Check size={16} /> Enlace copiado</> : <><Copy size={16} /> Copiar enlace directo</>}
          </button>
          <button autoFocus onClick={onClose} className="px-5 py-2.5 rounded-lg text-lead font-semibold" style={{ background: U.exportPrimaryBg, color: U.onPrimary }}>Listo</button>
        </div>
      </div>
    </div>
  )
}

// ── Pantalla de estudiantes ───────────────────────────────
// Solo el trazado y los números. Los botones aparecen al mover el mouse o tocar la pantalla.
function StudentScreen({ connect, onLeave }: {
  connect: (onMessage: (m: LiveMessage) => void) => LiveLink
  onLeave?: (note?: string) => void // solo para quien entró con un código
}) {
  const samples = useRef<LiveSample[] | null>(null)
  const [cmPerMin, setCmPerMin] = useState(1)
  const [paper, setPaper] = useState(true)
  const [n, setNumbers] = useState<ReturnType<typeof liveReadout> | null>(null)
  const [status, setStatus] = useState<LinkStatus>('live')
  const [pointer, setPointer] = useState(false)
  const { view, draw, past, toPresent } = useLiveCanvas(() => samples.current, cmPerMin, paper, { slide: true })

  useEffect(() => {
    const title = document.title
    document.title = 'Monitor fetal'
    const show = () => { draw.current(); setNumbers(liveReadout(samples.current!)) }
    const link = connect(m => {
      if (m.type === 'all') { samples.current = m.samples; setCmPerMin(m.cmPerMin); setPaper(m.paper); toPresent(); show() }
      else if (m.type === 'speed') setCmPerMin(m.cmPerMin)
      else if (m.type === 'more') {
        if (samples.current?.length !== m.from) { link.send({ type: 'hello' }); return } // se perdió algo: pide todo otra vez
        samples.current.push(...m.samples)
        show()
      } else if (m.type === 'status') {
        if (m.status === 'unknown') onLeave?.('No hay ninguna simulación con ese código. Revísalo con tu instructor.')
        setStatus(m.status)
      }
    })
    link.send({ type: 'hello' })
    return () => { link.close(); document.title = title }
  }, [])
  useEffect(() => {
    let timer = 0
    const onMove = () => { setPointer(true); window.clearTimeout(timer); timer = window.setTimeout(() => setPointer(false), 2500) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerdown', onMove)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerdown', onMove); window.clearTimeout(timer) }
  }, [])
  useEffect(() => { // que el teléfono no apague la pantalla durante la simulación
    let lock: WakeLockSentinel | undefined, gone = false
    const keepOn = () => {
      if (document.visibilityState === 'visible') navigator.wakeLock?.request('screen').then(l => { if (gone) l.release(); else lock = l }, () => {})
    }
    keepOn()
    document.addEventListener('visibilitychange', keepOn)
    return () => { gone = true; lock?.release(); document.removeEventListener('visibilitychange', keepOn) }
  }, [])

  const button = 'inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-lead font-semibold shadow-lg'
  const light = { background: '#ffffff', color: INK }
  if (status === 'over') return (
    <div className="flex flex-col items-center justify-center gap-6 px-6 text-center" style={{ background: STAGE, height: '100dvh' }}>
      <p className="title text-2xl" style={{ color: ON_STAGE.text }}>La simulación terminó</p>
      <button className={button} style={light} onClick={() => onLeave?.()}>Volver al inicio</button>
    </div>
  )

  const big = 'min(13vh, 10.5vw, 170px)', small = 'clamp(12px, 2.6vh, 30px)'
  return (
    <div className="flex flex-col overflow-hidden select-none" style={{ background: STAGE, height: '100dvh', cursor: pointer ? 'default' : 'none' }}>
      <div className="shrink-0 flex items-end justify-between px-[3vw] py-[2vh] tabular-nums" style={{ gap: '3vw' }}>
        {[
          { name: 'FCF', unit: 'lpm', value: n?.fhr, color: '#6fd3e4' },
          { name: 'TOCO', unit: 'mmHg', value: n?.toco, color: '#f3b04c' },
          { name: 'Tiempo', unit: '', value: n?.time, color: ON_STAGE.text },
        ].map(({ name, unit, value, color }) => (
          <div key={name} style={{ color }}>
            <p style={{ fontSize: small, lineHeight: 1.2, color: ON_STAGE.muted }}>{unit ? `${name}, ${unit}` : name}</p>
            <p className="figure" style={{ fontSize: big, lineHeight: 1 }}>{value ?? '---'}</p>
          </div>
        ))}
      </div>
      <div className="flex-1 min-h-0 px-3 pb-3 relative">
        {view}
        {!n && <p className="absolute inset-0 flex items-center justify-center" style={{ color: ON_STAGE.muted, fontSize: small }}>Esperando la señal del monitor</p>}
        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 whitespace-nowrap">
          {status === 'lost' && <p role="status" className="px-4 py-2 rounded-lg text-lead font-semibold text-white" style={{ background: uiThemeLight.warn }}>Sin señal. Reconectando…</p>}
          {past && <button onClick={toPresent} className={button} style={{ background: INK, color: '#ffffff' }}><SkipForward size={16} /> Volver al presente</button>}
        </div>
      </div>
      {pointer && (
        <div className="fixed bottom-6 right-6 flex gap-3">
          {onLeave && <button onClick={() => onLeave()} className={button} style={light}><LogOut size={16} /> Salir</button>}
          {!document.fullscreenElement && document.documentElement.requestFullscreen && (
            <button onClick={() => { document.documentElement.requestFullscreen(); setPointer(false) }} className={button} style={light}>
              <Maximize size={16} /> Pantalla completa
            </button>
          )}
        </div>
      )}
    </div>
  )
}

// ── Entrada: estudiante o instructor ──────────────────────
const CODE_PARAM = 'codigo' // ?codigo=123456 entra directo a esa simulación
const INSTRUCTOR_KEY = 'ctg-instructor'
const instructorToken = () => localStorage.getItem(INSTRUCTOR_KEY) ?? sessionStorage.getItem(INSTRUCTOR_KEY)
const forgetInstructor = () => { localStorage.removeItem(INSTRUCTOR_KEY); sessionStorage.removeItem(INSTRUCTOR_KEY) }

function StartScreen({ note, onStudent, onInstructor }: { note?: string; onStudent: (code: string) => void; onInstructor: () => void }) {
  const [known, setKnown] = useState(() => !!instructorToken()) // ya entró con la clave en este computador
  const [role, setRole] = useState<'student' | 'instructor'>(known && !note ? 'instructor' : 'student')
  const [code, setCode] = useState('')
  const [key, setKey] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(note ?? '')

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    if (role === 'student') {
      if (code.length === 6) onStudent(code)
      else setError('El código tiene 6 números.')
      return
    }
    if (known) { onInstructor(); return }
    if (!key.trim()) { setError('Escribe la clave de instructor.'); return }
    setBusy(true); setError('')
    try {
      const r = await callServer({ action: 'login', key })
      if (r.status === 401) { setError('La clave no es correcta.'); return }
      if (!r.ok) throw new Error(String(r.status))
      ;(remember ? localStorage : sessionStorage).setItem(INSTRUCTOR_KEY, (await r.json()).token)
      onInstructor()
    } catch { setError('No se pudo conectar. Revisa la conexión a internet e inténtalo de nuevo.') } finally { setBusy(false) }
  }
  const hint = role === 'student' ? 'Escribe el código que muestra tu instructor' : 'Escribe la clave de instructor'
  const change = (next: typeof role) => { setRole(next); setError('') }

  return (
    <Cover>
      <h1>Simulación cardiotocográfica en vivo</h1>
      <form onSubmit={submit} noValidate>
        <p id="start-note" aria-live="polite" className="cover-hint" style={error ? { color: uiThemeDark.warn } : undefined}>
          {error || (role === 'instructor' && known ? (
            <>Este computador ya tiene la clave. <button type="button" className="cover-link" onClick={() => { forgetInstructor(); setKnown(false) }}>Olvidarla</button></>
          ) : hint)}
        </p>
        {role === 'student' ? (
          <div className="cover-code figure">
            {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true" data-now={i === Math.min(5, code.length) || undefined}>{code[i]}</span>)}
            <input autoFocus aria-label="Código de la simulación" aria-describedby="start-note" value={code} inputMode="numeric" autoComplete="off"
              onChange={e => { setCode(cleanCode(e.target.value)); setError('') }}
              // Se escribe y se borra siempre al final: el cursor no se ve dentro de las casillas.
              onSelect={e => { const f = e.currentTarget; if (f.selectionStart === f.selectionEnd && f.selectionEnd !== f.value.length) f.setSelectionRange(f.value.length, f.value.length) }} />
          </div>
        ) : !known && (
          <>
            <input autoFocus type="password" aria-label="Clave de instructor" aria-describedby="start-note" autoComplete="current-password" className="cover-key"
              value={key} onChange={e => { setKey(e.target.value); setError('') }} />
            <label className="cover-check">
              <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />
              Recordar en este computador
            </label>
          </>
        )}
        <div className="cover-actions">
          <button disabled={busy} className="cover-go">{busy ? 'Entrando…' : role === 'student' ? 'Ver el trazado' : 'Entrar'}</button>
          <button type="button" className="cover-link" onClick={() => change(role === 'student' ? 'instructor' : 'student')}>
            {role === 'student' ? 'Entrar como instructor' : 'Entrar como estudiante'}
          </button>
        </div>
      </form>
    </Cover>
  )
}

// ── App ───────────────────────────────────────────────────
let nextId = 1
let nextTocoId = 1

export default function App() {
  const params = new URLSearchParams(window.location.search), room = params.get(STUDENT_PARAM)
  const [entry, setEntry] = useState<{ as: 'start'; note?: string } | { as: 'student'; code: string } | { as: 'instructor' }>(() => {
    const code = cleanCode(params.get(CODE_PARAM) ?? '')
    return code.length === 6 ? { as: 'student', code } : { as: 'start' }
  })
  if (room) return <StudentScreen connect={onMessage => openLink(room, onMessage)} />
  if (entry.as === 'instructor') return <Editor />
  if (entry.as === 'student') return (
    <StudentScreen connect={onMessage => watchLive(entry.code, onMessage)}
      onLeave={note => { window.history.replaceState(null, '', window.location.pathname); setEntry({ as: 'start', note }) }} />
  )
  return (
    <StartScreen note={entry.note} onInstructor={() => setEntry({ as: 'instructor' })}
      // El código queda en la dirección: si el estudiante recarga la página, vuelve a la misma simulación.
      onStudent={code => { window.history.replaceState(null, '', `?${CODE_PARAM}=${code}`); setEntry({ as: 'student', code }) }} />
  )
}

function Editor() {
  const [segments,      setSegments]      = useState<Segment[]>([{ id: 0, time: 0, baseline: 140, varAmp: 12, stv: 0.35, artifact: 0 }])
  const [activeSegId,   setActiveSegId]   = useState(0)
  const [accels,        setAccels]        = useState<Accel[]>([])
  const [duration,      setDuration]      = useState(20)
  const [cycling,       setCycling]       = useState<Cycling | null>(null)
  const [decels,        setDecels]        = useState<Decel[]>([])
  const [contractions,  setContractions]  = useState<Contraction[]>([])
  const [tocoSegments,    setTocoSegments]    = useState<TocoSegment[]>([{ id: 0, time: 0, tone: 10, noise: 15, artifact: 0 }])
  const [activeTocoSegId, setActiveTocoSegId] = useState(0)
  const [paper,         setPaper]         = useState(true)
  const [darkUI,        setDarkUI]        = useState(false)
  const [sidebarTab,    setSidebarTab]    = useState<'asistido' | 'trazado' | 'accels' | 'decels' | 'contracciones'>('trazado')
  // Dibujo del caso: motor y versión. «Otra versión» avanza la semilla sin perder las anteriores.
  const [engine,        setEngine]        = useState(ENGINE)
  const [fromOldEngine, setFromOldEngine] = useState(false) // importado del motor 1: puede ir y volver entre motores
  const [seedBase,      setSeedBase]      = useState(() => 1 + Date.now() % 9999) // caso nuevo, ondas nuevas (queda en el JSON)
  const [version,       setVersion]       = useState(1)
  const seed = seedForVersion(seedBase, version)
  const [assistedParams, setAssistedParams] = useState(ASSISTED_START)
  const [generated,     setGenerated]     = useState<{ params: AssistedParams; proposal: AssistedProposal } | null>(null)
  const U = darkUI ? uiThemeDark : uiThemeLight

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const importInputRef = useRef<HTMLInputElement>(null)
  const [caseName, setCaseName] = useState('')
  const [cover, setCover] = useState<'open' | 'leaving' | 'gone'>('open') // bienvenida, sobre el editor
  const leaveCover = useCallback(() => {
    setCover(c => c === 'open' ? 'leaving' : c)
    window.setTimeout(() => setCover('gone'), 450)
  }, [])
  const [live, setLive] = useState<Scenario | null>(null) // caso con que se abrió la simulación en vivo
  const [saved, setSaved] = useState<SavedLive | null>(null) // simulación que quedó a medias, si hay
  const [resume, setResume] = useState<SavedLive | null>(null) // la que se decidió retomar
  const [checked, setChecked] = useState(false) // ya se sabe si quedó una a medias
  useEffect(() => {
    const locks = navigator.locks?.query().then(({ held }) => { // si sigue abierta en otra pestaña, no quedó a medias
      if (!held?.some(l => l.name === SAVED_KEY)) setSaved(loadSavedLive())
    })
    Promise.resolve(locks).finally(() => setChecked(true))
  }, [])
  type ManualTab = 'trazado' | 'accels' | 'decels' | 'contracciones'
  const [lastManualTab, setLastManualTab] = useState<ManualTab>('trazado')
  useEffect(() => { if (sidebarTab !== 'asistido') setLastManualTab(sidebarTab) }, [sidebarTab])
  const closeWelcomeBlank = useCallback(() => { setSidebarTab('trazado'); leaveCover() }, [leaveCover])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [hover, setHover] = useState<{ x: number; y: number; text: string; onElement: boolean } | null>(null)
  const canvasScrollRef = useRef<HTMLDivElement>(null)
  const ratio = usePixelRatio()
  const [{ room, below }, setRoom] = useState({ room: 0, below: 0 }) // ancho visible para el papel y alto que queda bajo él
  useEffect(() => {
    const watch = new ResizeObserver(([box]) => setRoom({ room: Math.floor(box.contentRect.width), below: Math.floor(box.contentRect.height) - CANVAS_H }))
    watch.observe(canvasScrollRef.current!)
    return () => watch.disconnect()
  }, [])
  const blank = room - AXIS_W - Math.round(duration * PX_PER_MIN) // papel que sobra a la derecha del trazado

  // Tarjeta abierta en cada lista (las demás se ven resumidas en una línea).
  const [openCards, setOpenCards] = useState(FIRST_CARDS)
  const isOpen = (kind: ElementKind, index: number) => index === Math.min(openCards[kind], elementList(kind).length - 1)
  const openCard = (kind: ElementKind, index: number) => {
    setOpenCards(o => ({ ...o, [kind]: index }))
    // Al abrirse crece: el panel baja lo justo para que se vea completa.
    requestAnimationFrame(() => document.querySelector(`[data-card="${kind}-${index}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
  }
  const cardRemoved = (kind: ElementKind, index: number) => { if (index < openCards[kind]) setOpenCards(o => ({ ...o, [kind]: o[kind] - 1 })) }

  const elementList = (kind: ElementKind): (Decel | Accel | Contraction)[] =>
    kind === 'decel' ? decels : kind === 'accel' ? accels : contractions
  const selectedEl = selection ? elementList(selection.kind)[selection.index] : undefined
  const isSelected = (kind: ElementKind, index: number) =>
    !!selectedEl && selection!.kind === kind && selection!.index === index

  // Franja en el trazado cuando se eligió desde el panel o desde la guía.
  const highlight = useMemo<Highlight | null>(() => {
    if (!selection || !selectedEl || selection.source === 'trace') return null
    const [t0, t1] = elementSpan(selection.kind, selectedEl)
    return { t0, t1, zone: selection.kind === 'contr' ? 'toco' : 'fhr', color: HIGHLIGHT_COLOR[selection.kind] }
  }, [selection, selectedEl])

  const selectElement = (kind: ElementKind, index: number, source: Selection['source']) => {
    setSelection({ kind, index, source })
    if (source !== 'card' || !isOpen(kind, index)) openCard(kind, index) // si ya se está usando, el panel no se mueve
    setSidebarTab(kind === 'decel' ? 'decels' : kind === 'accel' ? 'accels' : 'contracciones')
  }

  // Al elegir en la tarjeta, o al mover desde ella el elemento, el trazado se desplaza hasta él si no está a la vista.
  const lastSelection = useRef(selection)
  useEffect(() => {
    const moving = lastSelection.current === selection
    lastSelection.current = selection
    const box = canvasScrollRef.current
    if (!selection || !selectedEl || !box || selection.source === 'trace') return
    const [t0, t1] = elementSpan(selection.kind, selectedEl)
    const x0 = AXIS_W + t0 * PX_PER_MIN, x1 = AXIS_W + t1 * PX_PER_MIN
    if (x0 < box.scrollLeft || x1 > box.scrollLeft + box.clientWidth)
      box.scrollTo({ left: Math.max(0, x0 - box.clientWidth / 3), behavior: moving ? 'auto' : 'smooth' })
  }, [selection, selectedEl?.time])

  const activeSeg = segments.find(s => s.id === activeSegId) ?? segments[0]
  const activeTocoSeg = tocoSegments.find(s => s.id === activeTocoSegId) ?? tocoSegments[0]

  useEffect(() => {
    if (!canvasRef.current) return
    drawCTG(canvasRef.current, {
      segments, accels, duration, decels, contractions,
      activeSegTime: activeSeg?.time ?? 0,
      paper,
      tocoSegments, activeTocoSegTime: activeTocoSeg?.time ?? 0,
      highlight, engine, seed, cycling,
    }, ratio)
  }, [segments, accels, duration, decels, contractions, activeSegId, paper, tocoSegments, activeTocoSegId, highlight, engine, seed, cycling, ratio])

  const showProposal = (params: AssistedParams, v: number) => {
    const proposal = generateAssistedProposal(params, v)
    setGenerated({ params, proposal })
    setSelection(null); setOpenCards(FIRST_CARDS)
    setDuration(params.duration); setCycling(proposal.cycling)
    setSegments(proposal.segments); setActiveSegId(0)
    setTocoSegments(proposal.tocoSegments); setActiveTocoSegId(0)
    setAccels(proposal.accels); setDecels(proposal.decels); setContractions(proposal.contractions)
    setEngine(ENGINE); setFromOldEngine(false)
    setSeedBase(assistedSeed(params)); setVersion(v)
  }
  // Mientras la propuesta de Asistido siga sin retoques, otra versión cambia también sus eventos.
  // Con cambios hechos a mano (o en un caso manual o importado), solo cambia las ondas.
  const untouched = !!generated && duration === generated.params.duration
    && segments === generated.proposal.segments && tocoSegments === generated.proposal.tocoSegments
    && accels === generated.proposal.accels && decels === generated.proposal.decels
    && contractions === generated.proposal.contractions && cycling === generated.proposal.cycling
  const goToVersion = (v: number) => untouched ? showProposal(generated!.params, v) : setVersion(v)

  // Lo que se agrega parte en «Natural», con su propio número (el motor anterior no tiene formas).
  const newShape = (list: { variant?: number }[]) =>
    engine === ENGINE ? { shape: 'natural' as const, variant: nextVariant(list) } : {}

  const updateSeg = (field: keyof Segment, value: number) => {
    setSegments(prev => prev.map(s => s.id === activeSegId ? { ...s, [field]: value } : s))
  }
  const updateTocoSeg = (field: keyof TocoSegment, value: number) => {
    setTocoSegments(prev => prev.map(s => s.id === activeTocoSegId ? { ...s, [field]: value } : s))
  }

  // Punto del trazado bajo el cursor: minuto y zona (FCF arriba, TOCO abajo).
  const pointAt = (ev: React.MouseEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const px = ev.clientX - rect.left, py = ev.clientY - rect.top
    return { t: px / PX_PER_MIN, zone: (py > (FHR_BOTTOM + TOCO_TOP) / 2 ? 'toco' : 'fhr') as 'fhr' | 'toco', inside: px >= 0 && px <= rect.width }
  }
  const tramoAt = (t: number, zone: 'fhr' | 'toco') =>
    (zone === 'fhr' ? segments : tocoSegments).find(s => s.time > 0 && Math.abs(s.time - t) < 0.12)

  // Clic simple: abre el tramo o el elemento que haya bajo el cursor.
  const handleCanvasClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return
    const { t, zone, inside } = pointAt(ev)
    if (!inside) return
    const tramo = tramoAt(t, zone)
    if (tramo) {
      setSelection(null)
      if (zone === 'fhr') { setActiveSegId(tramo.id); setSidebarTab('trazado') }
      else { setActiveTocoSegId(tramo.id); setSidebarTab('contracciones') }
      return
    }
    const hit = hitTestElement(t, zone, decels, accels, contractions)
    if (hit) selectElement(hit.kind, hit.index, 'trace')
    else setSelection(null)
  }

  const handleCanvasHover = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return
    const { t, zone, inside } = pointAt(ev)
    const wrap = (ev.currentTarget as HTMLDivElement).getBoundingClientRect()
    const pos = { x: ev.clientX - wrap.left, y: ev.clientY - wrap.top }
    if (!inside || t < 0 || t > duration) { setHover(null); return }
    const tramo = tramoAt(t, zone)
    if (tramo) { setHover({ ...pos, onElement: true, text: `Tramo ${zone === 'fhr' ? 'FCF' : 'TOCO'} desde el minuto ${comma(tramo.time)}: clic para editar` }); return }
    const hit = hitTestElement(t, zone, decels, accels, contractions)
    setHover(hit
      ? { ...pos, onElement: true, text: `${elementLabel(hit.kind, hit.index, decels)}: clic para editar` }
      : { ...pos, onElement: false, text: 'Doble clic: nuevo tramo' })
  }

  // Doble clic: inicia un tramo nuevo (FCF o TOCO según la zona).
  const handleCanvasDoubleClick = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    if (!canvasRef.current) return
    const rect = canvasRef.current.getBoundingClientRect()
    const px   = ev.clientX - rect.left
    const py   = ev.clientY - rect.top
    const t    = parseFloat((px / PX_PER_MIN).toFixed(1))
    if (t < 0.1 || t > duration - 0.1) return
    setSelection(null)

    const inTocoPanel = py > (FHR_BOTTOM + TOCO_TOP) / 2

    if (inTocoPanel) {
      const tooClose = tocoSegments.some(s => Math.abs(s.time - t) < 0.3)
      if (tooClose) {
        const nearest = tocoSegments.reduce((a, b) => Math.abs(a.time - t) < Math.abs(b.time - t) ? a : b)
        setActiveTocoSegId(nearest.id)
        setSidebarTab('contracciones')
        return
      }
      const inherited = getTocoSegmentValues(tocoSegments, t)
      const newSeg: TocoSegment = {
        id:       nextTocoId++,
        time:     t,
        tone:     Math.round(inherited.tone),
        noise:    Math.round(inherited.noise),
        artifact: Math.round(inherited.artifact),
      }
      setTocoSegments(prev => [...prev, newSeg].sort((a, b) => a.time - b.time))
      setActiveTocoSegId(newSeg.id)
      setSidebarTab('contracciones')
      return
    }

    const tooClose = segments.some(s => Math.abs(s.time - t) < 0.3)
    if (tooClose) {
      const nearest = segments.reduce((a, b) => Math.abs(a.time - t) < Math.abs(b.time - t) ? a : b)
      setActiveSegId(nearest.id)
      return
    }

    const inherited = getSegmentValues(segments, t)
    const newSeg: Segment = {
      id:       nextId++,
      time:     t,
      baseline: Math.round(inherited.baseline),
      varAmp:   Math.round(inherited.varAmp * 10) / 10,
      stv:      inherited.stv,
      artifact: Math.round(inherited.artifact),
    }
    setSegments(prev => [...prev, newSeg].sort((a, b) => a.time - b.time))
    setActiveSegId(newSeg.id)
    setSidebarTab('trazado')
  }, [segments, tocoSegments, duration])

  const removeSeg = (id: number) => {
    if (id === 0) return
    setSegments(prev => prev.filter(s => s.id !== id))
    setActiveSegId(0)
  }
  const removeTocoSeg = (id: number) => {
    if (id === 0) return
    setTocoSegments(prev => prev.filter(s => s.id !== id))
    setActiveTocoSegId(0)
  }

  // Pide el nombre del caso al exportar (prellenado con el último usado). null = cancelado.
  const askCaseName = (): string | null => {
    const name = window.prompt('Nombre del caso (se usa como nombre del archivo):', caseName)
    if (name === null) return null
    setCaseName(name.trim())
    return name.trim()
  }

  const exportJSON = () => {
    const name = askCaseName()
    if (name === null) return
    const blob = new Blob([JSON.stringify({
      name,
      engine, ...(engine === ENGINE ? { seed } : {}),
      segments, accels, duration, decels, contractions,
      tocoSegments, ...(cycling ? { cycling } : {}),
    }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = caseFileName(name, 'json'); a.click()
  }

  const importJSON = (file: File) => {
    file.text().then(text => {
      const parsed = parseCaseFile(text)
      if (parsed.ok === false) { window.alert(`No se pudo importar "${file.name}".\n\n${parsed.error}`); return }
      const hasWork = segments.length > 1 || decels.length > 0 || accels.length > 0 || contractions.length > 0
      if (hasWork && !window.confirm('Esto va a reemplazar el trazado que tienes en pantalla. ¿Continuar?')) return
      const c = parsed.data
      nextId = Math.max(0, ...c.segments.map(s => s.id)) + 1
      nextTocoId = Math.max(0, ...c.tocoSegments.map(s => s.id)) + 1
      setDuration(c.duration); setCycling(c.cycling)
      setSegments(c.segments); setActiveSegId(c.segments[0].id)
      setTocoSegments(c.tocoSegments); setActiveTocoSegId(c.tocoSegments[0].id)
      setAccels(c.accels); setDecels(c.decels); setContractions(c.contractions)
      setEngine(c.engine); setFromOldEngine(c.engine !== ENGINE)
      setSeedBase(c.seed); setVersion(1); setGenerated(null)
      setCaseName(c.name ?? file.name.replace(/\.json$/i, ''))
      setSelection(null); setOpenCards(FIRST_CARDS)
      leaveCover()
      setSidebarTab('trazado')
    })
  }

  const exportPNG = async () => {
    const name = askCaseName()
    if (name === null) return
    downloadPNG(await buildExportCanvas(caseTrace({
      segments, accels, duration, decels, contractions,
      activeSegTime: 0, paper: true,
      tocoSegments, activeTocoSegTime: 0,
      engine, seed, cycling,
    })), name)
  }

  return (
    <UICtx.Provider value={U}>
    {cover !== 'gone' && (
      <Cover leaving={cover === 'leaving'}>
        {saved ? (
          <ResumeContent saved={saved}
            onResume={() => { setResume(saved); setLive(saved.scenario); setSaved(null); setCover('gone') }}
            onDiscard={() => {
              if (saved.session) callServer({ action: 'end', ...saved.session }).catch(() => {})
              clearSavedLive(); setSaved(null)
            }} />
        ) : checked && (
          <WelcomeContent
            onAssisted={() => { setSidebarTab('asistido'); leaveCover() }}
            onBlank={closeWelcomeBlank}
            onImport={() => importInputRef.current?.click()} />
        )}
      </Cover>
    )}
    {live && <LiveScreen initial={live} resume={resume} onExit={() => { setLive(null); setResume(null) }} />}
    <div className="flex h-screen overflow-hidden" style={{ background: STAGE }}>

      {/* ── SIDEBAR ── */}
      <div className="shrink-0 relative z-10" style={{ width: 280, paddingRight: 8, background: U.edge, boxShadow: `inset -8px 0 0 ${U.edge}, 6px 0 22px rgba(4,14,32,0.45)` }}>
      <div className="thin-scroll h-full flex flex-col overflow-y-auto border-r" style={{ background: U.panelBg, borderColor: U.edgeLine, '--bar': U.toggleOff, '--field': U.field } as React.CSSProperties}>

        {/* Header */}
        <div className="pl-3.5 pr-2 pt-3 pb-2 flex items-center justify-between">
          <Brand size={38} color={U.headerText} />
          <IconButton icon={darkUI ? Sun : Moon} label={darkUI ? 'Cambiar a interfaz clara' : 'Cambiar a interfaz oscura'} onClick={() => setDarkUI(v => !v)} />
        </div>

        {/* Tabs */}
        {/* Modo arriba (Asistido / Manual). Las sub-pestañas de Manual solo aparecen en ese modo. */}
        <div>
          <div className="flex gap-6 px-3.5 border-b" style={{ borderColor: U.borderStrong }}>
            {([
              { key: 'asistido', label: 'Asistido', active: sidebarTab === 'asistido', go: () => setSidebarTab('asistido') },
              { key: 'manual',   label: 'Manual',   active: sidebarTab !== 'asistido', go: () => setSidebarTab(lastManualTab) },
            ]).map(m => (
              <button key={m.key} onClick={m.go}
                aria-pressed={m.active}
                className={`pt-1.5 pb-2 -mb-px text-lead border-b-[3px] transition-colors ${m.active ? 'title' : ''}`}
                style={{ borderBottomColor: m.active ? U.accent : 'transparent', color: m.active ? U.accentActive : U.textMuted }}
              >{m.label}</button>
            ))}
          </div>
          {sidebarTab !== 'asistido' && (
            <div className="grid gap-0.5 px-1.5 py-2 border-b" style={{ gridTemplateColumns: '116px 1fr', borderColor: U.border }}>
              {([
                { key: 'trazado',       label: 'General',          count: null },
                { key: 'contracciones', label: 'Contracciones',    count: contractions.length },
                { key: 'accels',        label: 'Aceleraciones',    count: accels.length },
                { key: 'decels',        label: 'Desaceleraciones', count: decels.length },
              ] as const).map(tab => {
                const on = sidebarTab === tab.key
                return (
                  <button key={tab.key} onClick={() => setSidebarTab(tab.key)}
                    aria-pressed={on}
                    className={`rounded-lg px-2 py-1.5 text-ui tab text-left transition-colors whitespace-nowrap ${on ? 'font-semibold' : ''}`}
                    style={{ background: on ? U.accent : 'transparent', color: on ? U.onPrimary : U.text }}
                  >
                    {tab.label}
                    {tab.count !== null && <span className="ml-1.5" style={{ opacity: 0.75 }}>{tab.count}</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* ── Asistido tab ── */}
        {sidebarTab === 'asistido' && (
          <AssistedPanel
            hasExistingWork={segments.length > 1 || decels.length > 0 || accels.length > 0 || contractions.length > 0}
            params={assistedParams} onChange={setAssistedParams}
            onGenerate={() => { showProposal(assistedParams, 1); setSidebarTab('trazado') }}
          />
        )}

        {/* ── Trazado tab ── */}
        {sidebarTab === 'trazado' && (
          <div className="flex-1 px-3.5 py-3">
            <SectionTitle>Duración del trazado</SectionTitle>
            <Slider label="Duración" value={duration} min={5} max={DURATION_MAX} unit="min" onChange={setDuration} />
            <Toggle label="Papel real (impresión)" value={paper} onChange={setPaper} />

            <SectionTitle>Versión del trazado</SectionTitle>
            {engine === ENGINE ? (
              <div className="mb-3">
                <button onClick={() => goToVersion(version + 1)}
                  className="w-full py-2 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-70"
                  style={{ borderColor: U.borderStrong, color: U.accentActive, background: U.cardBg }}
                ><RefreshCw size={15} /> Otra versión</button>
                <p className="text-note mt-1.5" style={{ color: U.textMuted }}>
                  Versión {version}
                  {version > 1 && <> · <button onClick={() => goToVersion(version - 1)} className="underline" style={{ color: U.accentActive }}>Volver a la anterior</button></>}
                </p>
                <p className="text-note mt-0.5" style={{ color: U.textFaint }}>
                  {untouched
                    ? 'Mismo caso, otro dibujo: cambian las ondas y también cada contracción, aceleración y desaceleración.'
                    : 'Cambian las ondas y los detalles de cada forma; las que están en «Natural» pueden tomar otra. Tus contracciones, aceleraciones y desaceleraciones conservan su posición, altura y duración.'}
                </p>
                {fromOldEngine && (
                  <button onClick={() => setEngine(1)} className="text-note mt-1.5 underline" style={{ color: U.accentActive }}>
                    Volver al motor anterior
                  </button>
                )}
              </div>
            ) : (
              <div className="mb-3">
                <p className="text-note mb-1.5" style={{ color: U.textMuted }}>
                  Este caso se hizo con el motor anterior y se ve igual que cuando lo guardaste.
                </p>
                <button onClick={() => setEngine(ENGINE)}
                  className="w-full py-2 rounded-lg border text-ui font-semibold transition-colors"
                  style={{ borderColor: U.borderStrong, color: U.accentActive, background: U.cardBg }}
                >Usar el motor nuevo</button>
              </div>
            )}

            <SectionTitle>Reposo y actividad fetal</SectionTitle>
            <CyclingField value={cycling} onChange={setCycling} duration={duration} varAmp={Math.max(...segments.map(s => s.varAmp))} />

            <SectionTitle>Tramos FCF ({segments.length})</SectionTitle>
            <p className="text-note -mt-1 mb-2.5" style={{ color: U.textFaint }}>Haz doble clic en la zona FCF del trazado para iniciar un tramo nuevo</p>

            {segments.map(seg => (
              <SegmentRow key={seg.id} time={seg.time} active={seg.id === activeSegId} onSelect={() => setActiveSegId(seg.id)} onRemove={() => removeSeg(seg.id)}>
                <span style={{ color: U.fhrText }}>FCF {comma(seg.baseline)} lpm</span>
                <span>Var. {comma(seg.varAmp)} lpm, {varLabel(seg.varAmp).toLowerCase()}</span>
                {(seg.artifact ?? 0) > 0 && <span>Artef. {seg.artifact}%</span>}
              </SegmentRow>
            ))}

            {activeSeg && (
              <SegmentEditor time={activeSeg.time}>
                <Slider
                  label="FCF Basal" value={activeSeg.baseline}
                  min={60} max={210} jump={5} unit="lpm" color={U.fhr}
                  onChange={v => updateSeg('baseline', v)}
                />
                <Slider
                  label="Variabilidad (amplitud)" value={activeSeg.varAmp}
                  min={0} max={90} step={0.5} jump={1} unit="lpm"
                  color={U.fhr}
                  note={varLabel(activeSeg.varAmp)}
                  onChange={v => updateSeg('varAmp', v)}
                />
                <Slider
                  label="STV / textura" value={Math.round((activeSeg.stv ?? 0.35) * 100)}
                  min={0} max={100} step={5} unit="%"
                  color={U.fhr}
                  note={stvLabel(activeSeg.stv ?? 0.35)}
                  onChange={v => updateSeg('stv', v / 100)}
                />
                <Slider
                  label="Artefacto (pérdida de señal)" value={activeSeg.artifact ?? 0}
                  min={0} max={100} step={5} unit="%"
                  color={U.fhr}
                  note={(activeSeg.artifact ?? 0) === 0 ? 'Limpio' : (activeSeg.artifact ?? 0) <= 30 ? 'Leve' : (activeSeg.artifact ?? 0) <= 60 ? 'Moderado' : (activeSeg.artifact ?? 0) < 100 ? 'Marcado' : 'Casi ilegible'}
                  onChange={v => updateSeg('artifact', v)}
                />
              </SegmentEditor>
            )}
          </div>
        )}

        {/* ── Aceleraciones tab ── */}
        {sidebarTab === 'accels' && (
          <div className="flex-1 px-3.5 pb-3 -mt-px">
            {accels.length === 0 && (
              <p className="text-note pt-3" style={{ color: U.textFaint }}>Aceleración: subida ≥ 15 lpm sobre la basal durante ≥ 15 s (feto de término).</p>
            )}
            {accels.map((a, i) => (
              <AccelCard
                key={i} accel={a} index={i} engine={engine} seed={seed} traceDuration={duration}
                onChange={v => setAccels(prev => prev.map((x, j) => j === i ? v : x))}
                onRemove={() => { setSelection(null); cardRemoved('accel', i); setAccels(prev => prev.filter((_, j) => j !== i)) }}
                open={isOpen('accel', i)} selected={isSelected('accel', i)} onSelect={() => selectElement('accel', i, 'card')}
              />
            ))}
            <button
              onClick={() => {
                openCard('accel', accels.length)
                setAccels(a => {
                  // Primera en el min 5; cada siguiente, 5 min después de la anterior.
                  const nextTime = a.length === 0 ? 5 : a[a.length - 1].time + 5
                  const time = parseFloat(Math.min(nextTime, duration - 0.5).toFixed(1))
                  return [...a, { time, amplitude: ACCEL_DEFAULT_AMPLITUDE, duration: ACCEL_DEFAULT_DURATION, ...newShape(a) }]
                })
              }}
              className="w-full py-2 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-70 mt-3.5"
              style={{ borderColor: U.borderStrong, background: U.cardBg, color: U.exportSecondaryText }}
            ><Plus size={16} /> Agregar aceleración</button>
          </div>
        )}

        {/* ── Desaceleraciones tab ── */}
        {sidebarTab === 'decels' && (
          <div className="flex-1 px-3.5 pb-3 -mt-px">
            {decels.map((d, i) => (
              <DecelCard
                key={i} decel={d} index={i} decels={decels} contractions={contractions} segments={segments} engine={engine} seed={seed} traceDuration={duration}
                onChange={v => setDecels(prev => prev.map((x, j) => j === i ? v : x))}
                onRemove={() => { setSelection(null); cardRemoved('decel', i); setDecels(prev => prev.filter((_, j) => j !== i)) }}
                open={isOpen('decel', i)} selected={isSelected('decel', i)} onSelect={() => selectElement('decel', i, 'card')}
                onDuplicate={() => {
                  setSelection(null); openCard('decel', i + 1)
                  setDecels(prev => {
                    const dupTime = parseFloat(Math.min(d.time + d.duration / 60 + 2, duration - 0.5).toFixed(1))
                    const dup: Decel = { ...d, time: dupTime }
                    return [...prev.slice(0, i + 1), dup, ...prev.slice(i + 1)]
                  })
                }}
              />
            ))}
            <button
              onClick={() => {
                openCard('decel', decels.length)
                setDecels(d => {
                  let nextTime: number
                  if (d.length === 0) {
                    nextTime = 1
                  } else {
                    const last = d[d.length - 1]
                    nextTime = last.time + last.duration / 60 + 2
                  }
                  nextTime = Math.min(parseFloat(nextTime.toFixed(1)), duration - 0.5)
                  return [...d, { ...blankDecel('variable', nextTime), onset: 8, recovery: defaultRecovery('variable', engine), ...newShape(d) }]
                })
              }}
              className="w-full py-2 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-70 mt-3.5"
              style={{ borderColor: U.borderStrong, background: U.cardBg, color: U.exportSecondaryText }}
            ><Plus size={16} /> Agregar desaceleración</button>
          </div>
        )}

        {/* ── Contracciones tab ── */}
        {sidebarTab === 'contracciones' && (
          <div className="flex-1 px-3.5 py-3">
            <SectionTitle>Tramos TOCO ({tocoSegments.length})</SectionTitle>
            <p className="text-note -mt-1 mb-2.5" style={{ color: U.textFaint }}>Haz doble clic en la zona TOCO del trazado para iniciar un tramo nuevo</p>

            {tocoSegments.map(seg => (
              <SegmentRow key={seg.id} time={seg.time} active={seg.id === activeTocoSegId} onSelect={() => setActiveTocoSegId(seg.id)} onRemove={() => removeTocoSeg(seg.id)}>
                <span style={{ color: U.tocoText }}>Tono {comma(seg.tone)} mmHg</span>
                <span>Ruido {seg.noise}%</span>
                <span>Artef. {seg.artifact}%</span>
              </SegmentRow>
            ))}

            {activeTocoSeg && (
              <SegmentEditor time={activeTocoSeg.time}>
                <Slider
                  label="Tono uterino (basal)" value={activeTocoSeg.tone}
                  min={0} max={30} step={1} unit="mmHg" color={U.toco}
                  note={activeTocoSeg.tone < 8 ? 'Hipotónico' : activeTocoSeg.tone > 15 ? 'Hipertónico' : 'Normal'}
                  onChange={v => updateTocoSeg('tone', v)}
                />
                <Slider
                  label="Ruido de línea" value={activeTocoSeg.noise}
                  min={0} max={100} step={5} unit="%" color={U.toco}
                  note={activeTocoSeg.noise === 0 ? 'Lisa' : activeTocoSeg.noise <= 40 ? 'Sutil' : activeTocoSeg.noise <= 70 ? 'Visible' : 'Marcado'}
                  onChange={v => updateTocoSeg('noise', v)}
                />
                <Slider
                  label="Artefacto (pérdida de señal)" value={activeTocoSeg.artifact}
                  min={0} max={100} step={5} unit="%" color={U.toco}
                  note={activeTocoSeg.artifact === 0 ? 'Limpio' : activeTocoSeg.artifact <= 40 ? 'Leve' : activeTocoSeg.artifact <= 70 ? 'Moderado' : activeTocoSeg.artifact < 100 ? 'Marcado' : 'Casi ilegible'}
                  onChange={v => updateTocoSeg('artifact', v)}
                />
              </SegmentEditor>
            )}

            <SectionTitle>Contracciones ({contractions.length})</SectionTitle>
            {contractions.map((c, i) => (
              <ContractionCard
                key={i} c={c} index={i} engine={engine} seed={seed} traceDuration={duration}
                onChange={v => setContractions(prev => prev.map((x, j) => j === i ? v : x))}
                onRemove={() => { setSelection(null); cardRemoved('contr', i); setContractions(prev => prev.filter((_, j) => j !== i)) }}
                open={isOpen('contr', i)} selected={isSelected('contr', i)} onSelect={() => selectElement('contr', i, 'card')}
                onDuplicate={() => {
                  setSelection(null); openCard('contr', i + 1)
                  setContractions(prev => {
                    const dup: Contraction = { ...c, time: Math.min(c.time + 2, duration - 0.5) }
                    return [...prev.slice(0, i + 1), dup, ...prev.slice(i + 1)]
                  })
                }}
              />
            ))}
            <button
              onClick={() => {
                openCard('contr', contractions.length)
                setContractions(c => {
                  const nextTime = c.length === 0 ? CONTR_FIRST_TIME : c[c.length - 1].time + 2
                  return [...c, { time: Math.min(nextTime, duration - 0.5), duration: CONTR_DEFAULT_DURATION, amplitude: CONTR_DEFAULT_AMPLITUDE, shape: CONTR_DEFAULT_SHAPE }]
                })
              }}
              className="w-full py-2 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-1.5 transition-opacity hover:opacity-70 mt-3.5"
              style={{ borderColor: U.borderStrong, background: U.cardBg, color: U.exportSecondaryText }}
            ><Plus size={16} /> Agregar contracción</button>
          </div>
        )}

        {/* Export */}
        <div className="px-3.5 py-3 border-t space-y-2" style={{ borderColor: U.borderStrong }}>
          <input
            ref={importInputRef} type="file" accept=".json,application/json" className="hidden"
            onChange={ev => {
              const file = ev.target.files?.[0]
              ev.target.value = ''  // permite volver a elegir el mismo archivo
              if (file) importJSON(file)
            }}
          />
          <button onClick={() => importInputRef.current?.click()}
            className="w-full py-2.5 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-80"
            style={{ borderColor: U.borderStrong, color: U.exportSecondaryText }}>
            <FolderOpen size={16} /> Importar JSON
          </button>
          <button onClick={exportJSON}
            className="w-full py-2.5 rounded-lg text-ui font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-80"
            style={{ background: U.exportPrimaryBg, color: U.onPrimary }}>
            <Download size={16} /> Exportar JSON
          </button>
          <button onClick={exportPNG}
            className="w-full py-2.5 rounded-lg border text-ui font-semibold inline-flex items-center justify-center gap-2 transition-opacity hover:opacity-80"
            style={{ borderColor: U.borderStrong, color: U.exportSecondaryText }}>
            <Download size={16} /> Exportar PNG
          </button>
        </div>
      </div>
      </div>

      {/* ── CANVAS AREA ── */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/* Top bar */}
        <div className="pl-7 pr-5 py-3 flex items-center gap-4 shrink-0 whitespace-nowrap" style={{ color: ON_STAGE.text }}>
          <p className="title truncate min-w-0" style={{ fontSize: 19 }}>{caseName || 'Caso sin nombre'}</p>
          <p className="text-lead mr-auto" style={{ color: ON_STAGE.muted }}>{duration} minutos a 1 cm/min</p>
          <button
            onClick={() => setLive({ name: caseName, config: {
              segments, accels, duration, decels, contractions, tocoSegments, engine, seed, cycling, paper, activeSegTime: 0, activeTocoSegTime: 0,
            } })}
            className="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-lead font-semibold transition-opacity hover:opacity-90"
            style={{ background: '#ffffff', color: INK }}
          ><Play size={16} /> Simulación en vivo</button>
        </div>

        {/* Canvas */}
        <div ref={canvasScrollRef} className="thin-scroll flex-1 overflow-auto" style={{ '--bar': '#4d6f92' } as React.CSSProperties}>
          <div className="w-max min-w-full">
          <div
            className="relative z-[1] flex items-start"
            style={{ background: paper ? '#fffdfa' : '#050816', boxShadow: SHADOW, cursor: hover?.onElement ? 'pointer' : 'crosshair' }}
            onClick={handleCanvasClick}
            onDoubleClick={handleCanvasDoubleClick}
            onMouseMove={handleCanvasHover}
            onMouseLeave={() => setHover(null)}
          >
            {hover && (
              <div className="absolute z-20 text-note px-2 py-1 rounded-md shadow-md whitespace-nowrap pointer-events-none"
                style={{ left: hover.x + 14, top: hover.y + 14,
                  background: hover.onElement ? U.headerText : U.panelBg, color: hover.onElement ? U.panelBg : U.textMuted,
                  border: `1px solid ${U.borderStrong}`, opacity: hover.onElement ? 0.95 : 0.85 }}>
                {hover.text}
              </div>
            )}
            <YAxis paper={paper} />
            <canvas
              ref={canvasRef}
              style={{ display: 'block' }}
            />
            {blank > 0 && <BlankPaper from={duration} width={blank} paper={paper} ratio={ratio} />}
          </div>
          {!live && <EventGuide decels={decels} accels={accels} contractions={contractions} engine={engine} seed={seed} duration={duration}
            width={Math.max(room, AXIS_W + Math.round(duration * PX_PER_MIN))} room={below} selected={selectedEl ? selection : null}
            onSelect={(kind, index) => selectElement(kind, index, 'guide')}
            onAdd={kind => setSidebarTab(kind === 'contr' ? 'contracciones' : 'decels')} />}
          </div>
        </div>

        {/* Bottom bar */}
        <div className="pl-7 pr-5 py-3 flex items-end justify-between gap-6 shrink-0 text-note" style={{ color: ON_STAGE.muted }}>
          <p>Haz clic en un evento, en el papel o en la guía, para editarlo. Con doble clic en el papel empieza un tramo nuevo.</p>
          <p className="text-right shrink-0">Emmanuel Andrades<br className="[@media(max-height:760px)]:hidden" /><span className="hidden [@media(max-height:760px)]:inline">, </span>Universidad de Talca</p>
        </div>
      </div>
    </div>
    </UICtx.Provider>
  )
}
