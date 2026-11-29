#!/usr/bin/env bash
# pack-extensions.sh — erzeugt die Download-Pakete der Extension fuer die Webseite
# (werden nach server/web/download/ gebaut und vom Server unter /download/ ausgeliefert):
#   office-buddy-chrome.zip   Chrome/Edge: entpackt laden (manifest.json)
#   office-buddy-firefox.xpi  Firefox: manifest.firefox.json als manifest.json
# Voraussetzung: zip (CI-Runner haben zip; lokal: apt/brew install zip)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/server/web/download"

command -v zip >/dev/null 2>&1 || { echo "ERROR: 'zip' fehlt (z. B. apt install zip / brew install zip)"; exit 1; }

rm -rf "$OUT"
mkdir -p "$OUT"

# Chrome/Edge: alles ausser manifest.firefox.json
TMPC="$OUT/.chrome-tmp"
mkdir -p "$TMPC"
cp -r "$ROOT/extension/." "$TMPC/"
rm -f "$TMPC/manifest.firefox.json"
(cd "$TMPC" && zip -qr "$OUT/office-buddy-chrome.zip" .)
rm -rf "$TMPC"

# Firefox: manifest.firefox.json -> manifest.json
TMPF="$OUT/.firefox-tmp"
mkdir -p "$TMPF"
cp -r "$ROOT/extension/." "$TMPF/"
mv "$TMPF/manifest.firefox.json" "$TMPF/manifest.json"
(cd "$TMPF" && zip -qr "$OUT/office-buddy-firefox.xpi" .)
rm -rf "$TMPF"

# Gemeinsamer Pixel-Renderer fürs Web-Dashboard (einzige Quelle: extension/ui/render.js)
mkdir -p "$ROOT/server/web/vendor"
cp "$ROOT/extension/ui/render.js" "$ROOT/server/web/vendor/render.js"

echo "Extension-Pakete gebaut in $OUT:"
ls -la "$OUT"
echo "Renderer fürs Web-Dashboard: server/web/vendor/render.js"
