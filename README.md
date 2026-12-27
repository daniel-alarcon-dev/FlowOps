# FlowOps - Restaurant Operations Management

![React](https://img.shields.io/badge/react-%2320232a.svg?style=for-the-badge&logo=react&logoColor=%2361DAFB)
![TypeScript](https://img.shields.io/badge/typescript-%23007ACC.svg?style=for-the-badge&logo=typescript&logoColor=white)
![NodeJS](https://img.shields.io/badge/node.js-6DA55F?style=for-the-badge&logo=node.js&logoColor=white)
![Express.js](https://img.shields.io/badge/express.js-%23404d59.svg?style=for-the-badge&logo=express&logoColor=%2361DAFB)
![PostgreSQL](https://img.shields.io/badge/postgresql-4169e1?style=for-the-badge&logo=postgresql&logoColor=white)
![TailwindCSS](https://img.shields.io/badge/tailwindcss-%2338B2AC.svg?style=for-the-badge&logo=tailwind-css&logoColor=white)

FlowOps es una aplicación Full-Stack diseñada para digitalizar, optimizar y centralizar la gestión operativa de restaurantes universitarios y franquicias.

Este proyecto ha sido desarrollado como Trabajo de Fin de Grado / Ciclo, enfocándose en la escalabilidad, la experiencia de usuario (UX/UI) y la robustez del lado del servidor.

## Proyecto en vivo

Puedes probar la aplicación en producción:

**[Visitar FlowOps App](https://flowops-rth4.onrender.com)**

### Acceso de demostración

El usuario demo existe solo si el entorno se sembró con `SEED_DEMO=true`. La contraseña **no** está en este repositorio: sale de la variable `DEMO_USER_PASSWORD`.

- **Email:** `demo@flowops.com`
- **Contraseña:** el valor de `DEMO_USER_PASSWORD` en el servidor (pídeselo a quien mantiene el despliegue)
- **Establecimiento:** Bison Den

En Render, `SEED_DEMO` debe permanecer en `false` después de la siembra inicial.

## Características principales

- **Autenticación y roles:** jerarquía (Admin, Manager, Lead, Empleado) con rutas protegidas y control de acceso por establecimiento.
- **Inventario:** control de stock. Al registrar una venta, el sistema descuenta los ingredientes de la receta.
- **Mermas:** registro con motivo, coste y estado calculado a partir de la cantidad y el stock mínimo.
- **Mantenimiento de equipos:** estado de la maquinaria con alertas visuales.
- **Checklists y tareas:** listas de apertura, turno y cierre. Las tareas semanales piden foto para marcarse como completadas.
- **Chat interno:** mensajes en tiempo real por Server-Sent Events, acotados al establecimiento.
- **Timeline:** auditoría de lo que ocurre en el sistema.

## Arquitectura y tecnologías

Cliente y API viven en el mismo repositorio y se despliegan juntos.

**Frontend**
- React 19 + Vite, con rutas en carga diferida
- Tailwind CSS + shadcn/ui
- TanStack Query y Zustand
- PWA: manifest, iconos 192/512 y maskable, fuente Inter servida por la propia app, service worker

**Backend**
- Node.js + Express
- TypeScript y Zod
- Sesiones `httpOnly` en PostgreSQL
- Fotos de tareas y avatares en la base de datos, fuera de los listados

**Datos y despliegue**
- PostgreSQL en Neon
- Drizzle ORM y migraciones SQL
- Render despliega `main`

## Arranque local

1. Copia `.env.example` a `.env` y rellena secretos reales. No subas `.env` al repositorio.
2. `npm install`
3. `npm run db:migrate`
4. `npm run db:bootstrap` crea el administrador del sistema si no existe. Con `SEED_DEMO=true` también crea el usuario demo y datos de ejemplo.
5. `npm run db:seed` borra y vuelve a sembrar una base local. Se niega a ejecutarse si `NODE_ENV=production`.
6. En una terminal, `npm run dev` (API). En otra, `npm run dev:client` (Vite en el puerto 5173).

La API ya no siembra al arrancar. Así el proceso escucha antes y el health check de Render no espera a bcrypt ni a las inserciones de demo.

## Scripts

| Script | Uso |
| --- | --- |
| `npm run dev` | API en desarrollo |
| `npm run dev:client` | Cliente Vite |
| `npm run build` | Build de producción del cliente, incluido el service worker |
| `npm start` | Sirve la API y el cliente compilado |
| `npm run check` | TypeScript |
| `npm test` | Tests de la API |
| `npm run test:e2e` | Playwright |
| `npm run db:migrate` | Aplica migraciones |
| `npm run db:bootstrap` | Crea el admin (y la demo si `SEED_DEMO=true`) |
| `npm run db:seed` | Resiembra local; prohibido en producción |
| `npm run db:prod-sql` | Imprime el SQL de migraciones para producción |

## Health check y arranque en frío

`GET /api/health` es público, comprueba la base de datos con `SELECT 1` y responde `{ "ok": true }`. En Render, configura **Health Check Path** a `/api/health`.

El plan gratuito de Render duerme el servicio a los 15 minutos. El primer request después puede tardar decenas de segundos. Para el día de la defensa:

1. **Recomendado:** pasar el servicio a **Starter** antes de la defensa, para que no se duerma.
2. Si se mantiene el plan gratuito, abre la app unos minutos antes y espera a que `/api/health` responda. Un ping periódico también evita el sueño, pero consume las horas gratuitas del mes.

La siembra queda fuera del arranque: usa `npm run db:bootstrap` o el endpoint de admin, no el proceso de `listen`.

## PWA

Tras `npm run build`, el cliente incluye `manifest.webmanifest`, iconos y `sw.js`. El service worker precachea el shell y los estáticos. Las rutas `/api/*` van siempre a red, para no servir inventario, sesión o chat desde caché.

En Chrome o Edge, con HTTPS, el navegador ofrece instalar FlowOps.

## Monitoreo de errores (Sentry)

El frontend (`@sentry/react`, proyecto `flowops`) y la API (`@sentry/node`, proyecto `flowops-api`) envían errores y trazas solo si hay un DSN. Si la variable está vacía, Sentry no se inicializa y la app arranca igual.

En el servicio de Render (sin redesplegar hasta que las variables estén puestas):

1. **`SENTRY_DSN`** — DSN de `flowops-api`. La API lo lee al arrancar el proceso (`npm start` ya carga el hook `--import @sentry/node/import`).
2. **`VITE_SENTRY_DSN`** — DSN de `flowops`. Vite lo incrusta en el bundle durante `vite build`. Tiene que existir en el entorno de build. Ponerla solo en runtime no llega al navegador. En Render, una variable del servicio está disponible en el build y en runtime si se define antes del deploy.
3. **`SENTRY_AUTH_TOKEN`** — secreto de build para subir los source maps del frontend a `flowops`. Si falta, `vite build` termina bien y no sube mapas. No va en el repositorio; solo en el entorno de build de Render.

Los DSN y el token van solo en variables de entorno. `.env.example` tiene placeholders falsos.

## Seguridad

- Las contraseñas se guardan con `bcrypt`.
- Las sesiones usan cookies `httpOnly` respaldadas por PostgreSQL (`connect-pg-simple`).
- En producción, `trust proxy` obtiene la IP real detrás del proxy de Render.
- Helmet aplica CSP. La fuente Inter y el service worker se sirven desde el mismo origen.
- El zoom del navegador está permitido. Los controles interactivos son botones o enlaces con nombre accesible.

## Producción (cierre)

Antes de la defensa, con el PR de `s8-f5-cierre` mergeado:

1. Health Check Path de Render: `/api/health`.
2. Si se elige Starter, cambiar el plan antes de la defensa.
3. Verificar login, inventario, una venta, el chat y que `/api/health` responde 200.
4. Crear en Neon una rama de demo a partir de producción, para poder restaurar los datos después del ensayo.

---
*Desarrollado por Daniel Alarcón.*
