#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${DATABASE_URL:?Set DATABASE_URL to the database to back up}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_file="$BACKUP_DIR/churchos-$timestamp.dump"
tmp_file="$backup_file.tmp"
trap 'rm -f "$tmp_file"' EXIT

pg_dump --format=custom --no-owner --no-privileges --compress=9 "$DATABASE_URL" > "$tmp_file"
pg_restore --list "$tmp_file" >/dev/null
mv "$tmp_file" "$backup_file"
sha256sum "$backup_file" > "$backup_file.sha256"
printf 'Backup created: %s\n' "$backup_file"