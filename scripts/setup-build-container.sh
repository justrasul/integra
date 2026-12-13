#!/usr/bin/env bash
# Local setup step for the build container (docs/plans/stage-1.md, slice 1.1, "Local setup step").
#
#   sudo ./scripts/setup-build-container.sh
#
# Installs the system packages that the tests marked "runs here" need, pinned to the versions below, and
# prints every installed version. Record the printed block with the date in
# docs/research/12-stage-1-spikes.md: these versions differ from the images CI uses.
#
# - Run once, as root, in the build container (Ubuntu 24.04 "noble" with the PostgreSQL PGDG source).
# - Idempotent: a package already at its pinned version is left alone.
# - Changes nothing in the repository. Never run in CI or in an image.
# - A package that cannot be installed is reported and the others are still installed; the script then
#   exits 1. The tests that need the missing package skip with the reason (tests/support/requires.ts).
# - No daemon is started and no virus signature database is downloaded: clamd needs one before it starts
#   (slice 1.8 decides how the tests get it).
set -uo pipefail

# Pins. "What the package source lets it pin": the exact versions offered on 2026-12-13.
# - pgvector: 0.8.7, not the source's default candidate 1.0.0 (docs/plans/stage-1.md §L item 6 and slice
#   1.13; research 11 §3; docs/DEPENDENCIES.md: 1.0 waits for 30 days and a patch release).
# - ClamAV: the noble-security build. Ubuntu replaces it when a newer security build arrives; the script
#   then fails for it and says so, and the pin is updated after checking the new version.
# - Tesseract: the noble/universe build; the language data packages carry their own version.
PINS=(
  "postgresql-18-pgvector=0.8.7-2.pgdg24.04+1"
  "clamav=1.5.5+dfsg-0ubuntu0.24.04.1"
  "clamav-daemon=1.5.5+dfsg-0ubuntu0.24.04.1"
  "tesseract-ocr=5.3.4-1build5"
  "tesseract-ocr-kaz=1:4.1.0-2"
  "tesseract-ocr-rus=1:4.1.0-2"
)

if [ "$(id -u)" -ne 0 ]; then
  echo "setup-build-container: run as root (it installs system packages)" >&2
  exit 1
fi
if [ -n "${CI:-}" ] || [ -n "${GITHUB_ACTIONS:-}" ]; then
  echo "setup-build-container: not for CI; CI uses its own images" >&2
  exit 1
fi
. /etc/os-release
if [ "${ID:-}" != ubuntu ] || [ "${VERSION_CODENAME:-}" != noble ]; then
  echo "setup-build-container: the pins are for Ubuntu 24.04 (noble); this is ${PRETTY_NAME:-unknown}" >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
failed=()

installed_version() { dpkg-query -W -f='${Version}' "$1" 2>/dev/null; }

need_update=1
for pin in "${PINS[@]}"; do
  pkg="${pin%%=*}"
  want="${pin#*=}"
  if [ "$(installed_version "$pkg")" = "$want" ] && dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -qE '^(install|hold) ok installed$'; then
    echo "ok        $pkg $want (already installed)"
    continue
  fi
  if [ "$need_update" -eq 1 ]; then
    apt-get update -qq || { echo "setup-build-container: apt-get update failed" >&2; exit 1; }
    need_update=0
  fi
  if ! apt-cache madison "$pkg" 2>/dev/null | awk -F'|' '{gsub(/[[:space:]]/, "", $2); print $2}' | grep -qxF "$want"; then
    echo "MISSING   $pkg $want is not offered by the package source; offered:" >&2
    apt-cache madison "$pkg" 2>/dev/null | sed 's/^/            /' >&2
    failed+=("$pkg")
    continue
  fi
  if apt-get install -y -qq --no-install-recommends --allow-downgrades "$pin" >/dev/null; then
    echo "installed $pkg $want"
  else
    echo "FAILED    $pkg $want (apt-get install failed)" >&2
    failed+=("$pkg")
  fi
done

# Keep the pins from being upgraded by a later `apt-get upgrade`.
for pin in "${PINS[@]}"; do
  pkg="${pin%%=*}"
  if dpkg-query -W -f='${Status}' "$pkg" 2>/dev/null | grep -qE '^(install|hold) ok installed$'; then
    apt-mark hold "$pkg" >/dev/null
  fi
done

first_line() { "$@" 2>&1 | head -n1; }
have() { command -v "$1" >/dev/null 2>&1; }

echo
echo "== Versions ($(date -u +%Y-%m-%d), $PRETTY_NAME, kernel $(uname -r))"
for pin in "${PINS[@]}"; do
  pkg="${pin%%=*}"
  printf '%-24s %s\n' "$pkg" "$(installed_version "$pkg" || true)"
done
control=/usr/share/postgresql/18/extension/vector.control
[ -f "$control" ] && printf '%-24s %s\n' "vector.control" "$(grep -E '^default_version' "$control")"
have clamd && printf '%-24s %s\n' "clamd --version" "$(first_line clamd --version)"
have clamscan && printf '%-24s %s\n' "clamscan --version" "$(first_line clamscan --version)"
if ls /var/lib/clamav/*.cvd /var/lib/clamav/*.cld >/dev/null 2>&1; then
  printf '%-24s %s\n' "signature database" "present in /var/lib/clamav"
else
  printf '%-24s %s\n' "signature database" "none (clamd will not start; not downloaded by this script)"
fi
have tesseract && printf '%-24s %s\n' "tesseract --version" "$(first_line tesseract --version)"
have tesseract && printf '%-24s %s\n' "tesseract languages" "$(tesseract --list-langs 2>/dev/null | tail -n +2 | tr '\n' ' ')"
echo "-- already present (not installed by this script)"
have psql && printf '%-24s %s\n' "psql --version" "$(first_line psql --version)"
have ffmpeg && printf '%-24s %s\n' "ffmpeg -version" "$(first_line ffmpeg -version)"
have soffice && printf '%-24s %s\n' "soffice --version" "$(first_line soffice --version)"
have unshare && printf '%-24s %s\n' "unshare --version" "$(first_line unshare --version)"
have setpriv && printf '%-24s %s\n' "setpriv --version" "$(first_line setpriv --version)"
have python3 && printf '%-24s %s\n' "python3 --version" "$(first_line python3 --version)"
have uv && printf '%-24s %s\n' "uv --version" "$(first_line uv --version)"

if [ "${#failed[@]}" -gt 0 ]; then
  echo
  echo "Not installed: ${failed[*]}. The tests that need them skip here with the reason; their checks run" >&2
  echo "only on GitHub until this is fixed." >&2
  exit 1
fi
