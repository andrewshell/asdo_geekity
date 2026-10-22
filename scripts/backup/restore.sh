#!/usr/bin/env bash
# Decrypt a backup into <out-dir>: the export archive (asdo_geekity-*.tar.gz)
# and the .env it was taken with. <backup> is a local .tar.age file or an
# rclone path. The age identity is read from 1Password and never written out.
#
#   scripts/backup/restore.sh backup:asdo-geekity/daily/asdo_geekity-….tar.age /tmp/restore
#
# Then restore it into a stopped site:
#   docker compose run --rm --no-deps -T -v /tmp/restore:/restore:ro geekity \
#     geekity import /restore/asdo_geekity-….tar.gz --replace
#
# BACKUP_IDENTITY overrides the 1Password reference (or names an identity file).
set -euo pipefail

[ $# -eq 2 ] || { echo "usage: $0 <backup.tar.age | rclone path> <out-dir>" >&2; exit 2; }
backup=$1
out=$2
identity=${BACKUP_IDENTITY:-op://Personal/asdo_geekity backup key/private key}

mkdir -p "$out"
if [ ! -f "$backup" ]; then
  rclone copyto "$backup" "$out/$(basename "$backup")"
  backup="$out/$(basename "$backup")"
fi

if [[ $identity == op://* ]]; then
  age -d -i <(op read "$identity") "$backup" | tar -xf - -C "$out"
else
  age -d -i "$identity" "$backup" | tar -xf - -C "$out"
fi
ls -l "$out"
