#!/usr/bin/env bash
# Runs every migration, twice, on a throwaway local PostgreSQL, then the SQL checks in test/checks.sql.
# Needs the PostgreSQL 16+ server binaries (initdb, pg_ctl) on PATH or under /usr/lib/postgresql/*/bin.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="$(dirname "$(command -v initdb 2>/dev/null || ls -d /usr/lib/postgresql/*/bin/initdb | tail -1)")"
data="$(mktemp -d)"
port=55432
# PostgreSQL refuses to run as root (some containers and CI images): use the postgres system user there.
as=()
if [ "$(id -u)" = 0 ]; then as=(runuser -u postgres --); chown postgres "$data"; fi
trap '"${as[@]}" "$bin/pg_ctl" -D "$data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$data"' EXIT

"${as[@]}" "$bin/initdb" -D "$data" -U postgres -A trust >/dev/null
"${as[@]}" "$bin/pg_ctl" -D "$data" -o "-p $port -k $data -c listen_addresses=localhost" -w start >/dev/null
url="postgres://postgres@localhost:$port/postgres"

DATABASE_URL_MIGRATE="$url" node "$here/../scripts/migrate.mjs"
DATABASE_URL_MIGRATE="$url" node "$here/../scripts/migrate.mjs"   # second run must be a no-op
psql "$url" -v ON_ERROR_STOP=1 -q -f "$here/checks.sql"
echo "Database tests passed."

# The API's sign-in and admin rules, against the same database as the restricted app role.
psql "$url" -q -c "alter role digibook_app login password 'test'"
TEST_DATABASE_URL="postgres://digibook_app:test@localhost:$port/postgres" pnpm --dir "$here/../../../workers/api" exec vitest run test/integration.test.ts
