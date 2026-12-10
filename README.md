# Plataforma de Reservas de Pádel

Trabajo práctico para la materia **Almacenamiento y Recuperación de la Información**.

## Integrantes

- Facundo Della Rosa
- Nazareno Olazarri
- Franco Perotti

---

## Estructura del repositorio

El proyecto está organizado en tres módulos:

- `system-definition/`: librería base de definición de sistemas SSOT (*Single Source of Truth*) y motor declarativo de migraciones sobre PostgreSQL.
- `ssot2026/`: framework backend/frontend parametrizado por un sistema SSOT (autenticación JWT, CRUD genérico para administradores y verificador de migraciones).
- `padel/`: aplicación de pádel propiamente dicha: modelo de 12 entidades, 17 procedimientos de negocio (`/api/procedimientos/*`), datos de prueba (`data/*.tab`), migraciones y los frontends de **Jugadores** (`/jugadores`) y **Clubes** (`/clubes`).

---

## Cómo levantar el proyecto (Docker — recomendado)

### Requisitos

- Docker y Docker Compose (con soporte para `additional_contexts` / BuildKit).

### Pasos

Desde la carpeta `padel/`:

```bash
cd padel
docker compose up --build
```

Esto ejecuta automáticamente en orden:

1. **`postgres`**: levanta PostgreSQL 18.6 en `127.0.0.1:5433` con zona horaria `America/Argentina/Buenos_Aires`.
2. **`migrations`**: aplica las migraciones del esquema `ssot`.
3. **`seed`**: carga los datos iniciales de `padel/data/*.tab` solo si la base está vacía (`--if-empty`).
4. **`backend`**: compila y levanta el servidor Express en `http://localhost:3001`.

Para detener los servicios:

```bash
docker compose down
```

Para reiniciar desde cero borrando la base de datos:

```bash
docker compose down -v
docker compose up --build
```

---

## Accesos a la aplicación

Una vez levantado el servidor (`http://localhost:3001/health` responde `200 OK`):

- **Front de Jugadores**: http://localhost:3001/jugadores
- **Front de Clubes**: http://localhost:3001/clubes
- **Front de Administración (CRUD genérico SSOT)**: http://localhost:3001/

### Usuarios de prueba (cargados por el seed)

| Rol | Usuario | Contraseña | Alcance |
| --- | --- | --- | --- |
| Administrador | `admin_padel` | `padel_admin_2026` | Acceso total al CRUD de administración |
| Encargado | `enc_palermo` | `encargado_palermo` | Club `palermo` |
| Encargado | `enc_hollywood` | `encargado_hollywood` | Club `hollywood` |
| Encargado | `enc_olivos` | `encargado_olivos` | Club `olivos` |
| Jugador | `ana` | `jugador_ana_2026` | Reservas y partidas (también `bruno`, `carla`, `diego`, `elena`, `franco`) |

También está habilitado el registro público de nuevos jugadores desde `/jugadores`.

---

## Cómo levantar el proyecto en local (sin contenedor para el backend)

### Requisitos

- Node.js 24+ y npm.
- PostgreSQL 18 (puede levantarse solo el servicio `postgres` con Docker).

### 1. Instalar dependencias y compilar las tres capas

```bash
# 1) system-definition y su consumer de migraciones
cd system-definition
npm ci
npm run build
npm --prefix consumers/postgres-migrations ci
npm --prefix consumers/postgres-migrations run build

# 2) ssot2026
cd ../ssot2026
npm ci
npm run build

# 3) padel
cd ../padel
npm ci
npm run build
```

### 2. Levantar PostgreSQL y configurar entorno

```bash
cd padel
docker compose up -d postgres
```

Crear un archivo `padel/.env` (o exportar las variables en la shell):

```env
PGHOST=127.0.0.1
PGPORT=5433
PGDATABASE=padel
POSTGRES_USER=ssot2026
POSTGRES_PASSWORD=ssot2026_local
MIGRATION_PGUSER=ssot2026_owner
MIGRATION_PGPASSWORD=ssot2026_owner_local
PGUSER=ssot2026_user
PGPASSWORD=ssot2026_app_local
PORT=3001
TZ=America/Argentina/Buenos_Aires
JWT_SECRET=7f9c4e2a1b8d6035c2a9f4e18b7d5023a6c8e4f19b3d7052e8a4c1f69b2d3074
AUTH_ADMIN_USERNAME=admin
AUTH_ADMIN_PASSWORD=padel_admin_2026
```

### 3. Aplicar migraciones, cargar datos y arrancar

```bash
cd padel
npm run migration:apply -- --non-interactive
npm run data:load -- --if-empty
npm start
```

---

## Scripts útiles (dentro de `padel/`)

| Comando | Descripción |
| --- | --- |
| `npm run build` | Compila backend, `front-shared`, `front-jugadores` y `front-clubes`. |
| `npm run migration:status` | Muestra el estado de las migraciones aplicadas. |
| `npm run migration:verify` | Verifica que la base migrada coincida exactamente con una instalación limpia vía `pg_dump`. |
| `npm run data:load` | Carga los fixtures de `padel/data/*.tab` (admite `-- --if-empty`). |
| `npm run auth:create-admin` | Crea/asegura el usuario administrador definido en `AUTH_ADMIN_USERNAME` / `AUTH_ADMIN_PASSWORD`. |
| `npm test` | Ejecuta toda la suite de tests (tipos, migraciones, datos, procedimientos, servidor y frontends). |
| `npm run test:procedures` | Tests de integración de los procedimientos contra PostgreSQL. |
| `npm run test:front-jugadores` | Tests unitarios del Front de Jugadores. |
| `npm run test:front-clubes` | Tests unitarios del Front de Clubes. |
