#!/usr/bin/env bash
#
# Publishes the public autoloop packages to npm — in the right order.
#
#   1. @autoloop/sdk-types   (the types — must exist before the SDK)
#   2. @autoloop/sdk         (depends on the types)
#   3. @autoloop/plugin-hello (a published example plugin)
#
# Usage:
#   npm run publish:all
#
# Requires an npm login on this machine:
#   npm config set //registry.npmjs.org/:_authToken <TOKEN>

set -euo pipefail

cd "$(dirname "$0")/.."

echo "▸ npm account"
npm whoami

echo
echo "▸ building"
npm run build -w @autoloop/sdk-types
npm run build -w @autoloop/sdk

echo
echo "▸ publishing @autoloop/sdk-types"
npm publish -w @autoloop/sdk-types --access public

echo
echo "▸ waiting for the registry to serve @autoloop/sdk-types"
for _ in $(seq 1 30); do
  if npm view @autoloop/sdk-types version >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
npm view @autoloop/sdk-types version

echo
echo "▸ publishing @autoloop/sdk"
npm publish -w @autoloop/sdk --access public
npm view @autoloop/sdk version

echo
echo "▸ publishing @autoloop/plugin-hello"
npm publish -w @autoloop/plugin-hello --access public
npm view @autoloop/plugin-hello version

echo
echo "✔ published — now run: node scripts/verify-npm-install.mjs"
