/**
 * App Studio assembly workbench, host half.
 *
 * Contributes to the running DeepSeekHarness:
 *   - three model-visible tools the current Session calls to inspect the module
 *     catalogue, assemble a blueprint, and generate an application
 *     (`app_studio_modules`, `app_studio_assemble`, `app_studio_generate`);
 *   - JSON data routes under `/app-studio/api` the workbench tab reads module,
 *     blueprint, assembly-plan, and generated-app data through.
 *
 * The workbench owns no Agent, no Session, and no model route: every AI action is
 * a prompt the browser half submits into the Session its tab is mounted in, and
 * these tools are how that Session answers. Starting a generated application is
 * the Session's own command tools' work, never a process this plugin spawns.
 *
 * Generated projects live under `~/.dsh/app-studio`; `DSH_APP_STUDIO_HOME` and
 * `DSH_APP_STUDIO_OUT` relocate them, and nothing here writes inside the
 * installed package or its build output.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { HarnessError } from '@deepseek-ai/dsh-llm';
import { Studio } from '../../../src/studio.ts';
import { contractManagementBlueprint, crmBlueprint } from '../../../src/blueprint/blueprint.ts';
import type { Blueprint, BlueprintEntity, BlueprintOperation, BlueprintPage } from '../../../src/blueprint/blueprint.ts';
import { isStudioError } from '../../../src/core/errors.ts';
import type { AssemblyPlan } from '../../../src/assembly/assembly-engine.ts';
import type { ModuleManifest } from '../../../src/core/types.ts';
import { jsonBody, log, query, route, sendJson } from '../../shared/host-http.ts';

export const name = 'assembly-workbench';
export const inject = ['tools', 'webServer'];

// User data lives under the harness home; nothing this plugin writes touches the
// installed package directory or the build output beside it.
const studioRoot = process.env.DSH_APP_STUDIO_HOME ?? join(homedir(), '.dsh', 'app-studio');
const outDir = process.env.DSH_APP_STUDIO_OUT ?? join(studioRoot, 'generated-apps');

const BASE = '/app-studio';
const API = {
  blueprints: `${BASE}/api/blueprints`,
  modules: `${BASE}/api/modules`,
  assemble: `${BASE}/api/assemble`,
  generate: `${BASE}/api/generate`,
  apps: `${BASE}/api/apps`,
} as const;

/** Blueprint assembled when a caller names none. */
const DEFAULT_BLUEPRINT = 'contract-management';

const BLUEPRINTS: Record<string, () => Blueprint> = {
  'contract-management': contractManagementBlueprint,
  crm: crmBlueprint,
};

let studio: Studio | undefined;
function getStudio(): Studio {
  if (!studio) {
    studio = new Studio({ rootDir: studioRoot });
    studio.seedCatalog();
  }
  return studio;
}

/**
 * Re-raise one studio failure as the harness's typed failure, so a tool call and a
 * data route both report a stable code instead of a bare Error.
 * @param error - the caught failure.
 * @returns the harness failure to throw.
 */
function asHarnessError(error: unknown): HarnessError {
  if (error instanceof HarnessError) return error;
  if (isStudioError(error)) return new HarnessError(error.message, error.code, { cause: error });
  return new HarnessError(error instanceof Error ? error.message : String(error), 'APP_STUDIO_FAILED', { cause: error });
}

function capabilitiesOf(m: ModuleManifest): string[] {
  const caps = (m.tags ?? []).filter((t) => t.startsWith('cap:')).map((t) => t.slice(4));
  return [...new Set([m.module.id, ...caps])];
}

function moduleView(record: { manifest: ModuleManifest; registeredAt: string }): Record<string, unknown> {
  const m = record.manifest;
  return {
    id: m.module.id, name: m.module.name, version: m.module.version, kind: m.module.kind,
    description: m.module.description, scope: m.scope, tags: m.tags ?? [],
    capabilities: capabilitiesOf(m),
    dependencies: m.dependencies.map((d) => ({ moduleId: d.moduleId, range: d.range, optional: !!d.optional })),
    runtime: m.runtime, data: m.data, license: m.license, integrity: m.integrity,
    verified: m.source.runtimeVerified, tests: m.tests, registeredAt: record.registeredAt,
  };
}

