/**
 * Copy the engine's standalone runtime template into the plugin package.
 *
 * Generation writes this file into every project it produces, so an installed
 * package must carry its own copy: a bundled caller cannot resolve the template
 * beside the engine source it was built from.
 */
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = join(here, '..', '..', '..', 'src', 'runtime', 'app-server.ts')
const target = join(here, '..', 'runtime', 'app-server.ts')

mkdirSync(dirname(target), { recursive: true })
copyFileSync(source, target)
console.log(`[assembly-workbench] runtime template -> ${target}`)
