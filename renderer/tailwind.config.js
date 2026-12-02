// Colores semánticos basados en variables CSS (ver styles/globals.css).
// Cambian solos con el tema (claro/oscuro) y el color de marca elegido en Configuración.
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

module.exports = {
  content: [
    './renderer/pages/**/*.{js,ts,jsx,tsx}',
    './renderer/components/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        app: token('app'),               // fondo de la aplicación
        surface: token('surface'),       // tarjetas, modales, tablas
        surface2: token('surface2'),     // encabezados de tabla, zonas secundarias
        line: token('line'),             // bordes y separadores
        ink: token('ink'),               // texto principal
        muted: token('muted'),           // texto secundario
        brand: {
          DEFAULT: token('brand'),       // relleno de botones (texto blanco encima)
          hover: token('brand-hover'),
          text: token('brand-text'),     // texto/íconos de marca sobre fondos de la app
        },
        accent: {
          DEFAULT: token('accent'),
          text: token('accent-text'),
        },
        jabem: {
          navy: "#091B26",
          forest: "#01261C",
          teal: {
            DEFAULT: "#038C65",
            hover: "#038C5A",
          },
          ivory: "#F2F0EB",
        },
      },
      boxShadow: {
        'elevated': '0 20px 40px -20px rgba(0,0,0,0.6)',
        'soft': '0 1px 2px rgb(0 0 0 / 0.06), 0 4px 14px -6px rgb(0 0 0 / 0.18)',
      },
      keyframes: {
        'fade-up': { '0%': { opacity: '0', transform: 'translateY(8px)' }, '100%': { opacity: '1', transform: 'none' } },
        'fade-in': { '0%': { opacity: '0' }, '100%': { opacity: '1' } },
        'pop-in': { '0%': { opacity: '0', transform: 'scale(.96) translateY(6px)' }, '100%': { opacity: '1', transform: 'none' } },
      },
      animation: {
        'fade-up': 'fade-up .35s ease-out both',
        'fade-in': 'fade-in .25s ease-out both',
        'pop-in': 'pop-in .22s cubic-bezier(.2,.8,.2,1) both',
      },
    },
  },
  plugins: [],
}