function graphOf(plan: AssemblyPlan): { nodes: Array<Record<string, unknown>>; edges: Array<{ from: string; to: string }> } {
  const byId = new Map<string, ModuleManifest>();
  for (const r of getStudio().registry.list()) byId.set(r.manifest.module.id, r.manifest);
  const order = plan.resolution.order;
  const layer = new Map(order.map((id, i) => [id, i]));
  const nodes = order.map((id) => {
    const m = byId.get(id);
    return { id, version: m?.module.version ?? '', kind: m?.module.kind ?? '', layer: layer.get(id) ?? 0, verified: m?.source.runtimeVerified ?? false };
  });
  const edges: Array<{ from: string; to: string }> = [];
  for (const id of order) for (const dep of byId.get(id)?.dependencies ?? []) {
    if (order.includes(dep.moduleId)) edges.push({ from: id, to: dep.moduleId });
  }
  return { nodes, edges };
}

function planView(plan: AssemblyPlan): Record<string, unknown> {
  return {
    blueprint: plan.blueprintName, matched: plan.matched,
    missing: plan.missing.map((m) => ({ capability: m.capability, operations: m.operations, suggestion: m.suggestion })),
    order: plan.resolution.order, warnings: plan.warnings, entityOwners: plan.entityOwners,
    lockfile: plan.resolution.lockfile, graph: graphOf(plan),
  };
}

/** Generated application projects on disk, as the panel lists them. */
function appsView(): Array<Record<string, unknown>> {
  const apps: Array<Record<string, unknown>> = [];
  if (!existsSync(outDir)) return apps;
  for (const name of readdirSync(outDir)) {
    const manifestPath = join(outDir, name, 'app.manifest.json');
    if (!existsSync(manifestPath)) continue;
    let meta: Record<string, unknown>;
    try { meta = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>; }
    catch (error) { log('warn', 'apps', `unreadable manifest in ${name}: ${(error as Error).message}`); continue; }
    apps.push({ name, dir: join(outDir, name), app: str(meta.name, name), modules: asArray(meta.assembledModules).map(moduleLabel).filter((label) => label !== '') });
  }
  return apps;
}

function blueprintSummary(id: string, bp: Blueprint): Record<string, unknown> {
  return {
    id, name: bp.name, domain: bp.domain, roles: bp.roles,
    entities: bp.entities.map((e) => e.name),
    operations: bp.operations.map((o) => ({ id: o.id, capability: o.capability, verb: o.verb })),
    pages: bp.pages.map((p) => ({ id: p.id, name: p.name, pattern: p.pattern })),
    workflows: bp.workflows.map((w) => w.name), version: bp.version,
  };
}

/** Allowed operation verbs, page patterns and field types for blueprint coercion. */
const VERBS = new Set(['create', 'read', 'update', 'delete', 'list', 'custom']);
const PATTERNS = new Set(['list', 'detail', 'create-form', 'edit-form', 'dashboard', 'approval', 'custom']);
const FIELD_TYPES = new Set(['string', 'number', 'boolean', 'date', 'enum', 'reference', 'file']);

function str(v: unknown, fallback = ''): string { return typeof v === 'string' ? v : fallback; }
function asArray(v: unknown): unknown[] { return Array.isArray(v) ? v : []; }

/**
 * One `moduleId@version` label from an application manifest's assembled-module
 * entry; an entry this cannot read contributes nothing.
 * @param entry - one `assembledModules` member of a generated application's manifest.
 * @returns the label, or an empty string when the entry names no module.
 */
function moduleLabel(entry: unknown): string {
  if (typeof entry === 'string') return entry;
  if (typeof entry !== 'object' || entry === null) return '';
  const record = entry as Record<string, unknown>;
  const id = str(record.moduleId);
  if (id === '') return '';
  const version = str(record.version);
  return version === '' ? id : `${id}@${version}`;
}
function fieldType(v: unknown): BlueprintEntity['fields'][number]['type'] { return (FIELD_TYPES.has(str(v)) ? str(v) : 'string') as BlueprintEntity['fields'][number]['type']; }

/**
 * Coerce an untrusted object (model JSON or a posted blueprint) into a
 * structurally valid Blueprint so the deterministic engine runs on sound input.
 * Model choices keep provenance `ai-recommended`.
 */
