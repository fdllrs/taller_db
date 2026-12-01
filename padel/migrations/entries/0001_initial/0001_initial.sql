BEGIN;

DO $roles$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ssot2026_owner') THEN
        CREATE ROLE "ssot2026_owner" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        EXECUTE format('ALTER ROLE %I PASSWORD %L', 'ssot2026_owner', NULLIF(current_setting('migration.owner_password', true), ''));
    END IF;
END;
$roles$;

DO $roles$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'ssot2026_user') THEN
        CREATE ROLE "ssot2026_user" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        EXECUTE format('ALTER ROLE %I PASSWORD %L', 'ssot2026_user', NULLIF(current_setting('migration.app_password', true), ''));
    END IF;
END;
$roles$;

CREATE SCHEMA IF NOT EXISTS "ssot" AUTHORIZATION "ssot2026_owner";

CREATE SCHEMA IF NOT EXISTS "ssot_migrations" AUTHORIZATION "ssot2026_owner";

REVOKE CREATE ON SCHEMA "ssot" FROM PUBLIC, "ssot2026_user";

GRANT USAGE ON SCHEMA "ssot" TO "ssot2026_user";

ALTER DEFAULT PRIVILEGES FOR ROLE "ssot2026_owner" IN SCHEMA "ssot" REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM "ssot2026_user";

COMMIT;

BEGIN;

CREATE TABLE "ssot"."administradores" ();

CREATE TABLE "ssot"."partidas" ();

CREATE TABLE "ssot"."clubes" ();

CREATE TABLE "ssot"."encargados_club" ();

CREATE TABLE "ssot"."partida_jugadores" ();

CREATE TABLE "ssot"."bloques_reservados" ();

CREATE TABLE "ssot"."horarios" ();

CREATE TABLE "ssot"."usuarios" ();

CREATE TABLE "ssot"."provincias" ();

CREATE TABLE "ssot"."reservas" ();

CREATE TABLE "ssot"."localidades" ();

CREATE TABLE "ssot"."canchas" ();

ALTER TABLE "ssot"."bloques_reservados" ADD COLUMN "fecha" "pg_catalog"."date" NOT NULL;

ALTER TABLE "ssot"."localidades" ADD COLUMN "nombre" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."administradores" ADD COLUMN "usuario" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."encargados_club" ADD COLUMN "usuario" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partidas" ADD COLUMN "fecha" "pg_catalog"."date" NOT NULL;

ALTER TABLE "ssot"."horarios" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."bloques_reservados" ADD COLUMN "hora" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."canchas" ADD COLUMN "cancha" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."bloques_reservados" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."horarios" ADD COLUMN "apertura" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."canchas" ADD COLUMN "nombre" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."usuarios" ADD COLUMN "id" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "hora_inicio" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "orden" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."clubes" ADD COLUMN "provincia" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."provincias" ADD COLUMN "nombre" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."clubes" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "a_nombre_de" "pg_catalog"."text";

ALTER TABLE "ssot"."clubes" ADD COLUMN "localidad" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."usuarios" ADD COLUMN "contrasena_hash" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."bloques_reservados" ADD COLUMN "hora_inicio" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "fecha" "pg_catalog"."date" NOT NULL;

ALTER TABLE "ssot"."horarios" ADD COLUMN "cierre" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."encargados_club" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."localidades" ADD COLUMN "localidad" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."horarios" ADD COLUMN "dia_semana" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."provincias" ADD COLUMN "provincia" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "cancha" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "cancha" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."localidades" ADD COLUMN "provincia" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partida_jugadores" ADD COLUMN "usuario" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "hora_inicio" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."partidas" ADD COLUMN "hora_inicio" "pg_catalog"."time" NOT NULL;

ALTER TABLE "ssot"."usuarios" ADD COLUMN "version_sesion" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "titular" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."canchas" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."usuarios" ADD COLUMN "usuario" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."usuarios" ADD COLUMN "recuperacion_hashes" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."bloques_reservados" ADD COLUMN "cancha" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."partidas" ADD COLUMN "cancha" "pg_catalog"."int4" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "fecha" "pg_catalog"."date" NOT NULL;

ALTER TABLE "ssot"."clubes" ADD COLUMN "nombre" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."reservas" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."partidas" ADD COLUMN "club" "pg_catalog"."text" NOT NULL;

ALTER TABLE "ssot"."bloques_reservados" ADD CONSTRAINT "bloques_reservados_pkey" PRIMARY KEY ("club", "cancha", "fecha", "hora");

ALTER TABLE "ssot"."horarios" ADD CONSTRAINT "horarios_pkey" PRIMARY KEY ("club", "dia_semana");

