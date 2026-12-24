# POSCloud — Gestor de Inventario y Punto de Venta Multi-sucursal (SaaS Multi-tenant)

Plataforma integral **SaaS Multi-tenant** para gestión de retail multi-sucursal, con catálogo centralizado y variantes, sobrescritura de precios por sede, inventario con Kardex y **Costo Promedio Ponderado**, transferencias en 2 pasos (**En tránsito** con control de discrepancias/daños), compras parciales o totales, turnos/arqueo de caja (**Corte Z**), directorio de clientes, reportes con exportación CSV y una **Terminal POS** de alto contraste con tema claro/oscuro, soporte para lector de código de barras USB, atajos de teclado, pagos mixtos, autorización con **PIN de supervisor**, devoluciones parciales (`RESTOCK` / `DAMAGED`) e impresión de ticket térmico **80mm**.

## Puertos locales

| Servicio | URL / Puerto | Nota |
| :--- | :--- | :--- |
| **PostgreSQL 16 (Docker)** | `localhost:5433` | Bases `poscloud` (desarrollo) y `poscloud_test` (tests). Puerto `5433` para evitar colisión con otros Postgres en `5432`. |
| **API REST (Express 5 + Drizzle)** | `http://localhost:4000` | Endpoint de salud: `GET /api/health` |
| **Web / Terminal POS (React 19 + Vite 8)** | `http://localhost:5174` | Proxy automático `/api` → `http://localhost:4000` |

## Inicio rápido

> En Windows PowerShell con ExecutionPolicy restringida, usa `npm.cmd` y `npx.cmd`.

```powershell
# 1. Instalar dependencias del monorepo
npm.cmd install

# 2. Copiar variables de entorno (si no existe .env)
Copy-Item .env.example .env

# 3. Levantar PostgreSQL 16 en Docker (puerto 5433)
npm.cmd run db:up

# 4. Compilar contratos compartidos y aplicar esquema
npm.cmd run build:shared
npm.cmd run db:push

# 5. Cargar datos demo idempotentes
npm.cmd run db:seed

# 6. Iniciar API (4000) y Frontend (5174) en paralelo
npm.cmd run dev
```

## Credenciales de demostración (Seed)

| Rol / Workspace | Correo | Contraseña | PIN Supervisor |
| :--- | :--- | :--- | :--- |
| **Super Admin SaaS** | `superadmin@poscloud.local` | `Admin123!` | — |
| **NovaRetail Colombia (COP, IVA 19%)** · Admin | `admin@novaretail.com` | `Demo123!` | `9999` |
| **NovaRetail Colombia** · Gerente (Bogotá y Medellín) | `gerente@novaretail.com` | `Demo123!` | `1234` |
| **NovaRetail Colombia** · Cajero (Bogotá, caja abierta) | `cajero@novaretail.com` | `Demo123!` | — |
| **NovaRetail Colombia** · Bodeguero | `bodega@novaretail.com` | `Demo123!` | — |
| **UrbanTech Store (USD, IVA 19%)** · Admin | `admin@urbantech.com` | `Demo123!` | `4321` |
| **UrbanTech Store** · Cajero (Downtown) | `cajero@urbantech.com` | `Demo123!` | — |

## Estructura del monorepo

```text
├── docker/init-dbs.sql         # Crea poscloud_test junto a poscloud
├── docker-compose.yml          # PostgreSQL 16 en puerto host 5433
├── packages/shared/            # Enums, Zod v4 schemas, IVA incluido en centavos y costeo promedio
├── apps/api/                   # Express 5 + Drizzle ORM + 25 tablas multi-tenant + tests Vitest/Supertest
└── apps/web/                   # React 19 + Vite 8 + Tailwind CSS v4 + TanStack Query + Recharts
```

## Atajos de teclado en la Terminal POS

- `F2` — Enfocar búsqueda / lector de código de barras USB
- `F4` — Seleccionar cliente
- `F8` — Enfocar descuento global
- `F9` — Abrir modal de cobro (pagos mixtos)
- `Esc` — Cerrar modal activo

## Comandos de verificación

```powershell
npm.cmd run typecheck   # Validación TypeScript en shared, api y web
npm.cmd run test        # Tests unitarios (shared) e integración ACID contra poscloud_test (api)
npm.cmd run build       # Build de producción de los 3 paquetes
```

## Despliegue en Producción (Render o Railway)

El repositorio incluye una imagen Docker multi-etapa segura ([Dockerfile](Dockerfile), usuario no-root `node`, solo dependencias de producción y migraciones SQL automáticas en `apps/api/drizzle/`), sirviendo el frontend compilado y la API bajo el mismo origen HTTPS para cookies `HttpOnly; Secure; SameSite=Lax`.

### Opción A — Render (Blueprint en 1 paso con `render.yaml`)
1. Sube este repositorio a GitHub (privado recomendado).
2. En **Render Dashboard → New → Blueprint**, conecta el repositorio; Render detectará [render.yaml](render.yaml) y creará:
   - Base de datos gestionada **PostgreSQL 16** (`poscloud-db`).
   - Servicio web Docker (`poscloud`) con `JWT_SECRET` autogenerado, `NODE_ENV=production`, `SERVE_WEB=true`, `TRUST_PROXY=1` y TLS hacia PostgreSQL.
3. En el primer despliegue, define opcionalmente `SUPER_ADMIN_EMAIL` y `SUPER_ADMIN_PASSWORD` (mín. 10 caracteres con mayúscula, minúscula, número y símbolo) para crear el Super Admin inicial; después puedes eliminar `SUPER_ADMIN_PASSWORD` de las variables de entorno.

### Opción B — Railway (`railway.json` + `Dockerfile`)
1. Crea un proyecto en Railway desde tu repositorio de GitHub y añade un servicio **PostgreSQL**.
2. Configura las variables de entorno del servicio web:
   - `NODE_ENV=production`
   - `SERVE_WEB=true`
   - `TRUST_PROXY=1`
   - `DATABASE_URL=${{Postgres.DATABASE_URL}}`
   - `JWT_SECRET` (secreto aleatorio de al menos 32 caracteres, ej. `openssl rand -hex 48`)
   - `DB_SSL=false` (si usas la red privada `*.railway.internal`) o `DB_SSL=true` + `DB_SSL_REJECT_UNAUTHORIZED=false` (si usas URL pública)
   - Opcional en primer arranque: `SUPER_ADMIN_EMAIL` y `SUPER_ADMIN_PASSWORD`
3. Railway detecta automáticamente [railway.json](railway.json) y [Dockerfile](Dockerfile), ejecuta las migraciones SQL, crea el Super Admin si se configuró y verifica `/api/health`.
