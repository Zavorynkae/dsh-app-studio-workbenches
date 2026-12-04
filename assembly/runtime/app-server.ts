/**
 * Standalone Application Runtime.
 *
 * This file is copied verbatim into every generated application and runs on
 * plain Node builtins (`node:http`, `node:fs`, `node:crypto`) with zero npm or
 * Harness/Cordis dependencies. It reads `app.manifest.json` produced by the
 * assembly engine and serves the assembled capability operations. Keeping the
 * runtime free of any platform import is what makes the T20 independence test
 * meaningful: stop the Studio, Harness and every LLM, and this still boots.
 */
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = process.env.APP_ROOT ?? here;
const manifest = JSON.parse(readFileSync(join(appRoot, 'app.manifest.json'), 'utf8'));
const dataDir = join(appRoot, 'data');
const filesDir = join(appRoot, 'data', 'files');
const storePath = join(dataDir, 'store.json');
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
if (!existsSync(filesDir)) mkdirSync(filesDir, { recursive: true });

/** Persistent entity tables, loaded once and flushed on every mutation. */
const store = load();

function load() {
  if (existsSync(storePath)) return JSON.parse(readFileSync(storePath, 'utf8'));
  const initial = {};
  for (const entity of manifest.entities ?? []) initial[entity.name] = [];
  for (const user of manifest.seedUsers ?? []) (initial['User'] ??= []).push(user);
  return initial;
}

function persist() {
  writeFileSync(storePath, JSON.stringify(store, null, 2), 'utf8');
}

const tokens = new Map(); // token -> { userId, role, username }

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 5_000_000) req.destroy();
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve({});
      }
    });
  });
}

function authed(req) {
  const header = req.headers['authorization'] ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  return tokens.get(token) ?? null;
}

const routeTable = new Map();
for (const operation of manifest.operations) {
  routeTable.set(`${operation.method} ${operation.path}`, operation);
}

export function createAppRuntime() {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;

    if (path === '/healthz') return send(res, 200, { status: 'ok', app: manifest.name, uptimeSec: Math.round(process.uptime()) });
    if (path === '/readyz') return send(res, 200, { ready: true, modules: (manifest.assembledModules ?? []).length });
    if (req.method === 'POST' && path === '/auth/login') {
      const body = await readBody(req);
      const user = (store['User'] ?? []).find((u) => u.username === body.username);
      if (!user) return send(res, 401, { error: 'invalid_credentials' });
      const token = createHash('sha256').update(randomUUID()).digest('hex');
      tokens.set(token, { userId: user.id, role: user.role, username: user.username });
      return send(res, 200, { token, role: user.role });
    }

    const operation = routeTable.get(`${req.method} ${path}`) ?? matchParam(req.method, path);
    if (!operation) return send(res, 404, { error: 'not_found' });
    const params = operation._params ?? {};

    if (operation.requiresAuth !== false) {
      const session = authed(req);
      if (!session) return send(res, 401, { error: 'unauthorized' });
      if (operation.roles && operation.roles.length > 0 && !operation.roles.includes(session.role)) {
        return send(res, 403, { error: 'forbidden', need: operation.roles, have: session.role });
      }
      req._session = session;
    }

    try {
      const body = req.method === 'GET' ? {} : await readBody(req);
      const result = dispatch(operation, { params, body, session: req._session });
      return send(res, result.status ?? 200, result.body);
    } catch (error) {
      return send(res, 500, { error: 'internal', detail: String(error) });
    }
  });
}

function matchParam(method, path) {
  for (const [key, operation] of routeTable) {
    if (!key.startsWith(method + ' ') || !key.includes(':')) continue;
    const pattern = key.slice(method.length + 1);
    const segs = pattern.split('/');
    const given = path.split('/');
    if (segs.length !== given.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].startsWith(':')) params[segs[i].slice(1)] = decodeURIComponent(given[i]);
      else if (segs[i] !== given[i]) { ok = false; break; }
    }
    if (ok) return { ...operation, _params: params };
  }
  return null;
}

