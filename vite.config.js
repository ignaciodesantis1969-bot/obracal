import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

// ═══════════════════════════════════════════════════════════════════════════
// CODE SPLITTING
// ═══════════════════════════════════════════════════════════════════════════
// Antes todas las dependencias (salvo 3 excepciones) caían en un único chunk
// "vendor" de ~1.16 MB: cualquier página lazy arrastraba TODO ese peso.
// Ahora agrupamos por familia de librerías para que cada módulo cargue solo lo
// que necesita. Las familias incluyen sus propias dependencias internas para
// evitar ciclos entre chunks.
const FAMILIAS_VENDOR = [
  ['vendor-react', ['react', 'react-dom', 'scheduler']],
  ['vendor-router', ['react-router-dom', 'react-router', '@remix-run*']],
  ['vendor-firebase', ['firebase', '@firebase*']],
  ['vendor-charts-maps', [
    'recharts', 'victory-vendor', 'd3*', 'leaflet', '@react-google-maps*',
  ]],
  ['vendor-docs', [
    'xlsx', 'jspdf', 'jspdf-autotable',
    // Dependencias de jspdf/xlsx: si quedan en el chunk "vendor" del entry, se
    // descargan siempre aunque el usuario nunca exporte.
    'dompurify', 'canvg', 'rgbcolor', 'stackblur-canvas', 'fast-png', 'fflate',
    'pako', 'cfb', 'ssf', 'crc-32', 'adler-32', 'wmf', 'atob',
  ]],
  ['vendor-carousel', ['embla-carousel*']],
  ['vendor-icons', ['lucide-react']],
  ['vendor-date', ['date-fns']],
  ['vendor-query', ['@tanstack*']],
  ['vendor-forms', ['react-hook-form', '@hookform*']],
  // ⚠️ @radix-ui y sus dependencias se dejan en el chunk "vendor" a propósito:
  // separarlas genera un ciclo vendor -> vendor-ui -> vendor con Rollup.
];

/**
 * Devuelve el paquete npm al que pertenece un id de módulo.
 * Ej: ".../node_modules/@radix-ui/react-dialog/dist/index.js" → "@radix-ui/react-dialog"
 */
function nombreDelPaquete(rutaNormalizada) {
  const marca = 'node_modules/';
  const indice = rutaNormalizada.lastIndexOf(marca);
  if (indice === -1) return '';
  return rutaNormalizada.slice(indice + marca.length);
}

/**
 * Una familia es un nombre de paquete exacto ("react"), un prefijo de subruta
 * ("react/jsx-runtime") o un prefijo terminado en "*" ("@radix-ui*", "d3*").
 * El comodín es necesario para d3-* y para scopes como @radix-ui.
 */
function perteneceAFamilia(paquete, familia) {
  if (!paquete) return false;
  if (familia.endsWith('*')) return paquete.startsWith(familia.slice(0, -1));
  return paquete === familia || paquete.startsWith(`${familia}/`);
}

export default defineConfig({
  base: '/', // 🔑 ESTA ES LA LÍNEA QUE FALTABA
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // 🔑 El helper de preload de Vite se fusionaba con "vendor-docs" y el
          // entry lo importaba estáticamente, arrastrando ~1 MB en la carga
          // inicial. Lo aislamos en un chunk mínimo (≈1 kB).
          if (id.includes('preload-helper')) return 'vendor-preload';

          // 🔑 Las hojas de estilo se dejan fuera del splitting: Vite las extrae
          // a CSS aparte. Si se asignan a un chunk (ej: leaflet.css → charts),
          // el entry termina importando JS que no necesita.
          if (/\.(css|scss|sass|less|styl)$/i.test(id)) return undefined;

          if (!id.includes('node_modules')) return undefined;

          const ruta = id.replace(/\\/g, '/');
          const paquete = nombreDelPaquete(ruta);

          for (const [chunk, familias] of FAMILIAS_VENDOR) {
            if (familias.some((familia) => perteneceAFamilia(paquete, familia))) {
              return chunk;
            }
          }

          return 'vendor';
        }
      }
    }
  }
});
