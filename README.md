# GI-MO · Gestión Integral de Obras (ObraCal)

Aplicación web para la gestión integral de obras: clientes, proveedores, obras, insumos,
presupuestos, planificación (Gantt, tareas, reuniones), compras, tesorería, RRHH,
asistencias, inventario y reportes.

## Stack

- **React 18** + **Vite 6** (SPA, lazy loading por módulo)
- **React Router 6** para el ruteo
- **Firebase** (Auth + Firestore con caché persistente en IndexedDB)
- **Tailwind CSS 3** + componentes basados en **shadcn/ui** (Radix)
- **TanStack Query**, **date-fns**, **recharts**, **jspdf/xlsx** (exportaciones)
- API serverless en `api/` (Vercel) para el webhook de Resend

## Requisitos

- Node.js 18+ (recomendado 20+)
- npm

## Comandos

```bash
npm install        # instalar dependencias
npm run dev        # servidor de desarrollo (Vite)
npm run build      # build de producción en dist/
npm run preview    # previsualizar el build
npm run lint       # ESLint 9 (flat config: eslint.config.js)
npm run lint:fix   # ESLint con autofix
npm test           # tests unitarios (Vitest)
npm run test:watch # tests en modo watch
npm run typecheck  # chequeo de sintaxis/módulos con tsc (jsconfig.json)
```

## Estructura del proyecto

```
api/                  # Funciones serverless (Vercel)
public/               # Assets estáticos (logo, manifest, etc.)
src/
  components/         # Componentes por dominio (compras, tesoreria, planificacion, ui...)
  config/             # Constantes y configuración de obras
  hooks/              # useAuth, useFirestoreCollection, useFirestoreQuery, ...
  lib/                # AuthContext, permisos, helpers de Firestore, utils
  pages/              # Vistas principales (una por módulo)
  services/           # Acceso a datos / APIs externas
  utils/              # Helpers (fechas, exportaciones, tesorería)
eslint.config.js      # Flat config de ESLint 9
jsconfig.json         # Alias @/* y opciones de TypeScript para JS
```

## Permisos

La matriz de permisos por rol está en `src/lib/permissions.js`:

- `admin` / `administrador`: acceso total
- `gestor`, `finanzas`, `jefe_obra`, `operador`, `operador_ii`: subconjuntos de módulos

`RequirePermiso` valida el módulo en las rutas y además bloquea las cuentas con
`activo: false` en el documento del usuario (colección `usuarios`).

## Variables de entorno

Las variables públicas del cliente deben empezar con `VITE_` (por ejemplo
`VITE_GOOGLE_SCRIPT_URL`, usada en `src/api.js`).

La configuración de Firebase (`src/firebase.js`) puede sobreescribirse por entorno;
si no se definen, se usan los valores por defecto del proyecto:

```
VITE_FIREBASE_API_KEY
VITE_FIREBASE_AUTH_DOMAIN
VITE_FIREBASE_PROJECT_ID
VITE_FIREBASE_STORAGE_BUCKET
VITE_FIREBASE_MESSAGING_SENDER_ID
VITE_FIREBASE_APP_ID
```

Para el endpoint que responde por Resend cuando se detecta una factura duplicada,
configurá también estas variables en Vercel (no llevan prefijo `VITE_`). Mantené
`RESEND_API_KEY` únicamente en el servidor:

```
FIREBASE_WEB_API_KEY
RESEND_API_KEY
RESEND_FROM_EMAIL
```

## Recuperación de contraseña

La app expone estas rutas públicas: `/login`, `/forgot-password` y `/reset-password`
(funcionan incluso con sesión iniciada, porque el correo suele abrirse en el mismo
navegador).

Para que el correo de Firebase abra el formulario de la app, configurá en
**Firebase Console → Authentication → Templates → Password reset → Action URL**:

```
https://<tu-dominio>/reset-password
```

Firebase agrega automáticamente `?mode=resetPassword&oobCode=...`, que es lo que lee
`ResetPassword.jsx`. La página valida el código con `verifyPasswordResetCode` antes de
mostrar el formulario, así que un link vencido muestra un mensaje claro en lugar de
dejar cargar una contraseña inútil. El dominio debe figurar en
**Authentication → Settings → Authorized domains**.

## Integración continua (CI)

`.github/workflows/ci.yml` corre en cada **push a `main`** y en cada **pull request**:

```
npm ci → npm run lint → npm test → npm run typecheck → npm run build
```

Si alguno falla, el commit queda marcado en rojo en GitHub. El workflow se puede
ejecutar a mano desde **Actions → CI → Run workflow** (`workflow_dispatch`).

`.github/dependabot.yml` abre un PR semanal con las actualizaciones de npm (agrupadas)
y uno mensual para las acciones del propio workflow.

## Tests

Los helpers puros tienen tests unitarios con **Vitest**:

- `src/utils/fechas.test.js` — parseo de `Timestamp` / `Date` / string / epoch,
  normalización a medianoche local, formato `es-AR`, comparación por día y días restantes.