function normalizeBlueprint(parsed: Record<string, unknown>): Blueprint {
  const name = str(parsed.name).replace(/\s+/g, '-') || 'ai-app';
  const roles = [...new Set(asArray(parsed.roles).map((r) => str(r)).filter(Boolean))];
  if (roles.length === 0) roles.push('user');
  const entities: BlueprintEntity[] = [];
  const seenEntities = new Set<string>();
  const addEntity = (n: string): void => { if (n && !seenEntities.has(n)) { seenEntities.add(n); entities.push({ name: n, provenance: 'ai-recommended', fields: [{ name: 'id', type: 'string' }] }); } };
  for (const raw of asArray(parsed.entities)) {
    const o = raw as Record<string, unknown>;
    const n = str(o?.name);
    if (!n || seenEntities.has(n)) continue;
    seenEntities.add(n);
    const fields = asArray(o?.fields).map((f) => {
      const fo = f as Record<string, unknown>;
      const type = fieldType(fo?.type);
      return { name: str(fo?.name, 'field') || 'field', type, ...(fo?.required === true ? { required: true } : {}), ...(type === 'enum' ? { enumValues: asArray(fo?.enumValues).map(String) } : {}), ...(str(fo?.references) ? { references: str(fo?.references) } : {}) };
    });
    entities.push({ name: n, provenance: 'ai-recommended', fields: fields.length > 0 ? fields : [{ name: 'id', type: 'string' }] });
  }
  const opVerb = (v: unknown): BlueprintOperation['verb'] => (VERBS.has(str(v)) ? str(v) : 'custom') as BlueprintOperation['verb'];
  const operations: BlueprintOperation[] = [];
  const seenOps = new Set<string>();
  for (const raw of asArray(parsed.operations)) {
    const o = raw as Record<string, unknown>;
    let id = str(o?.id) || `${str(o?.entity, 'record').toLowerCase()}.${str(o?.verb, 'custom')}`;
    if (seenOps.has(id)) continue;
    seenOps.add(id);
    const entity = str(o?.entity) || entities[0]?.name || 'Record';
    addEntity(entity);
    operations.push({ id, name: str(o?.name, id) || id, entity, verb: opVerb(o?.verb), capability: str(o?.capability, id) || id, provenance: 'ai-recommended' });
  }
  if (operations.length === 0) {
    const base = entities[0]?.name ?? 'Record';
    addEntity(base);
    for (const verb of ['create', 'list'] as const) operations.push({ id: `${base.toLowerCase()}.${verb}`, name: `${verb} ${base}`, entity: base, verb, capability: `${base.toLowerCase()}.${verb}`, provenance: 'ai-recommended' });
  }
  const pagePattern = (v: unknown): BlueprintPage['pattern'] => (PATTERNS.has(str(v)) ? str(v) : 'list') as BlueprintPage['pattern'];
  const pages: BlueprintPage[] = [];
  const seenPages = new Set<string>();
  for (const raw of asArray(parsed.pages)) {
    const p = raw as Record<string, unknown>;
    const id = str(p?.id) || `page.${pages.length + 1}`;
    if (seenPages.has(id)) continue;
    seenPages.add(id);
    const ops = asArray(p?.operations).map(String).filter((x) => seenOps.has(x));
    pages.push({ id, name: str(p?.name, id) || id, pattern: pagePattern(p?.pattern), entity: seenEntities.has(str(p?.entity)) ? str(p?.entity) : (entities[0]?.name ?? 'Record'), operations: ops });
  }
  const relations = asArray(parsed.relations).map((r) => r as Record<string, unknown>)
    .filter((r) => seenEntities.has(str(r?.from)) && seenEntities.has(str(r?.to)))
    .map((r) => ({ from: str(r?.from), to: str(r?.to), cardinality: (str(r?.cardinality) === 'one-to-one' || str(r?.cardinality) === 'many-to-many' ? str(r?.cardinality) : 'one-to-many') as Blueprint['relations'][number]['cardinality'] }));
  const permissions = asArray(parsed.permissions).map((x) => x as Record<string, unknown>)
    .filter((x) => roles.includes(str(x?.role)) && seenOps.has(str(x?.operationId)))
    .map((x) => ({ role: str(x?.role), operationId: str(x?.operationId) }));
  const workflows = asArray(parsed.workflows).map((w) => w as Record<string, unknown>).map((w, i) => ({
    id: str(w?.id) || `wf.${i + 1}`,
    name: str(w?.name, 'Workflow') || 'Workflow',
    steps: asArray(w?.steps).map((s) => s as Record<string, unknown>).filter((s) => seenOps.has(str(s?.operationId))).map((s) => ({ operationId: str(s?.operationId), ...(s?.approval === true ? { approval: true } : {}) })),
  })).filter((w) => w.steps.length > 0);
  const acceptance = asArray(parsed.acceptanceCriteria).map(String).filter(Boolean);
  return {
    schemaVersion: '1.0.0', name, domain: str(parsed.domain, 'general') || 'general', roles,
    entities, relations, operations, pages, permissions, workflows,
    integrations: [], nonFunctional: { dataIsolation: 'per-project' }, deployment: 'docker-compose',
    acceptanceCriteria: acceptance.length > 0 ? acceptance : ['runs without Cordis/Harness'], version: '1.0.0',
  };
}

