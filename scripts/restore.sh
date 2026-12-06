#!/usr/bin/env bash
# Restore a scripts/backup.sh dump into an EMPTY database (run as the schema-owner role, e.g. Supabase "postgres").
# Roles + schemas are prepared first so SECURITY DEFINER functions keep their kmc_definer owner. Triggers, FKs and
# policies are created after the data load, so history (approvals, versions, audit) is restored exactly as dumped.
# Usage: TARGET_URL=... scripts/restore.sh file.dump
set -euo pipefail
DUMP="$1"
psql -v ON_ERROR_STOP=1 -q "$TARGET_URL" <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'kmc_web') then create role kmc_web nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'kmc_worker') then create role kmc_worker nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'kmc_definer') then create role kmc_definer nologin; end if;
  execute format('grant kmc_web, kmc_worker, kmc_definer to %I', current_user);
exception when others then raise notice 'role setup: %', sqlerrm; end $$;
create schema kmc;
create schema kmc_meta;
grant usage on schema kmc to kmc_web, kmc_worker, kmc_definer;
grant create on schema kmc to kmc_definer;
SQL
TOC=$(mktemp)
pg_restore -l "$DUMP" | grep -v -E ' SCHEMA - (kmc|kmc_meta) ' > "$TOC"
pg_restore --exit-on-error -L "$TOC" -d "$TARGET_URL" "$DUMP"
rm -f "$TOC"
echo "restore done"
