/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.tsx'],
  theme: {
    extend: {
      fontFamily: { sans: ['Archivo', 'Arial', 'sans-serif'] },
      // Notas, controles y textos de lectura. Nada baja de 13 px.
      fontSize: { note: ['13px', '1.4'], ui: ['14px', '1.35'], lead: ['15.5px', '1.4'] },
      borderRadius: { md: '3px', lg: '4px', xl: '4px', '2xl': '6px' },
    },
  },
}
