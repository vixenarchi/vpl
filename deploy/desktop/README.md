# vpl desktop (PGlite) — proof of concept

Lokalna "desktop" verzija: vn app + Supabase-kompatibilan API na PGlite (Postgres u WASM).

    cd deploy/desktop
    node server.mjs          # http://127.0.0.1:54322/

- `/` vn app (statično iz ~/vpl/src/apps/vn), `/config.local.js` na letu → url 127.0.0.1:54322
- `/auth/v1/*` — stub: bilo koji email/password → `local@vpl.local` (JWT `unsafe-secret-change-me`)
- `/rest/v1/*`, `/storage/v1/*` — @supabase/lite na PGlite bazi (`./data`)
- baza: `./data` (PGlite direktorij); shema iz `~/vpl/deploy/db/vpl_schema.sql`

Prvi put (izgrađeno 27.12.2026):
- PGlite 0.6.4 + @electric-sql/pglite-pgvector (vector(384)/hnsw)
- boot SQL: role anon/authenticated/service_role, auth.users, auth.jwt()/uid()/role(),
  `create extension vector`, `grant usage on schema auth ...`
- `@supabase/lite` s PGlite drajverom (override na 0.6.4), jwt_secret default
- user `00000000-0000-4000-8000-000000000001` u auth.users (local@vpl.local)

Otvoreno: pravi login (lozinka), storage na disk, pakiranje (skripta/Electron/Tauri),
ostalih 8 appova, i18n lang fajlovi u vendor/lang.

## Pokretanje

    ./start.sh          # prvi put: npm install + load.mjs (shema) + server + browser

    # ručno:
    npm install
    node load.mjs       # ako nema data/
    node server.mjs     # 9 portova 54322..54330
