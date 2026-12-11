#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# -ne 1 || ! -f "$1" ]]; then
  echo "Usage: RESTORE_DATABASE_URL=postgres://... $0 <custom-format-backup.dump>" >&2
  exit 2
fi
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to a separate empty recovery database}"

backup_file="$1"
if [[ -f "$backup_file.sha256" ]]; then
  sha256sum --check "$backup_file.sha256"
fi
pg_restore --single-transaction --no-owner --no-privileges --dbname="$RESTORE_DATABASE_URL" "$backup_file"
printf 'Restore completed into the explicitly selected recovery database.\n'