function dispatch(operation, ctx) {
  const cap = operation.capability;
  const entity = operation.entity;
  if (cap.endsWith('.create')) return create(entity, ctx.body);
  if (cap.endsWith('.list')) return { body: store[entity] ?? [] };
  if (cap.endsWith('.get') || cap.endsWith('.detail')) {
    const found = (store[entity] ?? []).find((row) => row.id === ctx.params.id);
    return found ? { body: found } : { status: 404, body: { error: 'not_found' } };
  }
  if (cap.endsWith('.update')) return update(entity, ctx.params.id, ctx.body);
  if (cap.endsWith('.delete')) {
    const before = (store[entity] ?? []).length;
    store[entity] = (store[entity] ?? []).filter((row) => row.id !== ctx.params.id);
    persist();
    return { body: { deleted: before - store[entity].length } };
  }
  if (cap === 'file.upload') return fileUpload(ctx);
  if (cap === 'file.download') return fileDownload(ctx);
  if (cap === 'approval.decide') return approvalDecide(ctx);
  if (cap === 'notify.send') return notifySend(ctx);
  if (cap === 'report.stats') return reportStats();
  return { status: 501, body: { error: 'unimplemented_capability', capability: cap } };
}

function create(entity, body) {
  const record = { id: randomUUID(), ...body, createdAt: new Date().toISOString() };
  (store[entity] ??= []).push(record);
  persist();
  return { status: 201, body: record };
}

function update(entity, id, body) {
  const rows = store[entity] ?? [];
  const idx = rows.findIndex((row) => row.id === id);
  if (idx === -1) return { status: 404, body: { error: 'not_found' } };
  rows[idx] = { ...rows[idx], ...body, updatedAt: new Date().toISOString() };
  persist();
  return { body: rows[idx] };
}

function fileUpload(ctx) {
  const { contractId, filename, content } = ctx.body;
  if (!contractId || !filename) return { status: 400, body: { error: 'missing_fields' } };
  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const stored = `${randomUUID()}-${safe}`;
  writeFileSync(join(filesDir, stored), String(content ?? ''), 'utf8');
  const record = { id: randomUUID(), contractId, path: stored, size: String(content ?? '').length, createdAt: new Date().toISOString() };
  (store['ContractFile'] ??= []).push(record);
  persist();
  return { status: 201, body: { id: record.id, path: stored, size: record.size } };
}

function fileDownload(ctx) {
  const file = (store['ContractFile'] ?? []).find((f) => f.id === ctx.params.id);
  if (!file) return { status: 404, body: { error: 'not_found' } };
  const abs = join(filesDir, file.path);
  if (!existsSync(abs)) return { status: 404, body: { error: 'file_missing' } };
  return { body: { id: file.id, filename: file.path, content: readFileSync(abs, 'utf8') } };
}

function approvalDecide(ctx) {
  const { contractId, decision, comment } = ctx.body;
  const contract = (store['Contract'] ?? []).find((c) => c.id === contractId);
  if (!contract) return { status: 404, body: { error: 'contract_not_found' } };
  if (!['approved', 'rejected'].includes(decision)) return { status: 400, body: { error: 'invalid_decision' } };
  const approval = { id: randomUUID(), contractId, approverId: ctx.session?.userId ?? 'system', decision, comment: comment ?? '', decidedAt: new Date().toISOString() };
  (store['Approval'] ??= []).push(approval);
  contract.status = decision === 'approved' ? 'approved' : 'rejected';
  (store['AuditLog'] ??= []).push({ at: approval.decidedAt, actor: approval.approverId, action: `contract.${decision}`, target: contractId });
  persist();
  return { body: { contractId, status: contract.status, approval: approval.id } };
}

function notifySend(ctx) {
  const notification = { id: randomUUID(), ...ctx.body, sentAt: new Date().toISOString() };
  (store['Notification'] ??= []).push(notification);
  persist();
  return { status: 201, body: { id: notification.id } };
}

function reportStats() {
  const contracts = store['Contract'] ?? [];
  const byStatus = {};
  let totalAmount = 0;
  for (const contract of contracts) {
    byStatus[contract.status] = (byStatus[contract.status] ?? 0) + 1;
    totalAmount += Number(contract.amount) || 0;
  }
  return { body: { count: contracts.length, totalAmount, byStatus } };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT ?? manifest.port ?? 4310);
  const server = createAppRuntime();
  server.listen(port, () => {
    console.log(JSON.stringify({ event: 'listening', app: manifest.name, port, modules: (manifest.assembledModules ?? []).length }));
  });
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