/**
 * Resolve one blueprint from text: a preset id, or Blueprint JSON the
 * deterministic engine can coerce. Anything else is a caller error.
 * @param raw - preset id or JSON text.
 * @returns the blueprint to assemble.
 * @throws HarnessError `INVALID_BLUEPRINT` when `raw` is neither.
 */
function blueprintOf(raw: string): Blueprint {
  const preset = BLUEPRINTS[raw];
  if (preset !== undefined) return preset();
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch (error) {
    throw new HarnessError(
      `blueprint "${raw}" is neither a preset id (${Object.keys(BLUEPRINTS).join(', ')}) nor JSON: ${(error as Error).message}`,
      'INVALID_BLUEPRINT',
      { cause: error },
    );
  }
  return blueprintFromValue(parsed);
}

/**
 * Resolve one blueprint from an untrusted value a route body or a tool argument
 * carried: absent, a preset id, Blueprint JSON text, or an already-parsed object.
 * @param value - the blueprint field, however it arrived.
 * @param fallback - the preset id to use when the field is absent.
 * @returns the blueprint to assemble.
 * @throws HarnessError `INVALID_BLUEPRINT` when the value is not a blueprint.
 */
function resolveBlueprint(value: unknown, fallback: string): Blueprint {
  if (value === undefined || value === null) return blueprintOf(fallback);
  if (typeof value === 'string') return blueprintOf(value);
  return blueprintFromValue(value);
}

/**
 * Coerce one already-parsed blueprint value.
 * @param value - the parsed value.
 * @returns the blueprint to assemble.
 * @throws HarnessError `INVALID_BLUEPRINT` when the value is not a JSON object.
 */
function blueprintFromValue(value: unknown): Blueprint {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HarnessError('blueprint JSON must be an object', 'INVALID_BLUEPRINT');
  }
  return normalizeBlueprint(value as Record<string, unknown>);
}

/**
 * The standalone runtime template generation copies into every project.
 *
 * An installed package carries its own copy beside `lib/`; a repository checkout
 * resolves it from the engine source instead. `DSH_APP_STUDIO_RUNTIME` names it
 * outright.
 * @returns the template path to copy.
 * @throws HarnessError `RUNTIME_TEMPLATE_NOT_FOUND` when no candidate exists.
 */
function runtimeTemplatePath(): string {
  const named = process.env.DSH_APP_STUDIO_RUNTIME;
  if (named !== undefined && named !== '') return named;
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', 'runtime', 'app-server.ts'),
    join(here, '..', '..', '..', 'src', 'runtime', 'app-server.ts'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found !== undefined) return found;
  throw new HarnessError(
    `runtime template not found; looked in ${candidates.join(', ')} — name it with DSH_APP_STUDIO_RUNTIME`,
    'RUNTIME_TEMPLATE_NOT_FOUND',
  );
}

/**
 * Assemble one blueprint, reporting a studio failure as the harness's typed failure.
 * @param blueprint - the blueprint to assemble.
 * @returns the assembly plan.
 */
function assemblePlan(blueprint: Blueprint): AssemblyPlan {
  try { return getStudio().assemble(blueprint, `assembly-workbench-${blueprint.name}`); }
  catch (error) { throw asHarnessError(error); }
}

/** One generated application project, as the generator reports it. */
type GeneratedApp = ReturnType<Studio['generate']>;

/**
 * Assemble one blueprint and generate its application project.
 * @param blueprint - the blueprint to assemble and generate.
 * @returns the plan and the generated project.
 */
function generateApp(blueprint: Blueprint): { plan: AssemblyPlan; app: GeneratedApp } {
  const runtimeTemplate = runtimeTemplatePath();
  const plan = assemblePlan(blueprint);
  try { return { plan, app: getStudio().generate(plan, blueprint, { outDir, runtimeTemplate }) }; }
  catch (error) { throw asHarnessError(error); }
}

