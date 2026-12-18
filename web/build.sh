#!/usr/bin/env bash
# Builds the browser version into _site/ (what GitHub Pages serves).
# Preview locally:  ./web/build.sh && python3 -m http.server -d _site 8080
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf _site && mkdir -p _site
cp web/index.html web/style.css web/app.js web/preview.png _site/
GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o _site/sudoku.wasm ./cmd/web
# wasm_exec.js must match the Go version used to compile (lib/wasm since Go 1.24, misc/wasm before).
GOROOT="$(go env GOROOT)"
cp "$GOROOT/lib/wasm/wasm_exec.js" _site/ 2>/dev/null || cp "$GOROOT/misc/wasm/wasm_exec.js" _site/
touch _site/.nojekyll
echo "Built _site/ ($(du -h _site/sudoku.wasm | cut -f1) wasm)"
