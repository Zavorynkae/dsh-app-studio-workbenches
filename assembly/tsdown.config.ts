import { clientBundle } from '../../../packages/client/tsdown.client.ts';

/**
 * Build the workbench with the harness's own `clientBundle` preset — the same
 * tooling that produces every DSH browser-half bundle. Imported by relative
 * path from this repository checkout rather than a sibling clone.
 *
 * Without DSH_BUILD_FACE the preset reads sources directly and emits:
 *   - `lib/index.js`  — the Node/host half (ESM; peers stay external, engine inlined);
 *   - `lib/client.js` — the browser half as a `window.__ModuleLoader__.load({ id, factory })`
 *     CJS factory that resolves React and `@deepseek-ai/*` through the loader's module table.
 */
export default clientBundle(import.meta.dirname, ['src/index.ts']);
