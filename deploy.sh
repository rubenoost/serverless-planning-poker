#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

if [ ! -d node_modules ]; then
  echo "Installing dependencies…"
  npm ci
fi

npm run build

if [ ! -s dist/index.html ]; then
  echo "Build did not produce dist/index.html." >&2
  exit 1
fi

echo "Deploying to Cloudflare (planning.oost.io)…"
npx --no-install wrangler deploy

echo "Live at https://planning.oost.io"