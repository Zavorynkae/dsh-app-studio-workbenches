import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
//#region ../shared/host-http.ts
/** Largest request body a data route reads; a larger body is refused, never truncated. */
const MAX_BODY_BYTES = 2e6;
/** Report one workbench event on the host console. */
function log(level, source, message) {
	const line = `[app-studio] ${source}: ${message}`;
	if (level === "error") console.error(line);
	else if (level === "warn") console.warn(line);
	else console.log(line);
}
/**
* Read one request body, refusing a body over the cap instead of silently
* truncating it.
* @param req - the incoming request.
* @returns the body text.
* @throws HarnessError `BODY_TOO_LARGE` when the body exceeds the cap.
*/
function readBody(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on("data", (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				reject(new HarnessError(`request body exceeds ${MAX_BODY_BYTES} bytes`, "BODY_TOO_LARGE"));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}
/**
* Read one JSON object request body; a malformed or non-object body is a caller
* error, never a silently empty object.
* @param req - the incoming request.
* @returns the parsed object, or `{}` for an empty body.
* @throws HarnessError `INVALID_BODY` when the body is not a JSON object.
*/
async function jsonBody(req) {
	const text = await readBody(req);
	if (text.trim() === "") return {};
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		throw new HarnessError(`request body is not JSON: ${error.message}`, "INVALID_BODY", { cause: error });
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new HarnessError("request body must be a JSON object", "INVALID_BODY");
	return parsed;
}
/**
* Read one query parameter.
* @param req - the incoming request.
* @param key - the parameter name.
* @returns the value, or undefined when absent.
*/
function query(req, key) {
	return new URL(String(req.url ?? ""), "http://localhost").searchParams.get(key) ?? void 0;
}
/**
* Answer one request with a JSON body, never cached.
* @param res - the response to write.
* @param status - the HTTP status code.
* @param value - the JSON-serializable body.
*/
function sendJson(res, status, value) {
	res.statusCode = status;
	res.setHeader("content-type", "application/json; charset=utf-8");
	res.setHeader("cache-control", "no-store");
	res.end(JSON.stringify(value, null, 2));
}
/**
* Wrap one data route so a thrown failure becomes a JSON error response: a
* `HarnessError` is the caller's fault (400), anything else is ours (500).
* @param handler - the route body.
* @returns the handler the webServer registers.
*/
function route(handler) {
	return (req, res) => {
		(async () => {
			try {
				await handler(req, res);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				if (res.headersSent) {
					log("error", "route", `${req.url ?? ""}: ${message}`);
					return;
				}
				sendJson(res, error instanceof HarnessError ? 400 : 500, { error: message });
			}
		})();
	};
}
//#endregion
//#region src/index.ts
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
const name = "novel-workbench";
const inject = ["tools", "webServer"];
const novelsDir = join(process.env.DSH_APP_STUDIO_HOME ?? join(homedir(), ".dsh", "app-studio"), "novels");
/** Route base this workbench's data routes hang under; distinct per plugin. */
const BASE = "/app-studio/novel";
/** Longest chapter file name a title may produce, extension excluded. */
const MAX_STEM_LENGTH = 80;
/**
* The file name a chapter title is stored under: no path separators, no
* characters Windows reserves, and no leading dot, so the name stays inside
* {@link novelsDir} and lists the same way on every platform.
* @param title - the title the user chose.
* @returns the `.md` file name.
* @throws HarnessError `NOVEL_BAD_TITLE` when the title carries no usable name.
*/
function fileNameOf(title) {
	const stem = title.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/^\.+/, "").trim().slice(0, MAX_STEM_LENGTH);
	if (stem === "") throw new HarnessError("chapter title has no usable file name", "NOVEL_BAD_TITLE");
	return `${stem}.md`;
}
/** The title a stored chapter shows under: its file name without the extension. */
function titleOf(file) {
	return file.replace(/\.md$/, "");
}
/**
* A chapter file name is safe to join when it is one plain segment ending in
* `.md`; anything else would name a file outside the shelf.
* @param name - the name a caller asked for.
* @returns whether the shelf may open it.
*/
function isShelfName(name) {
	return name.endsWith(".md") && !/[\\/\u0000]/.test(name) && name !== ".md";
}
/** Saved chapters in file-name order. */
function shelfList() {
	if (!existsSync(novelsDir)) return [];
	return readdirSync(novelsDir).filter((file) => file.endsWith(".md")).sort().map((file) => ({
		name: file,
		title: titleOf(file)
	}));
}
/**
* Read one saved chapter.
* @param name - the chapter's file name.
* @returns the read outcome.
*/
function shelfRead(name) {
	if (!isShelfName(name)) return { status: "bad-name" };
	const file = join(novelsDir, name);
	if (!existsSync(file)) return { status: "missing" };
	return {
		status: "ok",
		text: readFileSync(file, "utf8")
	};
}
/**
* Store one chapter under a file name derived from its title.
* @param title - the chapter title.
* @param body - the chapter text.
* @returns the stored file name.
*/
function shelfSave(title, body) {
	const file = fileNameOf(title);
	mkdirSync(novelsDir, { recursive: true });
	writeFileSync(join(novelsDir, file), body, "utf8");
	log("info", "novel", `saved ${file} (${body.length} chars)`);
	return file;
}
/** The model-visible tools the current Session drives the shelf with. */
function workbenchTools() {
	return [
		defineTool({
			name: "novel_list",
			description: "List the chapters saved in the local novel shelf, as file name and title.",
			parameters: {},
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute() {
				const entries = shelfList();
				if (entries.length === 0) return "The shelf is empty.";
				return entries.map((entry) => `${entry.name}\t${entry.title}`).join("\n");
			}
		}),
		defineTool({
			name: "novel_open",
			description: "Read one chapter from the local novel shelf by its file name.",
			parameters: { name: {
				type: "string",
				description: "The chapter file name, as novel_list reports it."
			} },
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute(args) {
				const read = shelfRead(args.name);
				if (read.status === "bad-name") return `"${args.name}" is not a shelf file name.`;
				if (read.status === "missing") return `No chapter named ${args.name}.`;
				return read.text;
			}
		}),
		defineTool({
			name: "novel_save",
			description: "Save one chapter into the local novel shelf. Returns the stored file name.",
			parameters: {
				title: {
					type: "string",
					description: "The chapter title the shelf lists it under."
				},
				body: {
					type: "string",
					description: "The chapter text to store."
				}
			},
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute(args) {
				return `Saved ${shelfSave(args.title, args.body)}`;
			}
		})
	];
}
/**
* Every data route the novel tab reads: the shelf listing, one chapter's text,
* and the save call.
* @returns the routes, in registration order.
*/
function dataRoutes() {
	return [
		{
			path: `${BASE}/list`,
			handler: (_req, res) => {
				sendJson(res, 200, shelfList());
			}
		},
		{
			path: `${BASE}/open`,
			handler: (req, res) => {
				const name = query(req, "name") ?? "";
				const read = shelfRead(name);
				if (read.status === "bad-name") throw new HarnessError(`"${name}" is not a shelf file name`, "NOVEL_BAD_NAME");
				if (read.status === "missing") {
					sendJson(res, 404, { error: `no chapter named ${name}` });
					return;
				}
				sendJson(res, 200, {
					name,
					title: titleOf(name),
					text: read.text
				});
			}
		},
		{
			path: `${BASE}/save`,
			handler: async (req, res) => {
				if (req.method !== "POST") throw new HarnessError(`${BASE}/save takes POST`, "METHOD_NOT_ALLOWED");
				const body = await jsonBody(req);
				const title = typeof body.title === "string" ? body.title : "";
				const text = typeof body.body === "string" ? body.body : "";
				if (title.trim() === "" || text === "") throw new HarnessError("save needs a title and a non-empty body", "NOVEL_BAD_CHAPTER");
				sendJson(res, 200, {
					ok: true,
					name: shelfSave(title, text)
				});
			}
		}
	];
}
/**
* Contribute the shelf tools and data routes to the running harness.
* @param ctx - the host plugin context.
*/
function apply(ctx) {
	for (const tool of workbenchTools()) ctx.tools.register(tool);
	for (const entry of dataRoutes()) ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		auth: "anonymous",
		path: entry.path,
		handler: route(entry.handler)
	}), `app-studio: ${entry.path}`);
	log("info", "novel", `data routes ready under ${BASE}; shelf ${novelsDir}`);
}
//#endregion
export { apply, inject, name };
