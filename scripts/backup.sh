#!/usr/bin/env bash
# Logical backup of KMC schemas (in addition to Supabase managed backups/PITR).
# Must run as the schema owner with BYPASSRLS (Supabase "postgres" role has it) — FORCE RLS hides rows from other roles.
# Usage: DATABASE_URL=... scripts/backup.sh [out.dump]
set -euo pipefail
OUT="${1:-kmc-$(date +%Y%m%d-%H%M).dump}"
pg_dump -Fc -n kmc -n kmc_meta "$DATABASE_URL" -f "$OUT"
echo "backup written: $OUT ($(stat -c%s "$OUT") bytes)"
