# Publishing

Four packages are published to npm:

| Package | What it is | Why it is public |
|---|---|---|
| `@autoloop/sdk-types` | types only, zero dependencies | plugin authors need the type surface, but not the (private) core |
| `@autoloop/sdk` | `defineNode()`, the node API and the `autoloop-plugin` CLI | the actual SDK plugin authors import |
| `@autoloop/plugin-hello` | an example plugin | the demo of the SDK — and the fixture the install check runs |
| `n8n-nodes-autoloop-hello` | the same plugin as an n8n community node | lets an autoloop node run inside a real n8n instance |

The core (`@autoloop/core`), the backend and the editor stay private — they are the server side.

They have to be published in that order: the SDK depends on the types, the example plugin depends
on the SDK, and the n8n package depends on both.

---

## One-time setup

```bash
npm login                 # browser login — npm now wants a passkey or security key
npm whoami                # check the account
```

The npm account needs the `autoloop` scope (or a scope you own). For an org account, ask the
org owner to allow publishing, or publish under your own scope and change the package names.

### Two-factor authentication (npm's current rule)

Since npm's 2025 policy change, **every publish needs a second factor**:

- npm no longer accepts new TOTP enrollments — 2FA is a **passkey or security key**
  (`https://www.npmjs.com/settings/<account>/tfa`)
- a granular access token only publishes when **"Bypass 2FA"** was ticked *at creation time*
- npm plans to remove bypass-2FA tokens for direct publishing around January 2027

### The three ways to publish

| Path | What you need | When |
|---|---|---|
| **Interactive** (recommended for a first release) | a terminal + a passkey | `npm login` then `npm publish` — npm opens the browser for the WebAuthn ceremony. Needs **npm CLI ≥ 12.2.1** and a real TTY; an agent shell has no TTY and cannot finish the ceremony |
| **Bypass-2FA token** | a granular token with bypass 2FA, scoped to *all* packages | CI or a machine without a passkey. Scoped per package it fails, because the package does not exist yet |
| **Trusted publishing (OIDC)** | a GitHub Actions workflow + npm package settings | releases from CI — no token at all. It cannot be configured for a package that does not exist yet, so the first release has to be interactive |

After the first release, set up trusted publishing per package
(`npmjs.com` → package → **Settings** → **Trusted Publisher** → GitHub Actions → repository
`seashyne/autoloop`, workflow `publish.yml`) and add the workflow to this repo. Then CI needs no
npm credentials at all.

---

## Publishing a release

```bash
# 0. make sure the CLI can do the browser ceremony (npm CLI >= 12.2.1)
npm install -g npm@latest
npm --version

# 1. bump the versions (sdk-types first — sdk depends on it)
npm version patch -w @autoloop/sdk-types
npm version patch -w @autoloop/sdk

# 2. build and check what would be uploaded
npm run build -w @autoloop/sdk-types
npm run build -w @autoloop/sdk
npm pack --dry-run -w @autoloop/sdk-types
npm pack --dry-run -w @autoloop/sdk

# 3. publish all four, in dependency order
npm run publish:all
```

`publish:all` runs `scripts/publish.sh`, which publishes the types, waits until the registry
serves them, then the SDK, waits again, then the example plugin and the n8n package.

### Order matters

`@autoloop/sdk` depends on `@autoloop/sdk-types@^0.1.0`, and `@autoloop/plugin-hello` depends on
`@autoloop/sdk`. Publish the types first, wait until npm has them (usually seconds), then the SDK
— otherwise the install of the next package fails to resolve its dependency.

### Verifying the round trip

```bash
node scripts/verify-npm-install.mjs
```

It installs `@autoloop/plugin-hello` from the registry into `plugins/`, reloads the backend, runs a
workflow that uses the node and asserts the output really came from the installed package. The
backend has to be running (`npm run start`).

For the n8n side:

```bash
npm run stage:n8n-node              # install the community package into an n8n user folder
N8N_URL=http://127.0.0.1:5680 npm run e2e:n8n
```

---

## Checklist before publishing

```bash
npm run typecheck --workspaces --if-present
npm run build
npm pack --dry-run -w @autoloop/sdk-types   # only dist/ + README
npm pack --dry-run -w @autoloop/sdk          # only dist/ + README
```

- `files` in both package.json files limits the tarball to `dist` and `README.md`
- `publishConfig.access` is `public`
- `prepublishOnly` builds the package, so a stale `dist` can never be published
- the version in `package.json` is the version npm will show

---

## For plugin authors

```bash
npm install @autoloop/sdk
```

```ts
import { defineNode } from '@autoloop/sdk';

export default defineNode({
  type: 'acme.greet',
  displayName: 'Greet',
  group: ['transform'],
  version: 1,
  description: 'Greets every incoming item',
  defaults: { name: 'Greet', color: '#16a085', icon: 'fa-solid-hand' },
  inputs: [{ type: 'main', displayName: '' }],
  outputs: [{ type: 'main', displayName: '' }],
  properties: [{ displayName: 'Greeting', name: 'greeting', type: 'string', default: 'Hello' }],

  async execute({ getInputData, getNodeParameter }) {
    const greeting = String(getNodeParameter('greeting', 'Hello'));
    const items = getInputData()[0] ?? [];
    return [items.map((item) => ({ json: { ...item.json, greeting: `${greeting}!` } }))];
  },
});
```

Types only:

```bash
npm install --save-dev @autoloop/sdk-types
```

---

## Publishing a plugin itself

A plugin is an ordinary npm package that ships an `autoloop-plugin.json`:

```json
{
  "name": "acme-tools",
  "version": "1.0.0",
  "type": "node",
  "entry": "index.js",
  "files": ["autoloop-plugin.json", "index.js", "dist"]
}
```

Users then install it into their plugin folder:

```bash
npm install acme-tools --prefix plugins/
```

The loader scans `plugins/node_modules` as well, so the node type shows up after
`POST /api/plugins/reload` — no copy-pasting of files.

Sandbox plugins (`type: "sandbox"`) need no npm dependencies at all: they are a single JavaScript
file that runs inside the Coral MicroVM.

---

## Release checklist

- [ ] `npm run typecheck --workspaces --if-present` is clean
- [ ] `npm run build` succeeds
- [ ] `npm pack --dry-run` shows only `dist` and `README.md`
- [ ] versions bumped in `packages/sdk-types/package.json` and `packages/sdk/package.json`
- [ ] types published before the SDK
- [ ] `npm view @autoloop/sdk versions` shows the new version
- [ ] a test plugin installs from npm and loads in the editor
- [ ] `node scripts/verify-npm-install.mjs` passes
- [ ] `N8N_URL=... npm run e2e:n8n` passes
