#!/usr/bin/env bash
# pack-firefox.sh — baut eine Firefox-kompatible Kopie der Extension
# (manifest.firefox.json wird zu manifest.json) und optional ein .xpi.
#
# Nutzung:
#   scripts/pack-firefox.sh            # -> dist/office-buddy-firefox/ + dist/office-buddy-firefox.xpi
#   scripts/pack-firefox.sh /tmp/ob-ff # -> Zielverzeichnis waehlbar
#
# Laden in Firefox: about:debugging -> "Dieser Firefox" -> "Temporäres Add-on laden"
#   -> <Ziel>/manifest.json auswaehlen.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIST="$ROOT/dist"
OUT="${1:-$DIST/office-buddy-firefox}"

rm -rf "$OUT"
mkdir -p "$OUT"
cp -r "$ROOT/extension/." "$OUT/"
mv "$OUT/manifest.firefox.json" "$OUT/manifest.json"

echo "Firefox-Kopie bereit: $OUT"
echo "Laden: about:debugging -> 'Dieser Firefox' -> 'Temporäres Add-on laden' -> $OUT/manifest.json"

if command -v zip >/dev/null 2>&1; then
  mkdir -p "$(dirname "$OUT")"
  (cd "$OUT" && zip -qr "$(dirname "$OUT")/office-buddy-firefox.xpi" .)
  echo "XPI (z. B. fuer AMO-Signierung): $(dirname "$OUT")/office-buddy-firefox.xpi"
else
  echo "(kein 'zip' gefunden — nur Verzeichnis gebaut, kein .xpi)"
fi
