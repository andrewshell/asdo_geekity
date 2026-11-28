#!/usr/bin/env bash
# Back up the running site: `geekity export --with-credentials` (content/ and
# everything in data/ that can't be rebuilt) plus .env, compose.yaml, themes/
# and plugins/, so the backup alone restores the site, as one tar encrypted
# with age to recipients.txt, copied to $BACKUP_REMOTE/daily/ and, on the 1st
# of the month, to $BACKUP_REMOTE/monthly/. The bucket's lifecycle rules expire
# them. Run from cron on the server; exits non-zero on any failure.
#
# backup.env settings (beside .env, not in git; compose hands .env to the
# container, and the bucket key has no business there):
#   BACKUP_REMOTE          rclone path, such as backup:<bucket>
#   RCLONE_CONFIG_BACKUP_* the rclone remote itself, so no rclone.conf is needed
#   BACKUP_HEARTBEAT_URL   optional; fetched after a successful upload
#   BACKUP_RECIPIENTS      optional; defaults to scripts/backup/recipients.txt
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
if [ -f backup.env ]; then
  set -a
  . ./backup.env
  set +a
fi
: "${BACKUP_REMOTE:?set BACKUP_REMOTE in backup.env, such as backup:<bucket>}"
recipients=${BACKUP_RECIPIENTS:-scripts/backup/recipients.txt}

name="asdo_geekity-$(date -u +%Y%m%dT%H%M%SZ)"
work=data/exports
mkdir -p "$work"
trap 'rm -f "$work/$name.tar.gz" "$work/$name.tar.age"' EXIT

docker compose exec -T geekity geekity export --with-credentials --out "/site/$work/$name.tar.gz" >&2
tar -cf - -C "$root/$work" "$name.tar.gz" -C "$root" .env compose.yaml themes plugins | age -R "$recipients" -o "$work/$name.tar.age"

# The key may only write, so rclone must not look at the bucket or the object.
upload() { rclone copyto --s3-no-check-bucket --s3-no-head --no-check-dest "$work/$name.tar.age" "$BACKUP_REMOTE/$1/$name.tar.age"; }
upload daily
if [ "$(date -u +%d)" = 01 ]; then
  upload monthly
fi

echo "Backed up $name.tar.age ($(wc -c <"$work/$name.tar.age" | tr -d ' ') bytes) to $BACKUP_REMOTE" >&2
if [ -n "${BACKUP_HEARTBEAT_URL:-}" ]; then
  curl -fsS -m 10 --retry 3 "$BACKUP_HEARTBEAT_URL" >/dev/null
fi