- `src/lib/queryKey.test.js` — estabilidad de la huella de constraints de Firestore (base
  del fix de re-suscripciones), Timestamps, DocumentReferences y referencias circulares.

```bash
npm test           # una corrida
npm run test:watch # modo watch
```

## Rendimiento del bundle

`vite.config.js` divide las dependencias por familia mediante `manualChunks`
(`vendor-react`, `vendor-router`, `vendor-firebase`, `vendor-charts-maps`, `vendor-docs`,
`vendor-icons`, `vendor-date`, `vendor-query`, `vendor-forms`...):

- Las **hojas de estilo** no se asignan a chunks vendor: Vite las extrae a CSS aparte. Si se
  asignan (por ejemplo `leaflet.css` → `vendor-charts-maps`), el entry termina descargando
  JS que no usa.
- El **helper de preload** de Vite se aísla en `vendor-preload` (~1 kB) para que no se
  fusione con un chunk grande y lo arrastre al entry.
- `xlsx`, `jspdf` y `jspdf-autotable` se importan **dinámicamente** dentro de las funciones
  de exportación (`src/utils/exportUtils.js`, `Asistencias.jsx`, `ListadoInsumosTab.jsx`):
  el chunk de ~1 MB solo se descarga cuando el usuario exporta.

## Seguridad de dependencias

Se eliminaron las dependencias que **no tenían ningún import** en el proyecto:
`three`, `framer-motion`, `@hello-pangea/dnd`, `lodash`, `moment`, `canvas-confetti`,
`react-quill`, `@stripe/stripe-js`, `@stripe/react-stripe-js`, `zod`, `@hookform/resolvers`,
`html2canvas`, `react-markdown`, `sonner` y `next-themes`.

- `html2canvas` se sigue usando en `ContratosMantenimiento`, pero se carga **por CDN**
  (`window.html2canvas`), no como módulo.
- `firebase-admin` pasó a **devDependency**: solo lo usa `migrar-firestore.js` (script
  local), no la app ni la API de Vercel.
- `sonner`/`next-themes` se quitaron: los dos componentes que los usaban
  (`FacturaUploadReader`, `RubroTareaSection`) ahora usan `react-hot-toast`, igual que el
  resto de la aplicación (antes sus notificaciones no se mostraban porque no había
  `<Toaster>` de sonner montado).

### Vulnerabilidades conocidas sin parche

- **`xlsx`** (SheetJS): prototype pollution y ReDoS, sin versión parcheada publicada en
  npm. Solo se usa en el cliente para **exportar** datos propios a Excel (import dinámico),
  por lo que el impacto es acotado. Si se quiere eliminar el riesgo: evaluar un fork
  mantenido o la distribución oficial de SheetJS.
- **`@grpc/grpc-js`** (transitiva de `firebase-admin` → `google-gax`): afecta a
  herramientas de servidor/scripts, no al bundle del navegador. El parche requiere bajar a
  `firebase@9.14` (breaking), por eso se mantiene.

## Optimización de lecturas de Firestore

Criterio: se filtran **en el servidor** las colecciones transaccionales (las que crecen
todos los días); se mantienen completas las colecciones "maestro" (clientes, proveedores,
obras, presupuestos, insumos, rubros, usuarios, contratos), que se usan para lookups y
selects y son acotadas.

| Vista | Colección | Estrategia |
|---|---|---|
| Asistencias | `attendance_records` | Últimos 90 días, máximo 1.000 registros (`where` + `orderBy` + `limit`). Botón **Cargar todo** para el historial completo |
| Tesorería | `tesoreria`, `facturas_compras`, `facturas_ventas`, `retenciones` | Filtro por rango de fechas + `limit` (100 o 500 si hay filtros) y botón **Cargar todo** |
| Compras | `facturas_compras` | Rango de fechas + `limit` + **Cargar todo** |
| Presupuestos | `presupuestos` | `limit(500)` |
| Alertas | `tareas`, `facturas_compras`, `rubros`, `presupuestos`, `obras` | `limit` explícito por colección |
| Dashboard | todas | Se leen completas a propósito: calcula totales financieros y KPIs globales |
| Planificación (detalle de plan) | `planificacion_tareas` | Se filtran en cliente por `plan_id`; el Dashboard necesita el total global |

## Deploy

El proyecto está preparado para **Vercel** (`vercel.json` reescribe las rutas de la SPA a
`index.html`, dejando pasar `/api/*`).

## Notas de desarrollo

- Las `constraints` de `useFirestoreQuery` deben pasarse memoizadas con `useMemo`. El hook
  calcula una huella estructural para no re-suscribir el listener en cada render, pero
  memoizar sigue siendo la práctica recomendada.
- Para fechas que vienen de Firestore usá los helpers de `src/utils/fechas.js`
  (`aFecha`, `diasHasta`), que soportan `Timestamp`, `Date` y strings ISO.
