#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
: "${DATABASE_URL:?Set DATABASE_URL to the populated source database}"
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to a separate empty recovery database}"

source_name="$(psql "$DATABASE_URL" -Atqc 'SELECT current_database()')"
restore_name="$(psql "$RESTORE_DATABASE_URL" -Atqc 'SELECT current_database()')"
if [[ "$source_name" == "$restore_name" ]]; then
  echo "Refusing restore drill: source and restore database names are identical." >&2
  exit 2
fi

target_tables="$(psql "$RESTORE_DATABASE_URL" -Atqc "SELECT COUNT(*) FROM pg_tables WHERE schemaname='public'")"
if [[ "$target_tables" != "0" ]]; then
  echo "Refusing restore drill: recovery database '$restore_name' is not empty." >&2
  exit 2
fi

migrations="$(psql "$DATABASE_URL" -Atqc 'SELECT COUNT(*) FROM _migrations')"
if [[ "${migrations:-0}" -eq 0 ]]; then
  echo "Source database has no completed migrations." >&2
  exit 2
fi

drill_dir="$(mktemp -d)"
trap 'rm -rf "$drill_dir"' EXIT
BACKUP_DIR="$drill_dir" bash "$ROOT_DIR/scripts/backup-postgres.sh"
backup_file="$(find "$drill_dir" -maxdepth 1 -name '*.dump' -print -quit)"
RESTORE_DATABASE_URL="$RESTORE_DATABASE_URL" bash "$ROOT_DIR/scripts/restore-postgres.sh" "$backup_file"

restored_migrations="$(psql "$RESTORE_DATABASE_URL" -Atqc 'SELECT COUNT(*) FROM _migrations')"
if [[ "$restored_migrations" != "$migrations" ]]; then
  echo "Migration count differs: source=$migrations restore=$restored_migrations" >&2
  exit 1
fi

for table in churches members transactions communications; do
  source_count="$(psql "$DATABASE_URL" -Atqc "SELECT COUNT(*) FROM $table")"
  restored_count="$(psql "$RESTORE_DATABASE_URL" -Atqc "SELECT COUNT(*) FROM $table")"
  if [[ "$source_count" != "$restored_count" ]]; then
    echo "Row count differs for $table: source=$source_count restore=$restored_count" >&2
    exit 1
  fi
done

echo "Restore drill passed: '$source_name' restored into '$restore_name'."
