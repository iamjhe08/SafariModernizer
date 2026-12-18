#!/bin/sh
# Full build: page scripts (web/) -> headers -> tweak packages (tweak/packages).
# Needs Node.js 18+, Python 3, and Theos with an arm64e-capable toolchain.
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"

# Preflight: the page scripts need Node.js 18+ and npm; the headers need Python 3.
missing=""
for t in node npm python3; do command -v $t >/dev/null 2>&1 || missing="$missing $t"; done
if [ -n "$missing" ]; then
  echo "Missing:$missing"
  echo "Install them once inside WSL (Ubuntu), then run the build again:"
  echo "  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -"
  echo "  sudo apt-get install -y nodejs python3"
  exit 1
fi
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 18 ]; then echo "Node.js $NODE_MAJOR is too old, need 18 or newer (see the commands above)."; exit 1; fi

cd "$ROOT/web"
[ -d node_modules ] || npm ci
npm run build
npm test
cd "$ROOT/tweak"
python3 embed.py ../web/polyfill.min.js polyfill.h polyfill_js
python3 embed.py ../web/polyfill16.min.js polyfill16.h polyfill16_js
python3 embed.py ../web/smfix.min.js smfix.h smfix_js
./build-all.sh