/** The model-visible tools the current Session drives App Studio with. */
function workbenchTools(): Array<ReturnType<typeof defineTool>> {
  const blueprintParam = {
    type: 'string' as const,
    description: `Preset id (${Object.keys(BLUEPRINTS).join(' | ')}) or Blueprint JSON as a string. Defaults to ${DEFAULT_BLUEPRINT}.`,
  };
  const modules = defineTool({
    name: 'app_studio_modules',
    description: "List App Studio's atomic capability modules: id, version, kind, and whether each is runtime-verified.",
    parameters: { text: { type: 'string', description: 'Filter term matched against module id, name, description, and tags.' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      const records = getStudio().registry.search(args.text === undefined || args.text === '' ? {} : { text: args.text });
      if (records.length === 0) return 'No modules matched.';
      return records.map((r) => `${r.manifest.module.id}@${r.manifest.module.version} [${r.manifest.module.kind}] verified=${r.manifest.source.runtimeVerified}`).join('\n');
    },
  });
  const assemble = defineTool({
    name: 'app_studio_assemble',
    description: "Assemble an application blueprint with App Studio's deterministic engine. Returns the matched modules, the missing capabilities, the assembly order, and any warnings.",
    parameters: { blueprint: blueprintParam },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      const plan = assemblePlan(resolveBlueprint(args.blueprint, DEFAULT_BLUEPRINT));
      return [
        `blueprint: ${plan.blueprintName}`,
        `matched: ${plan.matched.length}`,
        `missing: ${plan.missing.length > 0 ? plan.missing.map((m) => m.capability).join(', ') : 'none'}`,
        `order: ${plan.resolution.order.join(' -> ')}`,
        `warnings: ${plan.warnings.length > 0 ? plan.warnings.join('; ') : 'none'}`,
      ].join('\n');
    },
  });
  const generate = defineTool({
    name: 'app_studio_generate',
    description: 'Assemble an application blueprint and generate a standalone application project on disk. Returns the project directory, its route count, and its file count.',
    parameters: { blueprint: blueprintParam },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      const { app } = generateApp(resolveBlueprint(args.blueprint, DEFAULT_BLUEPRINT));
      return `Generated ${app.dir} (routes ${app.routeCount}, files ${app.files.length})`;
    },
  });
  return [modules, assemble, generate];
}

/** One data route this plugin contributes: the path the panel calls and its handler. */
interface DataRoute {
  readonly path: string;
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

/**
 * Every data route the workbench tab reads: the module catalogue, the blueprint
 * presets, one assembly plan per blueprint, and the generated projects on disk.
 * @returns the routes, in registration order.
 */
function dataRoutes(): DataRoute[] {
  return [
    {
      path: API.blueprints,
      handler: (_req, res) => { sendJson(res, 200, Object.entries(BLUEPRINTS).map(([id, make]) => blueprintSummary(id, make()))); },
    },
    {
      path: API.modules,
      handler: (_req, res) => { sendJson(res, 200, getStudio().registry.list().map(moduleView)); },
    },
    {
      path: API.assemble,
      handler: (req, res) => {
        const bp = blueprintOf(query(req, 'blueprint') ?? DEFAULT_BLUEPRINT);
        const plan = assemblePlan(bp);
        log('info', 'studio', `assembled '${bp.name}' (${plan.matched.length} matched, ${plan.missing.length} missing)`);
        sendJson(res, 200, planView(plan));
      },
    },
    {
      path: API.generate,
      handler: async (req, res) => {
        const body = req.method === 'POST' ? await jsonBody(req) : {};
        const bp = resolveBlueprint(body.blueprint, query(req, 'blueprint') ?? DEFAULT_BLUEPRINT);
        const { plan, app } = generateApp(bp);
        log('info', 'studio', `generated '${app.dir}' (${app.files.length} files)`);
        sendJson(res, 200, { name: bp.name, dir: app.dir, routeCount: app.routeCount, fileCount: app.files.length, order: plan.resolution.order });
      },
    },
    {
      path: API.apps,
      handler: (_req, res) => { sendJson(res, 200, appsView()); },
    },
  ];
}

export function apply(ctx: Context): void {
  for (const tool of workbenchTools()) ctx.tools.register(tool);
  for (const entry of dataRoutes()) {
    ctx.effect(
      () => ctx.webServer.register({ kind: 'exact', auth: 'anonymous', path: entry.path, handler: route(entry.handler) }),
      `app-studio: ${entry.path}`,
    );
  }
  log('info', 'studio', `data routes ready under ${BASE}/api`);
}