ALTER TABLE "ssot"."partida_jugadores" ADD CONSTRAINT "partida_jugadores_pkey" PRIMARY KEY ("club", "cancha", "fecha", "hora_inicio", "usuario");

ALTER TABLE "ssot"."encargados_club" ADD CONSTRAINT "encargados_club_pkey" PRIMARY KEY ("club", "usuario");

ALTER TABLE "ssot"."reservas" ADD CONSTRAINT "reservas_pkey" PRIMARY KEY ("club", "cancha", "fecha", "hora_inicio");

ALTER TABLE "ssot"."clubes" ADD CONSTRAINT "clubes_pkey" PRIMARY KEY ("club");

ALTER TABLE "ssot"."partidas" ADD CONSTRAINT "partidas_pkey" PRIMARY KEY ("club", "cancha", "fecha", "hora_inicio");

ALTER TABLE "ssot"."usuarios" ADD CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id");

ALTER TABLE "ssot"."canchas" ADD CONSTRAINT "canchas_pkey" PRIMARY KEY ("club", "cancha");

ALTER TABLE "ssot"."usuarios" ADD CONSTRAINT "usuarios_usuario_unico_key" UNIQUE ("usuario");

ALTER TABLE "ssot"."provincias" ADD CONSTRAINT "provincias_pkey" PRIMARY KEY ("provincia");

ALTER TABLE "ssot"."administradores" ADD CONSTRAINT "administradores_pkey" PRIMARY KEY ("usuario");

ALTER TABLE "ssot"."localidades" ADD CONSTRAINT "localidades_pkey" PRIMARY KEY ("provincia", "localidad");

ALTER TABLE "ssot"."encargados_club" ADD CONSTRAINT "encargados_club_club_fkey" FOREIGN KEY ("club") REFERENCES "ssot"."clubes" ("club");

ALTER TABLE "ssot"."partidas" ADD CONSTRAINT "partidas_reserva_fkey" FOREIGN KEY ("cancha", "club", "fecha", "hora_inicio") REFERENCES "ssot"."reservas" ("cancha", "club", "fecha", "hora_inicio");

ALTER TABLE "ssot"."encargados_club" ADD CONSTRAINT "encargados_club_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "ssot"."usuarios" ("usuario");

ALTER TABLE "ssot"."canchas" ADD CONSTRAINT "canchas_club_fkey" FOREIGN KEY ("club") REFERENCES "ssot"."clubes" ("club");

ALTER TABLE "ssot"."partida_jugadores" ADD CONSTRAINT "partida_jugadores_partida_fkey" FOREIGN KEY ("cancha", "club", "fecha", "hora_inicio") REFERENCES "ssot"."partidas" ("cancha", "club", "fecha", "hora_inicio");

ALTER TABLE "ssot"."reservas" ADD CONSTRAINT "reservas_titular_fkey" FOREIGN KEY ("titular") REFERENCES "ssot"."usuarios" ("usuario");

ALTER TABLE "ssot"."bloques_reservados" ADD CONSTRAINT "bloques_reservados_reserva_fkey" FOREIGN KEY ("cancha", "club", "fecha", "hora_inicio") REFERENCES "ssot"."reservas" ("cancha", "club", "fecha", "hora_inicio");

ALTER TABLE "ssot"."administradores" ADD CONSTRAINT "administradores_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "ssot"."usuarios" ("usuario");

ALTER TABLE "ssot"."localidades" ADD CONSTRAINT "localidades_provincia_fkey" FOREIGN KEY ("provincia") REFERENCES "ssot"."provincias" ("provincia");

ALTER TABLE "ssot"."horarios" ADD CONSTRAINT "horarios_club_fkey" FOREIGN KEY ("club") REFERENCES "ssot"."clubes" ("club");

ALTER TABLE "ssot"."partida_jugadores" ADD CONSTRAINT "partida_jugadores_usuario_fkey" FOREIGN KEY ("usuario") REFERENCES "ssot"."usuarios" ("usuario");

ALTER TABLE "ssot"."clubes" ADD CONSTRAINT "clubes_localidad_fkey" FOREIGN KEY ("localidad", "provincia") REFERENCES "ssot"."localidades" ("localidad", "provincia");

ALTER TABLE "ssot"."reservas" ADD CONSTRAINT "reservas_cancha_fkey" FOREIGN KEY ("cancha", "club") REFERENCES "ssot"."canchas" ("cancha", "club");

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."administradores" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."bloques_reservados" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."canchas" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."clubes" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."encargados_club" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."horarios" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."localidades" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."partida_jugadores" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."partidas" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."provincias" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."reservas" TO "ssot2026_user";

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "ssot"."usuarios" TO "ssot2026_user";

COMMIT;
