#!/usr/bin/env bash
# Scaffold a standalone toon-pov-3d project directory from the pre-built engine kit.
# Usage: ./scripts/scaffold.sh <target-dir>
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <target-dir>" >&2
  exit 1
fi

TARGET="$1"
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
KIT="$SKILL_DIR/kit"

if [[ -d "$TARGET/app/src/engine" ]]; then
  echo "Engine kit already exists in $TARGET/app/src/engine — refusing to overwrite." >&2
  exit 1
fi

mkdir -p "$TARGET"
cp -rn "$KIT/"* "$TARGET/"

if [[ ! -d "$TARGET/app/node_modules/three" ]]; then
  echo "Installing Three.js in $TARGET/app..."
  (cd "$TARGET/app" && npm install --no-audit --no-fund)
fi

echo "Scaffolded toon-pov-3d kit in: $TARGET"
echo "Quick verify:"
echo "  cd $TARGET && python3 tools/lint_scene.py --app app"
echo "  cd $TARGET/app && python3 capture.py --out ../look --t 0.8 2.2 3.8 --size 540x960 --ss 1.0 --sheet ../look/sheet.jpg --cols 3"
