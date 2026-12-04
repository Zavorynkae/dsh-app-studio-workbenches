/**
 * Novel continuation workbench, host half.
 *
 * Contributes to the running DeepSeekHarness:
 *   - three model-visible tools the current Session calls to list, open, and
 *     save chapters (`novel_list`, `novel_open`, `novel_save`);
 *   - JSON data routes under `/app-studio/novel` the workbench tab reads and
 *     writes its local chapter shelf through.
 *
 * The workbench owns no Agent, no Session, and no model route: continuation is a
 * prompt the browser half submits into the Session its tab is mounted in, and
 * the assistant reply is that Session's own output. The shelf is a plain local
 * archive, optional to the workbench and unrelated to any conversation.
 *
 * Chapters live under `~/.dsh/app-studio/novels`; `DSH_APP_STUDIO_HOME`
 * relocates them, and nothing here writes inside the installed package or its
 * build output.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { HarnessError } from '@deepseek-ai/dsh-llm';
import { jsonBody, log, query, route, sendJson } from '../../shared/host-http.ts';

export const name = 'novel-workbench';
export const inject = ['tools', 'webServer'];

// User data lives under the harness home; nothing this plugin writes touches the
// installed package directory or the build output beside it.
const studioRoot = process.env.DSH_APP_STUDIO_HOME ?? join(homedir(), '.dsh', 'app-studio');
const novelsDir = join(studioRoot, 'novels');

/** Route base this workbench's data routes hang under; distinct per plugin. */
const BASE = '/app-studio/novel';

/** Longest chapter file name a title may produce, extension excluded. */
const MAX_STEM_LENGTH = 80;

/** One shelf entry: its file name and the title it was saved under. */
interface ShelfEntry {
  readonly name: string;
  readonly title: string;
}

/** One shelf read: a refused name, a missing chapter, or the chapter's text. */
type ShelfRead =
  | { readonly status: 'bad-name' }
  | { readonly status: 'missing' }
  | { readonly status: 'ok'; readonly text: string };

/**
 * The file name a chapter title is stored under: no path separators, no
 * characters Windows reserves, and no leading dot, so the name stays inside
 * {@link novelsDir} and lists the same way on every platform.
 * @param title - the title the user chose.
 * @returns the `.md` file name.
 * @throws HarnessError `NOVEL_BAD_TITLE` when the title carries no usable name.
 */
function fileNameOf(title: string): string {
  const stem = title.trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, MAX_STEM_LENGTH);
  if (stem === '') throw new HarnessError('chapter title has no usable file name', 'NOVEL_BAD_TITLE');
  return `${stem}.md`;
}

/** The title a stored chapter shows under: its file name without the extension. */
function titleOf(file: string): string {
  return file.replace(/\.md$/, '');
}

/**
 * A chapter file name is safe to join when it is one plain segment ending in
 * `.md`; anything else would name a file outside the shelf.
 * @param name - the name a caller asked for.
 * @returns whether the shelf may open it.
 */
function isShelfName(name: string): boolean {
  return name.endsWith('.md') && !/[\\/\u0000]/.test(name) && name !== '.md';
}

/** Saved chapters in file-name order. */
function shelfList(): ShelfEntry[] {
  if (!existsSync(novelsDir)) return [];
  return readdirSync(novelsDir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => ({ name: file, title: titleOf(file) }));
}

/**
 * Read one saved chapter.
 * @param name - the chapter's file name.
 * @returns the read outcome.
 */
function shelfRead(name: string): ShelfRead {
  if (!isShelfName(name)) return { status: 'bad-name' };
  const file = join(novelsDir, name);
  if (!existsSync(file)) return { status: 'missing' };
  return { status: 'ok', text: readFileSync(file, 'utf8') };
}

/**
 * Store one chapter under a file name derived from its title.
 * @param title - the chapter title.
 * @param body - the chapter text.
 * @returns the stored file name.
 */
function shelfSave(title: string, body: string): string {
  const file = fileNameOf(title);
  mkdirSync(novelsDir, { recursive: true });
  writeFileSync(join(novelsDir, file), body, 'utf8');
  log('info', 'novel', `saved ${file} (${body.length} chars)`);
  return file;
}

/** The model-visible tools the current Session drives the shelf with. */
function workbenchTools(): Array<ReturnType<typeof defineTool>> {
  const list = defineTool({
    name: 'novel_list',
    description: 'List the chapters saved in the local novel shelf, as file name and title.',
    parameters: {},
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() {
      const entries = shelfList();
      if (entries.length === 0) return 'The shelf is empty.';
      return entries.map((entry) => `${entry.name}\t${entry.title}`).join('\n');
    },
  });
  const open = defineTool({
    name: 'novel_open',
    description: 'Read one chapter from the local novel shelf by its file name.',
    parameters: { name: { type: 'string', description: 'The chapter file name, as novel_list reports it.' } },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      const read = shelfRead(args.name);
      if (read.status === 'bad-name') return `"${args.name}" is not a shelf file name.`;
      if (read.status === 'missing') return `No chapter named ${args.name}.`;
      return read.text;
    },
  });
  const save = defineTool({
    name: 'novel_save',
    description: 'Save one chapter into the local novel shelf. Returns the stored file name.',
    parameters: {
      title: { type: 'string', description: 'The chapter title the shelf lists it under.' },
      body: { type: 'string', description: 'The chapter text to store.' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute(args) {
      return `Saved ${shelfSave(args.title, args.body)}`;
    },
  });
  return [list, open, save];
}

/** One data route this plugin contributes: the path the panel calls and its handler. */
interface DataRoute {
  readonly path: string;
  readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
}

/**
 * Every data route the novel tab reads: the shelf listing, one chapter's text,
 * and the save call.
 * @returns the routes, in registration order.
 */
function dataRoutes(): DataRoute[] {
  return [
    {
      path: `${BASE}/list`,
      handler: (_req, res) => { sendJson(res, 200, shelfList()); },
    },
    {
      path: `${BASE}/open`,
      handler: (req, res) => {
        const name = query(req, 'name') ?? '';
        const read = shelfRead(name);
        if (read.status === 'bad-name') throw new HarnessError(`"${name}" is not a shelf file name`, 'NOVEL_BAD_NAME');
        if (read.status === 'missing') { sendJson(res, 404, { error: `no chapter named ${name}` }); return; }
        sendJson(res, 200, { name, title: titleOf(name), text: read.text });
      },
    },
    {
      path: `${BASE}/save`,
      handler: async (req, res) => {
        if (req.method !== 'POST') throw new HarnessError(`${BASE}/save takes POST`, 'METHOD_NOT_ALLOWED');
        const body = await jsonBody(req);
        const title = typeof body.title === 'string' ? body.title : '';
        const text = typeof body.body === 'string' ? body.body : '';
        if (title.trim() === '' || text === '') throw new HarnessError('save needs a title and a non-empty body', 'NOVEL_BAD_CHAPTER');
        sendJson(res, 200, { ok: true, name: shelfSave(title, text) });
      },
    },
  ];
}

/**
 * Contribute the shelf tools and data routes to the running harness.
 * @param ctx - the host plugin context.
 */
export function apply(ctx: Context): void {
  for (const tool of workbenchTools()) ctx.tools.register(tool);
  for (const entry of dataRoutes()) {
    ctx.effect(
      () => ctx.webServer.register({ kind: 'exact', auth: 'anonymous', path: entry.path, handler: route(entry.handler) }),
      `app-studio: ${entry.path}`,
    );
  }
  log('info', 'novel', `data routes ready under ${BASE}; shelf ${novelsDir}`);
}
