#!/usr/bin/env bash
# Prove a backup restores: decrypt it with restore.sh, `geekity import` it into
# a throwaway site on http://localhost:3099 in dev mode (so nothing it holds is
# sent anywhere), start it, and compare it with the archive. Removes the
# throwaway site and the decrypted files at the end, pass or fail.
#
#   scripts/backup/restore-test.sh <backup.tar.age | rclone path>
set -euo pipefail

[ $# -eq 1 ] || { echo "usage: $0 <backup.tar.age | rclone path>" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
site=$(mktemp -d "${TMPDIR:-/tmp}/asdo-restore-test.XXXXXX")
port=3099
compose() { docker compose -p asdo-restore-test --project-directory "$site" "$@"; }
trap 'compose down -v >/dev/null 2>&1 || true; rm -rf "$site"' EXIT

"$here/restore.sh" "$1" "$site/restore" >/dev/null
archive=$(ls "$site"/restore/asdo_geekity-*.tar.gz)
[ -s "$site/restore/.env" ] || { echo "FAIL the backup holds no .env" >&2; exit 1; }

mkdir -p "$site/content" "$site/data" "$site/plugins" "$site/themes"
# Backups from before 2026-11-29 hold only .env, so take the rest from this checkout.
from="$site/restore"
[ -f "$from/compose.yaml" ] || { echo "note: the backup holds no compose.yaml, themes/ or plugins/; using $root" >&2; from=$root; }
cp "$from/compose.yaml" "$site/"
cp -R "$from/themes/." "$site/themes/"
[ -d "$from/plugins" ] && cp -R "$from/plugins/." "$site/plugins/"
cat >"$site/.env" <<EOF
GEEKITY_TAG=$(sed -n 's/^GEEKITY_TAG=//p' "$site/restore/.env")
GEEKITY_BASE_URL=http://localhost:$port
GEEKITY_HOST_PORT=$port
GEEKITY_GEMINI_HOST_PORT=$((port + 1))
GEEKITY_DEV_MODE=true
GEEKITY_SEED_CONTENT=false
EOF

compose pull -q geekity
compose run --rm --no-deps -T -v "$site/restore:/restore:ro" geekity \
  geekity import "/restore/$(basename "$archive")" --dev-mode --new-base-url
compose up -d
for _ in $(seq 60); do
  curl -fs "http://localhost:$port/healthz" >/dev/null && break
  sleep 2
done

fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1: $2"; else echo "FAIL $1: $2 (expected $3)"; fail=1; fi; }
check "posts" "$(ls "$site"/content/posts/*.md | wc -l | tr -d ' ')" "$(tar -tzf "$archive" | grep -c '^content/posts/.*\.md$')"
# The started site may fetch new cited pictures, so only count archived uploads that went missing.
check "uploads missing" "$(comm -23 <(tar -tzf "$archive" | grep '^content/uploads/' | grep -v '/$' | sort) <(cd "$site" && find content/uploads -type f | sort) | wc -l | tr -d ' ')" 0
check "signing keys" "$(ls "$site"/data/keys/*.jwk 2>/dev/null | wc -l | tr -d ' ')" "$(tar -tzf "$archive" | grep -c '^data/keys/.*\.jwk$')"
[ "$from" = "$root" ] || check "theme" "$(ls "$site/themes")" "$(ls "$root/themes")"
check "users.json" "$([ -s "$site/data/users.json" ] && echo present)" present
check "dev mode" "$(compose exec -T geekity geekity dev-mode status)" "Dev mode is on."
check "front page" "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$port/")" 200
check "a post" "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$port/2026/10/the-web-of-markdown/")" 200
exit $fail
