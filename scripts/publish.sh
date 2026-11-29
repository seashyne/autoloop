#!/usr/bin/env bash
#
# Publishes the public autoloop packages to npm — in the right order.
#
#   1. @autoloop/sdk-types   (the types — must exist before the SDK)
#   2. @autoloop/sdk         (depends on the types)
#   3. @autoloop/plugin-hello (a published example plugin)
#   4. n8n-nodes-autoloop-hello (the same plugin as an n8n community node)
#
# Usage:
#   npm run publish:all
#
# Requires an npm login on this machine:
#   npm config set //registry.npmjs.org/:_authToken <TOKEN>

set -euo pipefail

cd "$(dirname "$0")/.."

# Waits until the registry serves a package, so the next publish can resolve it.
wait_for_registry() {
  local package="$1"
  for _ in $(seq 1 30); do
    if npm view "$package" version >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  echo "✗ $package is not served by the registry yet" >&2
  return 1
}

# Publishes a package unless its version is already on the registry — the
# script can then be re-run after a failed publish without hitting
# "cannot publish over the same version".
publish_package() {
  local directory="$1"
  local name version published

  name=$(node -p "require('./$directory/package.json').name")
  version=$(node -p "require('./$directory/package.json').version")
  published=$(npm view "$name" version 2>/dev/null || true)

  if [ "$published" = "$version" ]; then
    echo "▸ $name@$version is already published — skipping"
    return 0
  fi

  echo "▸ publishing $name@$version"
  (cd "$directory" && npm publish --access public)
}

echo "▸ npm account"
npm whoami

echo
echo "▸ building"
npm run build -w @autoloop/sdk-types
npm run build -w @autoloop/sdk

echo
echo "▸ publishing @autoloop/sdk-types"
publish_package packages/sdk-types

echo
echo "▸ waiting for the registry to serve @autoloop/sdk-types"
wait_for_registry @autoloop/sdk-types
npm view @autoloop/sdk-types version

echo
echo "▸ publishing @autoloop/sdk"
publish_package packages/sdk

echo
echo "▸ waiting for the registry to serve @autoloop/sdk"
wait_for_registry @autoloop/sdk
npm view @autoloop/sdk version

echo
echo "▸ publishing @autoloop/plugin-hello"
publish_package packages/plugin-hello
npm view @autoloop/plugin-hello version

echo
echo "▸ publishing n8n-nodes-autoloop-hello"
publish_package packages/n8n-nodes-autoloop-hello
npm view n8n-nodes-autoloop-hello version

echo
echo "✔ published — now run: node scripts/verify-npm-install.mjs"
