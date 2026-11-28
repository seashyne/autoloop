# Publishing

Two packages are published to npm so plugin authors can install them:

| Package | What it is | Why it is public |
|---|---|---|
| `@autoloop/sdk-types` | types only, zero dependencies | plugin authors need the type surface, but not the (private) core |
| `@autoloop/sdk` | `defineNode()`, the node API and the `autoloop-plugin` CLI | the actual SDK plugin authors import |

The core (`@autoloop/core`), the backend and the editor stay private — they are the server side.

---

## One-time setup

```bash
npm login                 # or: npm login --auth-token <token>
npm whoami                # check the account
```

The npm account needs the `autoloop` scope (or a scope you own). For an org account, ask the
org owner to allow publishing, or publish under your own scope and change the package names.

---

## Publishing a release

```bash
# 1. bump the versions (sdk-types first — sdk depends on it)
npm version patch -w @autoloop/sdk-types
npm version patch -w @autoloop/sdk

# 2. build and check what would be uploaded
npm run build -w @autoloop/sdk-types
npm run build -w @autoloop/sdk
npm pack --dry-run -w @autoloop/sdk-types
npm pack --dry-run -w @autoloop/sdk

# 3. publish — types first, the SDK depends on them
npm run publish:types
npm run publish:sdk
```

`npm run publish:types` and `npm run publish:sdk` build the package and run
`npm publish --access public`.

### Order matters

`@autoloop/sdk` depends on `@autoloop/sdk-types@^0.1.0`. Publish the types first, wait until npm
has them (usually seconds), then publish the SDK — otherwise the SDK install will fail to resolve
its dependency.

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
