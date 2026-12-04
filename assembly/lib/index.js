import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { HarnessError } from "@deepseek-ai/dsh-llm";
import { createHash } from "node:crypto";
//#region ../../src/core/errors.ts
/** A failure with a stable machine code plus a localized, actionable message. */
var StudioError = class extends Error {
	code;
	details;
	constructor(code, message, details = {}) {
		super(message);
		this.name = "StudioError";
		this.code = code;
		this.details = details;
	}
	toJSON() {
		return {
			code: this.code,
			message: this.message,
			details: this.details
		};
	}
};
function isStudioError(value) {
	return value instanceof StudioError;
}
//#endregion
//#region ../../src/core/hash.ts
/** Deterministic digest used for integrity fields and optimistic locking. */
function sha256(content) {
	return "sha256-" + createHash("sha256").update(content).digest("hex");
}
/** JSON with object keys sorted so equal payloads hash equal. */
function stableStringify(value) {
	return JSON.stringify(sortValue(value));
}
function hashManifest(manifest) {
	return sha256(stableStringify(manifest));
}
function sortValue(value) {
	if (Array.isArray(value)) return value.map(sortValue);
	if (value && typeof value === "object") {
		const out = {};
		for (const key of Object.keys(value).sort()) out[key] = sortValue(value[key]);
		return out;
	}
	return value;
}
//#endregion
//#region ../../src/core/types.ts
function isRunMode(value) {
	return value === "embedded" || value === "isolated" || value === "isolated-container" || value === "external";
}
function isModuleKind(value) {
	return [
		"business-capability",
		"technical-capability",
		"ui-component",
		"ui-page",
		"data-access",
		"workflow",
		"integration",
		"adapter",
		"service",
		"composite-module",
		"application-local-module"
	].includes(value);
}
function isPermissionLevel(value) {
	return value === "L0" || value === "L1" || value === "L2" || value === "L3";
}
//#endregion
//#region ../../src/core/semver.ts
const NUM = "0123456789";
function parse(version) {
	const [core] = splitOnce(version.trim().replace(/^v/, ""), "+");
	const [base, preRaw] = splitOnce(core ?? "", "-");
	if (base === void 0) return void 0;
	const parts = base.split(".");
	if (parts.length === 0 || parts.length > 3) return void 0;
	const nums = [];
	for (const part of parts) {
		if (part === "" || !isNumeric(part)) return void 0;
		nums.push(Number.parseInt(part, 10));
	}
	const prerelease = preRaw && preRaw.length > 0 ? preRaw.split(".") : [];
	return {
		major: nums[0] ?? 0,
		minor: nums[1] ?? 0,
		patch: nums[2] ?? 0,
		prerelease
	};
}
function isValid(version) {
	if (version.trim().replace(/^v/, "").split("+")[0].split("-")[0].split(".").length !== 3) return false;
	return parse(version) !== void 0;
}
/** Negative, zero, positive following SemVer precedence. */
function compare(a, b) {
	const pa = parse(a);
	const pb = parse(b);
	if (!pa || !pb) throw new Error(`invalid semver for compare: ${a} vs ${b}`);
	for (const key of [
		"major",
		"minor",
		"patch"
	]) if (pa[key] !== pb[key]) return pa[key] < pb[key] ? -1 : 1;
	return comparePrerelease(pa.prerelease, pb.prerelease);
}
function satisfies(version, range) {
	if (!parse(version)) return false;
	const orGroups = range.split("||").map((g) => g.trim()).filter((g) => g.length > 0);
	if (orGroups.length === 0) return true;
	return orGroups.some((group) => satisfiesAndGroup(version, group));
}
function maxSatisfying(versions, range) {
	const matching = versions.filter((candidate) => satisfies(candidate, range));
	if (matching.length === 0) return void 0;
	return matching.reduce((best, cur) => compare(cur, best) > 0 ? cur : best);
}
function satisfiesAndGroup(version, group) {
	return group.split(/[\s,]+/).filter((c) => c.length > 0).every((comparator) => satisfiesComparator(version, comparator));
}
function satisfiesComparator(version, comparator) {
	if (comparator === "*" || comparator === "x" || comparator === "X") return true;
	if (comparator.startsWith("^")) return satisfiesCaret(version, comparator.slice(1));
	if (comparator.startsWith("~")) return satisfiesTilde(version, comparator.slice(1));
	if (comparator.startsWith(">=") || comparator.startsWith("<=") || comparator.startsWith(">") || comparator.startsWith("<")) {
		const op = comparator.startsWith(">=") ? ">=" : comparator.startsWith("<=") ? "<=" : comparator.startsWith(">") ? ">" : "<";
		const target = comparator.replace(/^[><=]+/, "");
		if (!parse(target)) return false;
		const cmp = compare(version, target);
		if (op === ">=") return cmp >= 0;
		if (op === ">") return cmp > 0;
		if (op === "<=") return cmp <= 0;
		return cmp < 0;
	}
	const bare = comparator.startsWith("=") ? comparator.slice(1) : comparator;
	if (isPartialRange(bare)) return satisfiesPartial(version, bare);
	if (!parse(bare)) return false;
	return compare(version, bare) === 0;
}
function isPartialRange(comparator) {
	const parts = comparator.split(".");
	if (parts.length < 3) return true;
	return parts.some((part) => part === "x" || part === "X" || part === "*");
}
function satisfiesPartial(version, comparator) {
	const v = parse(version);
	if (!v) return false;
	const parts = comparator.split(".");
	const major = parts[0];
	if (isWildcard(major)) return true;
	if (v.major !== Number(major)) return false;
	const minor = parts[1];
	if (minor === void 0 || isWildcard(minor)) return true;
	if (v.minor !== Number(minor)) return false;
	const patch = parts[2];
	if (patch === void 0 || isWildcard(patch)) return true;
	return v.patch === Number(patch);
}
function isWildcard(part) {
	return part === "x" || part === "X" || part === "*";
}
function satisfiesCaret(version, base) {
	const v = parse(version);
	const b = parse(base);
	if (!v || !b) return false;
	if (compare(version, base) < 0) return false;
	if (b.major > 0) return v.major === b.major;
	if (b.minor > 0) return v.major === 0 && v.minor === b.minor;
	return v.major === 0 && v.minor === 0 && v.patch === b.patch;
}
function satisfiesTilde(version, base) {
	const v = parse(version);
	const b = parse(base);
	if (!v || !b) return false;
	if (compare(version, base) < 0) return false;
	if (base.replace(/^v/, "").split(".").length === 1) return v.major === b.major;
	return v.major === b.major && v.minor === b.minor;
}
function comparePrerelease(a, b) {
	if (a.length === 0 && b.length === 0) return 0;
	if (a.length === 0) return 1;
	if (b.length === 0) return -1;
	const len = Math.max(a.length, b.length);
	for (let i = 0; i < len; i++) {
		const left = a[i];
		const right = b[i];
		if (left === void 0) return -1;
		if (right === void 0) return 1;
		if (left === right) continue;
		const ln = isNumeric(left);
		const rn = isNumeric(right);
		if (ln && rn) {
			const d = Number.parseInt(left, 10) - Number.parseInt(right, 10);
			if (d !== 0) return d < 0 ? -1 : 1;
		} else if (ln) return -1;
		else if (rn) return 1;
		else return left < right ? -1 : 1;
	}
	return 0;
}
function isNumeric(text) {
	if (text.length === 0) return false;
	for (const ch of text) if (!NUM.includes(ch)) return false;
	return true;
}
function splitOnce(text, sep) {
	const idx = text.indexOf(sep);
	if (idx === -1) return [text, void 0];
	return [text.slice(0, idx), text.slice(idx + 1)];
}
//#endregion
//#region ../../src/core/manifest.ts
const MODULE_ID = /^[a-z0-9][a-z0-9._-]*$/;
/**
* Validate a manifest against the mandatory ACM contract (§6.4). This is the
* deterministic gate the platform trusts; it never relies on a model's word.
*/
function validateManifest(input) {
	const errors = [];
	if (!isRecord(input)) return {
		valid: false,
		errors: ["manifest must be an object"]
	};
	const m = input;
	requireString(m.schemaVersion, "schemaVersion", errors);
	validateIdentity(m, errors);
	validateSource(m, errors);
	validateInterfaces(m, errors);
	validateDependencies(m, errors);
	validatePermissions(m, errors);
	validateRuntime(m, errors);
	validateData(m, errors);
	validateCompatibility(m, errors);
	requireString(m.license, "license", errors);
	requireIntegrity(m.integrity, "integrity", errors);
	if (m.tests === void 0 || !isRecord(m.tests)) errors.push("tests is required");
	return {
		valid: errors.length === 0,
		errors
	};
}
function validateIdentity(m, errors) {
	const id = m.module;
	if (!isRecord(id)) {
		errors.push("module is required");
		return;
	}
	if (typeof id.id !== "string" || !MODULE_ID.test(id.id)) errors.push("module.id must be a lowercase reverse-dotted identifier");
	requireString(id.name, "module.name", errors);
	if (typeof id.version !== "string" || !isValid(id.version)) errors.push("module.version must be valid SemVer");
	if (typeof id.kind !== "string" || !isModuleKind(id.kind)) errors.push("module.kind must be a known ModuleKind");
	requireString(id.description, "module.description", errors);
}
function validateSource(m, errors) {
	const s = m.source;
	if (!isRecord(s)) {
		errors.push("source is required");
		return;
	}
	requireString(s.type, "source.type", errors);
	requireString(s.sourceId, "source.sourceId", errors);
	requireString(s.sourceVersion, "source.sourceVersion", errors);
	requireString(s.extractionMode, "source.extractionMode", errors);
	if (typeof s.runtimeVerified !== "boolean") errors.push("source.runtimeVerified must be a boolean");
}
function validateInterfaces(m, errors) {
	if (!Array.isArray(m.interfaces) || m.interfaces.length === 0) {
		errors.push("interfaces must be a non-empty array");
		return;
	}
	for (const [i, iface] of m.interfaces.entries()) {
		if (!isRecord(iface)) {
			errors.push(`interfaces[${i}] must be an object`);
			continue;
		}
		if (typeof iface.protocol !== "string") errors.push(`interfaces[${i}].protocol is required`);
		if (iface.protocol === "external" && !iface.endpoint) errors.push(`interfaces[${i}].endpoint required for external protocol`);
	}
}
function validateDependencies(m, errors) {
	if (!Array.isArray(m.dependencies)) {
		errors.push("dependencies must be an array");
		return;
	}
	for (const [i, dep] of m.dependencies.entries()) {
		if (!isRecord(dep)) {
			errors.push(`dependencies[${i}] must be an object`);
			continue;
		}
		requireString(dep.moduleId, `dependencies[${i}].moduleId`, errors);
		requireString(dep.range, `dependencies[${i}].range`, errors);
	}
}
function validatePermissions(m, errors) {
	if (!Array.isArray(m.permissions)) {
		errors.push("permissions must be an array");
		return;
	}
	for (const [i, perm] of m.permissions.entries()) {
		if (!isRecord(perm)) {
			errors.push(`permissions[${i}] must be an object`);
			continue;
		}
		requireString(perm.scope, `permissions[${i}].scope`, errors);
		if (typeof perm.level !== "string" || !isPermissionLevel(perm.level)) errors.push(`permissions[${i}].level must be L0..L3`);
		requireString(perm.reason, `permissions[${i}].reason`, errors);
	}
}
function validateRuntime(m, errors) {
	const r = m.runtime;
	if (!isRecord(r)) {
		errors.push("runtime is required");
		return;
	}
	if (!Array.isArray(r.supportedModes) || r.supportedModes.length === 0) errors.push("runtime.supportedModes must be a non-empty array");
	else for (const mode of r.supportedModes) if (typeof mode !== "string" || !isRunMode(mode)) errors.push(`unsupported run mode: ${String(mode)}`);
	if (typeof r.requiresLLM !== "boolean") errors.push("runtime.requiresLLM must be a boolean");
	if (typeof r.requiresCordis !== "boolean") errors.push("runtime.requiresCordis must be a boolean");
	if (typeof r.idempotent !== "boolean") errors.push("runtime.idempotent must be a boolean");
}
function validateData(m, errors) {
	const d = m.data;
	if (!isRecord(d)) {
		errors.push("data is required");
		return;
	}
	const ownership = d.ownership;
	if (ownership !== "application" && ownership !== "platform" && ownership !== "external" && ownership !== "none") errors.push("data.ownership must be application|platform|external|none");
}
function validateCompatibility(m, errors) {
	const c = m.compatibility;
	if (!isRecord(c)) {
		errors.push("compatibility is required");
		return;
	}
	requireString(c.contractVersion, "compatibility.contractVersion", errors);
}
function requireString(value, field, errors) {
	if (typeof value !== "string" || value.length === 0) errors.push(`${field} is required`);
}
function requireIntegrity(value, field, errors) {
	if (typeof value !== "string" || !value.startsWith("sha256-") || value.length < 12) errors.push(`${field} must be a sha256-<hex> digest`);
}
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
//#endregion
//#region ../../src/registry/module-registry.ts
/**
* Cross-project module registry. Stores immutable (id, version) manifests and
* the project bindings that pin an exact version. Backed by a JSON file so the
* registry survives across CLI invocations; also usable purely in memory.
*/
var ModuleRegistry = class {
	modules = /* @__PURE__ */ new Map();
	bindings = /* @__PURE__ */ new Map();
	filePath;
	constructor(filePath) {
		this.filePath = filePath;
		if (filePath && existsSync(filePath)) this.load();
	}
	/** Register a validated module version. Rejects duplicates and invalid manifests. */
	register(manifest, implementationPath) {
		const result = validateManifest(manifest);
		if (!result.valid) throw new StudioError("MANIFEST_INVALID", `manifest for ${manifest.module.id}@${manifest.module.version} is invalid`, { errors: result.errors });
		if (!isValid(manifest.module.version)) throw new StudioError("MANIFEST_INVALID", `invalid version ${manifest.module.version}`);
		const byVersion = this.modules.get(manifest.module.id) ?? /* @__PURE__ */ new Map();
		const manifestHash = hashManifest(manifest);
		if (byVersion.has(manifest.module.version)) {
			const existing = byVersion.get(manifest.module.version);
			if (existing.manifestHash !== manifestHash) throw new StudioError("INTEGRITY_MISMATCH", `immutable version ${manifest.module.id}@${manifest.module.version} changed`, {
				expected: existing.manifestHash,
				actual: manifestHash
			});
			return existing;
		}
		const record = {
			manifest,
			implementationPath,
			registeredAt: (/* @__PURE__ */ new Date()).toISOString(),
			manifestHash
		};
		byVersion.set(manifest.module.version, record);
		this.modules.set(manifest.module.id, byVersion);
		this.persist();
		return record;
	}
	get(id, version) {
		return this.modules.get(id)?.get(version);
	}
	/** Latest registered version of a module, or undefined. */
	latest(id) {
		const byVersion = this.modules.get(id);
		if (!byVersion || byVersion.size === 0) return void 0;
		const versions = [...byVersion.keys()];
		const top = maxSatisfying(versions, "*") ?? versions[0];
		return byVersion.get(top);
	}
	versions(id) {
		return [...this.modules.get(id)?.keys() ?? []];
	}
	hasVersion(id, range) {
		return this.selectVersion(id, range) !== void 0;
	}
	/** Resolve the highest registered version of `id` satisfying `range`. */
	selectVersion(id, range) {
		const byVersion = this.modules.get(id);
		if (!byVersion) return void 0;
		const match = maxSatisfying([...byVersion.keys()], range);
		return match ? byVersion.get(match) : void 0;
	}
	search(query) {
		const out = [];
		for (const byVersion of this.modules.values()) for (const record of byVersion.values()) if (matches(record.manifest, query)) out.push(record);
		return out.sort((a, b) => a.manifest.module.id.localeCompare(b.manifest.module.id));
	}
	list() {
		const out = [];
		for (const byVersion of this.modules.values()) out.push(...byVersion.values());
		return out;
	}
	/** Pin a project to an exact resolvable version, recording provenance. */
	bind(projectId, id, range, mode) {
		const record = this.selectVersion(id, range);
		if (!record) throw new StudioError("VERSION_NOT_FOUND", `no version of ${id} satisfies ${range}`, {
			id,
			range
		});
		if (!satisfies(record.manifest.module.version, range)) throw new StudioError("VERSION_CONFLICT", `resolved version ${record.manifest.module.version} violates ${range}`);
		const binding = {
			projectId,
			moduleId: id,
			pinnedVersion: record.manifest.module.version,
			range,
			integrity: record.manifest.integrity,
			mode
		};
		const list = this.bindings.get(projectId) ?? [];
		const existing = list.findIndex((b) => b.moduleId === id);
		if (existing >= 0) list[existing] = binding;
		else list.push(binding);
		this.bindings.set(projectId, list);
		this.persist();
		return binding;
	}
	bindingsFor(projectId) {
		return this.bindings.get(projectId) ?? [];
	}
	/** Projects that reference a given module id (impact analysis). */
	usedBy(moduleId) {
		const projects = /* @__PURE__ */ new Set();
		for (const [projectId, list] of this.bindings) if (list.some((b) => b.moduleId === moduleId)) projects.add(projectId);
		return [...projects];
	}
	/** Verify a stored module still matches its recorded digest. */
	verifyIntegrity(id, version) {
		const record = this.get(id, version);
		if (!record) return false;
		return hashManifest(record.manifest) === record.manifestHash && record.manifest.integrity.length > 0;
	}
	/** Remove a version and cascade a security revoke note for consumers. */
	revoke(id, version) {
		const affected = this.usedBy(id).filter((projectId) => this.bindings.get(projectId)?.some((b) => b.moduleId === id && b.pinnedVersion === version));
		this.modules.get(id)?.delete(version);
		for (const projectId of affected) this.bindings.set(projectId, (this.bindings.get(projectId) ?? []).filter((b) => !(b.moduleId === id && b.pinnedVersion === version)));
		this.persist();
		return { affectedProjects: affected };
	}
	persist() {
		if (!this.filePath) return;
		const dir = dirname(this.filePath);
		if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
		const serialized = {
			modules: [...this.modules.values()].flatMap((byVersion) => [...byVersion.values()]),
			bindings: [...this.bindings.values()].flat()
		};
		writeFileSync(this.filePath, JSON.stringify(serialized, null, 2), "utf8");
	}
	load() {
		try {
			const raw = JSON.parse(readFileSync(this.filePath, "utf8"));
			for (const record of raw.modules ?? []) {
				const byVersion = this.modules.get(record.manifest.module.id) ?? /* @__PURE__ */ new Map();
				byVersion.set(record.manifest.module.version, record);
				this.modules.set(record.manifest.module.id, byVersion);
			}
			for (const binding of raw.bindings ?? []) {
				const list = this.bindings.get(binding.projectId) ?? [];
				list.push(binding);
				this.bindings.set(binding.projectId, list);
			}
		} catch (error) {
			throw new StudioError("MANIFEST_INVALID", `registry file ${this.filePath} is corrupt`, { cause: String(error) });
		}
	}
};
function matches(manifest, query) {
	if (query.scope && manifest.scope !== query.scope) return false;
	if (query.kind && manifest.module.kind !== query.kind) return false;
	if (query.tag && !(manifest.tags ?? []).includes(query.tag)) return false;
	if (query.text) {
		const needle = query.text.toLowerCase();
		if (!`${manifest.module.id} ${manifest.module.name} ${manifest.module.description} ${(manifest.tags ?? []).join(" ")}`.toLowerCase().includes(needle)) return false;
	}
	return true;
}
//#endregion
//#region ../../src/factory/module-factory.ts
/** Turns sources and drafts into validated, registered modules with provenance. */
var ModuleFactory = class {
	jobs = [];
	seq = 0;
	registry;
	jobLogPath;
	constructor(registry, jobLogPath) {
		this.registry = registry;
		this.jobLogPath = jobLogPath;
		if (jobLogPath && existsSync(jobLogPath)) {
			const loaded = JSON.parse(readFileSync(jobLogPath, "utf8"));
			this.jobs.push(...loaded);
			this.seq = this.jobs.length;
		}
	}
	jobs_() {
		return [...this.jobs];
	}
	/** Author a fresh module from a draft, filling contract defaults. */
	create(draft, operation = "create") {
		const manifest = this.buildManifest(draft, {
			sourceType: draft.sourceType ?? "platform-native",
			extractionMode: draft.extractionMode ?? "authored",
			sourceId: draft.id,
			sourceVersion: draft.version
		});
		return this.finalizeAndRegister(manifest, {
			operation,
			targetModuleId: draft.id,
			targetVersion: draft.version,
			extractionMode: manifest.source.extractionMode
		});
	}
	/** Promote a discovered candidate into a catalogued module (unverified). */
	fromCandidate(candidate, draft) {
		const id = draft?.id ?? sanitizeId(candidate.sourceId);
		const manifest = this.buildManifest({
			id,
			name: draft?.name ?? candidate.name,
			version: draft?.version ?? normalizeVersion(candidate.version),
			kind: draft?.kind ?? "integration",
			description: candidate.description || candidate.name,
			scope: draft?.scope ?? "platform",
			tags: [...candidate.tags, ...draft?.tags ?? []],
			requiresLLM: candidate.requiresLLM || (draft?.requiresLLM ?? false),
			requiresCordis: candidate.requiresCordis || (draft?.requiresCordis ?? false)
		}, {
			sourceType: candidate.sourceType,
			extractionMode: candidate.sourceType === "npm-package" ? "direct" : "adapted",
			sourceId: candidate.sourceId,
			sourceVersion: candidate.version
		});
		manifest.source.runtimeVerified = draft?.runtimeVerified ?? false;
		return this.finalizeAndRegister(manifest, {
			operation: "import",
			sourceId: candidate.sourceId,
			sourceVersion: candidate.version,
			targetModuleId: id,
			targetVersion: manifest.module.version,
			extractionMode: manifest.source.extractionMode,
			notes: candidate.evidence
		});
	}
	/** Derive a customizable copy of a registered module for one project. */
	derive(sourceId, sourceVersion, target, workspace) {
		const source = this.registry.get(sourceId, sourceVersion);
		if (!source) throw new StudioError("VERSION_NOT_FOUND", `cannot derive from missing ${sourceId}@${sourceVersion}`);
		const manifest = cloneManifest(source.manifest, {
			id: target.id,
			name: target.name ?? `${source.manifest.module.name} (derived)`,
			version: target.version,
			scope: "derived",
			supersedes: sourceId,
			extractionMode: "refactored"
		});
		return this.finalizeAndRegister(manifest, {
			operation: "derive",
			sourceId,
			sourceVersion,
			targetModuleId: target.id,
			targetVersion: target.version,
			extractionMode: "refactored",
			workspace
		});
	}
	/** Compose existing modules into a composite-module that depends on them. */
	compose(target, childIds) {
		for (const child of childIds) if (!this.registry.hasVersion(child.id, child.range)) throw new StudioError("VERSION_NOT_FOUND", `cannot compose: ${child.id} ${child.range} is not registered`);
		const manifest = this.buildManifest({
			...target,
			kind: "composite-module",
			dependencies: childIds.map((c) => ({
				moduleId: c.id,
				range: c.range
			}))
		}, {
			sourceType: "platform-native",
			extractionMode: "composite",
			sourceId: target.id,
			sourceVersion: target.version
		});
		return this.finalizeAndRegister(manifest, {
			operation: "compose",
			targetModuleId: target.id,
			targetVersion: target.version,
			extractionMode: "composite",
			dependencyChanges: childIds.map((c) => `+ ${c.id}@${c.range}`)
		});
	}
	buildManifest(draft, source) {
		return {
			schemaVersion: "1.0.0",
			module: {
				id: draft.id,
				name: draft.name,
				version: draft.version,
				kind: draft.kind,
				description: draft.description
			},
			scope: draft.scope ?? "platform",
			source: {
				type: source.sourceType,
				sourceId: source.sourceId,
				sourceVersion: source.sourceVersion,
				extractionMode: source.extractionMode,
				runtimeVerified: draft.runtimeVerified ?? true
			},
			interfaces: [{
				protocol: source.sourceType === "openapi" || source.sourceType === "external-service" || source.sourceType === "mcp-tool" ? "http" : "in-process",
				entry: draft.entry ?? "./index.js"
			}],
			dependencies: draft.dependencies ?? [],
			permissions: draft.permissions ?? [],
			runtime: {
				supportedModes: draft.supportedModes ?? ["embedded"],
				requiresLLM: draft.requiresLLM ?? false,
				requiresCordis: draft.requiresCordis ?? false,
				idempotent: draft.idempotent ?? true,
				timeoutMs: 3e4
			},
			data: {
				ownership: "application",
				entities: draft.entities ?? []
			},
			compatibility: { contractVersion: "1.0.0" },
			license: draft.license ?? "MIT",
			integrity: "sha256-" + "0".repeat(64),
			tests: {
				hasUnitTests: false,
				hasContractTests: false
			},
			tags: draft.tags ?? []
		};
	}
	finalizeAndRegister(manifest, meta) {
		manifest.integrity = hashManifest(withoutIntegrity(manifest));
		const validation = validateManifest(manifest);
		if (!validation.valid) throw new StudioError("MANIFEST_INVALID", `generated manifest ${manifest.module.id} is invalid`, { errors: validation.errors });
		this.registry.register(manifest);
		const job = {
			taskId: `job_${(++this.seq).toString().padStart(4, "0")}`,
			createdAt: (/* @__PURE__ */ new Date()).toISOString(),
			result: "success",
			changedInterfaces: meta.changedInterfaces ?? ["+ default interface"],
			dependencyChanges: meta.dependencyChanges ?? manifest.dependencies.map((d) => `+ ${d.moduleId}@${d.range}`),
			permissionChanges: meta.permissionChanges ?? manifest.permissions.map((p) => `+ ${p.level} ${p.scope}`),
			sourceId: meta.sourceId,
			sourceVersion: meta.sourceVersion,
			targetModuleId: meta.targetModuleId,
			targetVersion: meta.targetVersion,
			operation: meta.operation,
			extractionMode: meta.extractionMode,
			workspace: meta.workspace,
			notes: meta.notes ?? []
		};
		this.jobs.push(job);
		this.persistJobs();
		return manifest;
	}
	persistJobs() {
		if (!this.jobLogPath) return;
		const dir = dirname(this.jobLogPath);
		if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
		writeFileSync(this.jobLogPath, JSON.stringify(this.jobs, null, 2), "utf8");
	}
};
function withoutIntegrity(manifest) {
	return {
		...manifest,
		integrity: ""
	};
}
function cloneManifest(source, over) {
	return {
		...source,
		module: {
			...source.module,
			id: over.id,
			name: over.name,
			version: over.version
		},
		scope: over.scope,
		source: {
			...source.source,
			extractionMode: over.extractionMode,
			runtimeVerified: true
		},
		compatibility: {
			...source.compatibility,
			supersedes: over.supersedes
		}
	};
}
function sanitizeId(raw) {
	return raw.toLowerCase().replace(/[^a-z0-9._-]+/g, ".").replace(/^\.+|\.+$/g, "") || "module";
}
function normalizeVersion(raw) {
	const parts = raw.split(".");
	while (parts.length < 3) parts.push("0");
	return parts.slice(0, 3).map((p) => p.replace(/[^0-9].*$/, "") || "0").join(".");
}
//#endregion
//#region ../../src/catalog/platform-catalog.ts
/**
* Seed catalog of reusable atomic capability modules. These are the shared
* platform modules (and one project-local example) the contract-management
* blueprint assembles. `store` is the only data-access dependency; entity
* ownership is unique per module to satisfy the resolver's ownership check.
*/
function platformModules() {
	return [
		{
			id: "store.core",
			name: "Embedded Store",
			version: "1.0.0",
			kind: "data-access",
			description: "Application-owned JSON store used by every business module.",
			scope: "platform",
			tags: ["cap:store.core", "storage"],
			supportedModes: ["embedded", "isolated"],
			entities: [],
			dependencies: []
		},
		{
			id: "user.management",
			name: "User Management",
			version: "1.2.0",
			kind: "business-capability",
			description: "Create and list application users with roles.",
			scope: "platform",
			tags: [
				"cap:user.list",
				"cap:user.create",
				"user",
				"identity"
			],
			supportedModes: ["embedded"],
			entities: ["User"],
			dependencies: [{
				moduleId: "store.core",
				range: "^1.0.0"
			}]
		},
		{
			id: "file.service",
			name: "File Service",
			version: "1.0.0",
			kind: "business-capability",
			description: "Upload, store and download files on the local filesystem.",
			scope: "platform",
			tags: [
				"cap:file.upload",
				"cap:file.download",
				"file"
			],
			supportedModes: ["embedded", "isolated"],
			entities: ["ContractFile"],
			dependencies: [{
				moduleId: "store.core",
				range: "^1.0.0"
			}],
			permissions: [{
				scope: "filesystem.write",
				level: "L1",
				reason: "persist uploaded files under the app data dir"
			}]
		},
		{
			id: "approval.workflow",
			name: "Approval Workflow",
			version: "1.1.0",
			kind: "workflow",
			description: "Record approval decisions and transition the target entity status.",
			scope: "platform",
			tags: [
				"cap:approval.decide",
				"workflow",
				"approval"
			],
			supportedModes: ["embedded"],
			entities: ["Approval"],
			dependencies: [{
				moduleId: "store.core",
				range: "^1.0.0"
			}, {
				moduleId: "notify.service",
				range: "^1.0.0"
			}]
		},
		{
			id: "notify.service",
			name: "Notification Service",
			version: "1.0.0",
			kind: "service",
			description: "Queue in-app notifications for downstream delivery.",
			scope: "platform",
			tags: ["cap:notify.send", "notification"],
			supportedModes: ["embedded", "external"],
			entities: ["Notification"],
			dependencies: [{
				moduleId: "store.core",
				range: "^1.0.0"
			}]
		},
		{
			id: "report.analytics",
			name: "Report Analytics",
			version: "1.0.0",
			kind: "technical-capability",
			description: "Aggregate contract counts and amounts for the dashboard.",
			scope: "platform",
			tags: [
				"cap:report.stats",
				"report",
				"search"
			],
			supportedModes: ["embedded"],
			entities: [],
			dependencies: [{
				moduleId: "store.core",
				range: "^1.0.0"
			}]
		},
		{
			id: "contract.local",
			name: "Contract (project-local)",
			version: "1.0.0",
			kind: "application-local-module",
			description: "Contract CRUD owned by the contract-management project; reuses shared modules.",
			scope: "project",
			tags: [
				"cap:contract.create",
				"cap:contract.list",
				"cap:contract.update",
				"cap:contract.delete",
				"contract"
			],
			supportedModes: ["embedded"],
			entities: ["Contract"],
			dependencies: [
				{
					moduleId: "store.core",
					range: "^1.0.0"
				},
				{
					moduleId: "user.management",
					range: "^1.2.0"
				},
				{
					moduleId: "file.service",
					range: "^1.0.0"
				}
			]
		}
	];
}
/** Register the whole seed catalog through the guarded factory. */
function seedPlatformModules(factory) {
	return platformModules().map((draft) => factory.create(draft, "create"));
}
/** Modules the CRM and project-management examples reuse to prove sharing. */
function crmModules() {
	return [{
		id: "crm.local",
		name: "CRM (project-local)",
		version: "1.0.0",
		kind: "application-local-module",
		description: "Customer and opportunity records; reuses user, file, notify, report.",
		scope: "project",
		tags: [
			"cap:customer.create",
			"cap:customer.list",
			"cap:customer.update",
			"cap:customer.delete",
			"crm"
		],
		supportedModes: ["embedded"],
		entities: ["Customer"],
		dependencies: [
			{
				moduleId: "store.core",
				range: "^1.0.0"
			},
			{
				moduleId: "user.management",
				range: "^1.2.0"
			},
			{
				moduleId: "file.service",
				range: "^1.0.0"
			},
			{
				moduleId: "report.analytics",
				range: "^1.0.0"
			}
		]
	}];
}
function projectTaskModules() {
	return [{
		id: "tasks.local",
		name: "Project Tasks (project-local)",
		version: "1.0.0",
		kind: "application-local-module",
		description: "Tasks and assignments; reuses user, notify, approval, report.",
		scope: "project",
		tags: [
			"cap:task.create",
			"cap:task.list",
			"cap:task.update",
			"cap:task.delete",
			"task"
		],
		supportedModes: ["embedded"],
		entities: ["Task"],
		dependencies: [
			{
				moduleId: "store.core",
				range: "^1.0.0"
			},
			{
				moduleId: "user.management",
				range: "^1.2.0"
			},
			{
				moduleId: "notify.service",
				range: "^1.0.0"
			},
			{
				moduleId: "approval.workflow",
				range: "^1.1.0"
			}
		]
	}];
}
//#endregion
//#region ../../src/blueprint/blueprint.ts
/** Validate structural integrity and surface unconfirmed business rules. */
function validateBlueprint(bp) {
	const errors = [];
	if (!bp.name) errors.push("blueprint.name is required");
	if (!bp.domain) errors.push("blueprint.domain is required");
	if (bp.roles.length === 0) errors.push("blueprint.roles must be non-empty");
	const entityNames = new Set(bp.entities.map((e) => e.name));
	const operationIds = new Set(bp.operations.map((o) => o.id));
	for (const rel of bp.relations) {
		if (!entityNames.has(rel.from)) errors.push(`relation.from references unknown entity '${rel.from}'`);
		if (!entityNames.has(rel.to)) errors.push(`relation.to references unknown entity '${rel.to}'`);
	}
	for (const op of bp.operations) if (!entityNames.has(op.entity)) errors.push(`operation ${op.id} references unknown entity '${op.entity}'`);
	for (const page of bp.pages) for (const opRef of page.operations) if (!operationIds.has(opRef)) errors.push(`page ${page.id} references unknown operation '${opRef}'`);
	for (const perm of bp.permissions) {
		if (!bp.roles.includes(perm.role)) errors.push(`permission references unknown role '${perm.role}'`);
		if (!operationIds.has(perm.operationId)) errors.push(`permission references unknown operation '${perm.operationId}'`);
	}
	for (const wf of bp.workflows) for (const step of wf.steps) if (!operationIds.has(step.operationId)) errors.push(`workflow ${wf.id} references unknown operation '${step.operationId}'`);
	const unconfirmed = [...bp.entities.filter((e) => e.provenance === "unconfirmed").map((e) => `entity:${e.name}`), ...bp.operations.filter((o) => o.provenance === "unconfirmed").map((o) => `operation:${o.id}`)];
	return {
		valid: errors.length === 0,
		errors,
		unconfirmed
	};
}
/** Throw when a blueprint is structurally unsound; unconfirmed items stay soft. */
function assertValidBlueprint(bp) {
	const result = validateBlueprint(bp);
	if (!result.valid) throw new StudioError("BLUEPRINT_INVALID", `blueprint '${bp.name}' is invalid`, { errors: result.errors });
}
/**
* Build the contract-management example blueprint. Some capabilities come from
* the shared platform catalog, some are project-local modules.
*/
function contractManagementBlueprint() {
	return {
		schemaVersion: "1.0.0",
		name: "contract-management",
		domain: "legal/contracts",
		roles: [
			"admin",
			"manager",
			"employee",
			"approver"
		],
		entities: [
			{
				name: "User",
				provenance: "user",
				fields: [
					{
						name: "id",
						type: "string"
					},
					{
						name: "name",
						type: "string",
						required: true
					},
					{
						name: "role",
						type: "enum",
						enumValues: [
							"admin",
							"manager",
							"employee",
							"approver"
						]
					}
				]
			},
			{
				name: "Contract",
				provenance: "user",
				fields: [
					{
						name: "id",
						type: "string"
					},
					{
						name: "title",
						type: "string",
						required: true
					},
					{
						name: "amount",
						type: "number",
						required: true
					},
					{
						name: "status",
						type: "enum",
						enumValues: [
							"draft",
							"pending",
							"approved",
							"rejected"
						]
					},
					{
						name: "ownerId",
						type: "reference",
						references: "User"
					}
				]
			},
			{
				name: "ContractFile",
				provenance: "user",
				fields: [
					{
						name: "id",
						type: "string"
					},
					{
						name: "contractId",
						type: "reference",
						references: "Contract"
					},
					{
						name: "path",
						type: "file"
					}
				]
			},
			{
				name: "Approval",
				provenance: "derived",
				fields: [
					{
						name: "id",
						type: "string"
					},
					{
						name: "contractId",
						type: "reference",
						references: "Contract"
					},
					{
						name: "approverId",
						type: "reference",
						references: "User"
					},
					{
						name: "decision",
						type: "enum",
						enumValues: ["approved", "rejected"]
					}
				]
			}
		],
		relations: [
			{
				from: "Contract",
				to: "User",
				cardinality: "many-to-one"
			},
			{
				from: "Approval",
				to: "Contract",
				cardinality: "many-to-one"
			},
			{
				from: "ContractFile",
				to: "Contract",
				cardinality: "many-to-one"
			}
		],
		operations: [
			op("user.list", "List users", "User", "list", "user.list", "user"),
			op("user.create", "Create user", "User", "create", "user.create", "user"),
			op("contract.create", "Create contract", "Contract", "create", "contract.create", "user"),
			op("contract.list", "Query contracts", "Contract", "list", "contract.list", "user"),
			op("contract.update", "Modify contract", "Contract", "update", "contract.update", "user"),
			op("contract.delete", "Delete contract", "Contract", "delete", "contract.delete", "user"),
			op("file.upload", "Upload contract file", "ContractFile", "custom", "file.upload", "user"),
			op("file.download", "Download contract file", "ContractFile", "custom", "file.download", "user"),
			op("contract.approve", "Approve contract", "Approval", "custom", "approval.decide", "derived"),
			op("contract.notify", "Notify on approval", "Contract", "custom", "notify.send", "derived"),
			op("contract.stats", "Contract statistics", "Contract", "custom", "report.stats", "ai-recommended")
		],
		pages: [
			{
				id: "contract-list",
				name: "Contracts",
				pattern: "list",
				entity: "Contract",
				operations: ["contract.list"]
			},
			{
				id: "contract-detail",
				name: "Contract Detail",
				pattern: "detail",
				entity: "Contract",
				operations: ["contract.list", "file.download"]
			},
			{
				id: "contract-create",
				name: "New Contract",
				pattern: "create-form",
				entity: "Contract",
				operations: ["contract.create", "file.upload"]
			},
			{
				id: "contract-approval",
				name: "Approvals",
				pattern: "approval",
				entity: "Contract",
				operations: ["contract.approve", "contract.notify"]
			},
			{
				id: "dashboard",
				name: "Dashboard",
				pattern: "dashboard",
				entity: "Contract",
				operations: ["contract.stats"]
			}
		],
		permissions: [
			{
				role: "employee",
				operationId: "contract.create"
			},
			{
				role: "employee",
				operationId: "contract.list"
			},
			{
				role: "approver",
				operationId: "contract.approve"
			},
			{
				role: "manager",
				operationId: "contract.list"
			},
			{
				role: "admin",
				operationId: "user.create"
			}
		],
		workflows: [{
			id: "contract-approval-flow",
			name: "Contract Approval",
			steps: [
				{ operationId: "contract.create" },
				{ operationId: "contract.notify" },
				{
					operationId: "contract.approve",
					approval: true
				}
			]
		}],
		integrations: [],
		nonFunctional: {
			availability: "best-effort",
			dataIsolation: "per-project"
		},
		deployment: "docker-compose",
		acceptanceCriteria: [
			"create contract",
			"upload file",
			"approve contract",
			"view statistics",
			"runs without Cordis/Harness"
		],
		version: "1.0.0"
	};
}
function op(id, name, entity, verb, capability, provenance) {
	return {
		id,
		name,
		entity,
		verb,
		capability,
		provenance
	};
}
/**
* CRM blueprint. It reuses the shared `user`, `file`, `report` and `store`
* modules and adds a project-local `crm.local`, proving that different
* applications assemble the same atomic modules over different business data.
*/
function crmBlueprint() {
	return {
		schemaVersion: "1.0.0",
		name: "crm",
		domain: "sales/customers",
		roles: [
			"admin",
			"sales",
			"manager"
		],
		entities: [{
			name: "User",
			provenance: "user",
			fields: [{
				name: "id",
				type: "string"
			}, {
				name: "name",
				type: "string"
			}]
		}, {
			name: "Customer",
			provenance: "user",
			fields: [
				{
					name: "id",
					type: "string"
				},
				{
					name: "company",
					type: "string",
					required: true
				},
				{
					name: "ownerId",
					type: "reference",
					references: "User"
				}
			]
		}],
		relations: [{
			from: "Customer",
			to: "User",
			cardinality: "many-to-one"
		}],
		operations: [
			op("user.list", "List users", "User", "list", "user.list", "user"),
			op("customer.create", "Create customer", "Customer", "create", "customer.create", "user"),
			op("customer.list", "List customers", "Customer", "list", "customer.list", "user"),
			op("file.upload", "Attach document", "Customer", "custom", "file.upload", "user"),
			op("customer.stats", "Pipeline stats", "Customer", "custom", "report.stats", "derived")
		],
		pages: [
			{
				id: "customer-list",
				name: "Customers",
				pattern: "list",
				entity: "Customer",
				operations: ["customer.list"]
			},
			{
				id: "customer-create",
				name: "New Customer",
				pattern: "create-form",
				entity: "Customer",
				operations: ["customer.create", "file.upload"]
			},
			{
				id: "pipeline",
				name: "Pipeline",
				pattern: "dashboard",
				entity: "Customer",
				operations: ["customer.stats"]
			}
		],
		permissions: [
			{
				role: "sales",
				operationId: "customer.create"
			},
			{
				role: "sales",
				operationId: "customer.list"
			},
			{
				role: "admin",
				operationId: "user.list"
			}
		],
		workflows: [],
		integrations: [],
		nonFunctional: { dataIsolation: "per-project" },
		deployment: "docker-compose",
		acceptanceCriteria: [
			"create customer",
			"attach document",
			"runs without Cordis/Harness"
		],
		version: "1.0.0"
	};
}
//#endregion
//#region ../../src/resolver/dependency-resolver.ts
const LEVEL_ORDER = {
	L0: 0,
	L1: 1,
	L2: 2,
	L3: 3
};
/**
* Deterministic module dependency resolver: version selection, cycle and
* conflict detection, and policy checks (license, permission, data ownership,
* runtime). It is the engine the LLM is never allowed to bypass.
*/
function resolveDependencies(registry, roots, options = {}) {
	const requestedRanges = /* @__PURE__ */ new Map();
	const chosenMode = /* @__PURE__ */ new Map();
	const queue = roots.map((r) => ({
		...r,
		mode: r.mode ?? options.requiredMode ?? "embedded"
	}));
	const resolved = /* @__PURE__ */ new Map();
	for (const root of queue) {
		pushRange(requestedRanges, root.moduleId, root.range);
		chosenMode.set(root.moduleId, mergeMode(chosenMode.get(root.moduleId), root.mode));
	}
	while (queue.length > 0) {
		const current = queue.shift();
		const record = selectFor(requestedRanges.get(current.moduleId) ?? [current.range], registry, current.moduleId);
		if (!record) throw new StudioError("VERSION_NOT_FOUND", `cannot satisfy ${current.moduleId} ${[...requestedRanges.get(current.moduleId) ?? []].join(" ")}`, { moduleId: current.moduleId });
		const manifest = record.manifest;
		if (options.enforceVerified && !manifest.source.runtimeVerified) throw new StudioError("UNVERIFIED_MODULE", `module ${manifest.module.id} is not runtime-verified and cannot be assembled`, { moduleId: manifest.module.id });
		resolved.set(manifest.module.id, manifest);
		for (const dep of manifest.dependencies) {
			pushRange(requestedRanges, dep.moduleId, dep.range);
			const childMode = dep.optional ? void 0 : current.mode;
			if (childMode) chosenMode.set(dep.moduleId, mergeMode(chosenMode.get(dep.moduleId), childMode));
			if (!resolved.has(dep.moduleId)) queue.push({
				moduleId: dep.moduleId,
				range: dep.range,
				mode: childMode ?? "embedded"
			});
		}
	}
	const graph = buildGraph(resolved);
	const order = topoSort(graph, resolved);
	detectCycles(graph, order, resolved.size);
	const warnings = [];
	applyPolicyChecks(resolved, chosenMode, options, warnings);
	detectDataOwnershipConflicts(resolved);
	return {
		graph,
		order,
		lockfile: order.map((id) => {
			const manifest = resolved.get(id);
			return {
				moduleId: id,
				version: manifest.module.version,
				integrity: manifest.integrity,
				sourceType: manifest.source.type,
				contractVersion: manifest.compatibility.contractVersion
			};
		}),
		resolved,
		warnings
	};
}
function selectFor(ranges, registry, id) {
	const matching = registry.versions(id).filter((version) => ranges.every((range) => satisfies(version, range)));
	if (matching.length === 0) return registry.selectVersion(id, ranges[0] ?? "*");
	return registry.get(id, matching[matching.length - 1]);
}
function buildGraph(resolved) {
	const edges = [];
	for (const manifest of resolved.values()) for (const dep of manifest.dependencies) if (resolved.has(dep.moduleId)) edges.push({
		from: manifest.module.id,
		to: dep.moduleId,
		range: dep.range
	});
	return edges;
}
function topoSort(graph, nodes) {
	const indegree = /* @__PURE__ */ new Map();
	const adjacency = /* @__PURE__ */ new Map();
	for (const id of nodes.keys()) indegree.set(id, 0);
	for (const edge of graph) {
		adjacency.set(edge.from, [...adjacency.get(edge.from) ?? [], edge.to]);
		indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
	}
	const ready = [...nodes.keys()].filter((id) => (indegree.get(id) ?? 0) === 0).sort();
	const order = [];
	while (ready.length > 0) {
		const node = ready.shift();
		order.push(node);
		for (const next of adjacency.get(node) ?? []) {
			const remaining = (indegree.get(next) ?? 0) - 1;
			indegree.set(next, remaining);
			if (remaining === 0) {
				ready.push(next);
				ready.sort();
			}
		}
	}
	return order;
}
function detectCycles(graph, order, total) {
	if (order.length === total) return;
	const adjacency = /* @__PURE__ */ new Map();
	for (const edge of graph) adjacency.set(edge.from, [...adjacency.get(edge.from) ?? [], edge.to]);
	const state = /* @__PURE__ */ new Map();
	const stack = [];
	for (const start of adjacency.keys()) if (walk(start, adjacency, state, stack)) break;
	if (stack.length > 0) throw new StudioError("CYCLIC_DEPENDENCY", `cyclic module dependency: ${stack.join(" -> ")}`, { cycle: [...stack] });
}
function walk(node, adjacency, state, stack) {
	const mark = state.get(node);
	if (mark === "visiting") {
		stack.push(node);
		return true;
	}
	if (mark === "done") return false;
	state.set(node, "visiting");
	for (const next of adjacency.get(node) ?? []) if (walk(next, adjacency, state, stack)) {
		stack.push(node);
		return true;
	}
	state.set(node, "done");
	return false;
}
function applyPolicyChecks(resolved, modes, options, warnings) {
	const maxLevel = options.maxPermissionLevel ? LEVEL_ORDER[options.maxPermissionLevel] : void 0;
	const allowed = options.allowedLicenses && options.allowedLicenses.length > 0 ? new Set(options.allowedLicenses) : void 0;
	for (const manifest of resolved.values()) {
		if (options.forbidLLM && manifest.runtime.requiresLLM) throw new StudioError("RUNTIME_INCOMPATIBLE", `${manifest.module.id} requires an LLM but the app forbids it`, { moduleId: manifest.module.id });
		if (options.forbidCordis && manifest.runtime.requiresCordis) throw new StudioError("RUNTIME_INCOMPATIBLE", `${manifest.module.id} requires Cordis but the app forbids it`, { moduleId: manifest.module.id });
		const mode = modes.get(manifest.module.id) ?? "embedded";
		if (!manifest.runtime.supportedModes.includes(mode)) throw new StudioError("RUNTIME_INCOMPATIBLE", `${manifest.module.id}@${manifest.module.version} does not support mode '${mode}'`, {
			moduleId: manifest.module.id,
			supported: manifest.runtime.supportedModes
		});
		if (allowed && !allowed.has(manifest.license)) throw new StudioError("LICENSE_CONFLICT", `${manifest.module.id} uses disallowed license ${manifest.license}`, {
			moduleId: manifest.module.id,
			license: manifest.license
		});
		for (const perm of manifest.permissions) {
			const level = LEVEL_ORDER[perm.level];
			if (maxLevel !== void 0 && level > maxLevel) throw new StudioError("PERMISSION_CONFLICT", `${manifest.module.id} requests ${perm.level} '${perm.scope}' exceeding policy cap ${options.maxPermissionLevel}`, {
				moduleId: manifest.module.id,
				scope: perm.scope,
				level: perm.level
			});
			if (perm.level === "L2" || perm.level === "L3") warnings.push(`${manifest.module.id}: ${perm.level} permission '${perm.scope}' requires explicit grant at runtime`);
		}
	}
}
function detectDataOwnershipConflicts(resolved) {
	const ownerByEntity = /* @__PURE__ */ new Map();
	for (const manifest of resolved.values()) {
		if (manifest.data.ownership !== "application") continue;
		for (const entity of manifest.data.entities ?? []) {
			const existing = ownerByEntity.get(entity);
			if (existing && existing !== manifest.module.id) throw new StudioError("DATA_OWNERSHIP_CONFLICT", `entity '${entity}' is owned by both ${existing} and ${manifest.module.id}`, {
				entity,
				owners: [existing, manifest.module.id]
			});
			ownerByEntity.set(entity, manifest.module.id);
		}
	}
}
function pushRange(map, id, range) {
	const list = map.get(id) ?? [];
	if (!list.includes(range)) list.push(range);
	map.set(id, list);
}
function mergeMode(current, next) {
	if (!current) return next;
	const rank = {
		embedded: 0,
		isolated: 1,
		"isolated-container": 2,
		external: 3
	};
	return rank[next] >= rank[current] ? next : current;
}
//#endregion
//#region ../../src/assembly/assembly-engine.ts
/**
* Turn a blueprint into a concrete, dependency-resolved assembly plan. Every
* step is deterministic: capability tokens are matched to registered modules,
* gaps are reported rather than silently stubbed, then the resolver validates
* the whole closure before anything is generated.
*/
function assembleBlueprint(registry, blueprint, projectId, options = {}) {
	assertValidBlueprint(blueprint);
	const providerIndex = buildProviderIndex(registry);
	const operationBindings = {};
	const missingMap = /* @__PURE__ */ new Map();
	const matched = [];
	const entityOwners = {};
	for (const operation of blueprint.operations) {
		const provider = providerIndex.get(operation.capability);
		if (!provider) {
			const entry = missingMap.get(operation.capability) ?? {
				capability: operation.capability,
				operations: [],
				suggestion: suggestModuleId(operation)
			};
			entry.operations.push(operation.id);
			missingMap.set(operation.capability, entry);
			continue;
		}
		operationBindings[operation.id] = provider.module.id;
		matched.push({
			capability: operation.capability,
			moduleId: provider.module.id,
			version: provider.module.version
		});
	}
	const roots = [...new Set(matched.map((m) => m.moduleId))];
	if (roots.length === 0) throw new StudioError("ASSEMBLY_FAILED", `blueprint '${blueprint.name}' matched no modules`, { missing: [...missingMap.keys()] });
	let resolution;
	try {
		resolution = resolveDependencies(registry, roots.map((id) => ({
			moduleId: id,
			range: "*"
		})), {
			enforceVerified: true,
			...options
		});
	} catch (error) {
		if (error instanceof StudioError && (error.code === "VERSION_NOT_FOUND" || error.code === "UNVERIFIED_MODULE")) throw new StudioError("ASSEMBLY_FAILED", `assembly of '${blueprint.name}' failed during dependency resolution`, {
			cause: error.code,
			detail: error.message
		});
		throw error;
	}
	const bindings = [];
	for (const [moduleId, manifest] of resolution.resolved) {
		const binding = registry.bind(projectId, moduleId, manifest.module.version, pickMode(manifest));
		bindings.push(binding);
		for (const entity of manifest.data.entities ?? []) entityOwners[entity] = moduleId;
	}
	return {
		projectId,
		blueprintName: blueprint.name,
		operationBindings,
		roots,
		matched,
		missing: [...missingMap.values()],
		resolution,
		bindings,
		warnings: resolution.warnings,
		entityOwners
	};
}
function buildProviderIndex(registry) {
	const index = /* @__PURE__ */ new Map();
	for (const record of registry.list()) {
		for (const tag of record.manifest.tags ?? []) if (tag.startsWith("cap:")) index.set(tag.slice(4), record.manifest);
		index.set(record.manifest.module.id, record.manifest);
	}
	return index;
}
function pickMode(manifest) {
	if (manifest.runtime.supportedModes.includes("isolated")) return "isolated";
	return manifest.runtime.supportedModes[0] ?? "embedded";
}
function suggestModuleId(operation) {
	if (operation.verb === "custom") return `author a module tagged cap:${operation.capability}`;
	return `extend an existing CRUD module with verb '${operation.verb}' on entity '${operation.entity}'`;
}
//#endregion
//#region ../../src/generator/application-generator.ts
/**
* Generate a fully independent application project on disk: its own manifest,
* lockfile, standalone runtime copy, config, migrations, tests and deploy files.
*/
function generateApplication(plan, blueprint, options) {
	const dir = join(options.outDir, blueprint.name);
	if (existsSync(dir)) {
		if (!existsSync(join(dir, "app.manifest.json"))) throw new StudioError("GENERATION_FAILED", `target directory ${dir} exists and is not a generated app`);
	}
	mkdirSync(dir, { recursive: true });
	const routes = blueprint.operations.filter((op) => plan.operationBindings[op.id]).map((op) => routeFor(op, blueprint, plan));
	const manifest = {
		schemaVersion: "1.0.0",
		name: blueprint.name,
		version: blueprint.version,
		port: options.port ?? 4310,
		entities: blueprint.entities.map((e) => ({
			name: e.name,
			fields: e.fields
		})),
		operations: routes,
		assembledModules: plan.resolution.lockfile.map((entry) => ({
			moduleId: entry.moduleId,
			version: entry.version,
			integrity: entry.integrity,
			sourceType: entry.sourceType
		})),
		permissions: blueprint.permissions,
		workflows: blueprint.workflows,
		seedUsers: options.seedUsers ?? defaultSeedUsers(),
		independence: {
			requiresHarness: false,
			requiresCordis: false,
			requiresLLM: false,
			runtimeDependencies: []
		}
	};
	const files = [];
	writeFile(dir, "app.manifest.json", JSON.stringify(manifest, null, 2), files);
	writeFile(dir, "application.lock.json", JSON.stringify({
		lockfileVersion: 1,
		projectId: options.projectId,
		resolved: plan.resolution.lockfile,
		graph: plan.resolution.graph
	}, null, 2), files);
	writeFile(dir, "package.json", JSON.stringify(appPackageJson(blueprint.name), null, 2), files);
	copyRuntime(dir, files, options.runtimeTemplate ?? defaultRuntimeTemplate());
	writeFile(dir, "config/default.json", JSON.stringify({
		port: manifest.port,
		dataDir: "./data",
		auth: { strategy: "bearer-session" }
	}, null, 2), files);
	writeFile(dir, "migrations/0001_init.sql", generateMigrations(blueprint), files);
	writeFile(dir, "permissions/rbac.json", JSON.stringify(blueprint.permissions, null, 2), files);
	writeFile(dir, "workflows/workflows.json", JSON.stringify(blueprint.workflows, null, 2), files);
	writeFile(dir, "deploy/Dockerfile", generateDockerfile(blueprint.name), files);
	writeFile(dir, "docker-compose.yml", generateCompose(blueprint.name, manifest.port), files);
	writeFile(dir, ".env.example", "PORT=4310\nDATA_DIR=./data\n# External services (only if the app integrates them):\n# DATABASE_URL=\n", files);
	writeFile(dir, "tests/app.spec.mjs", generateAppTest(blueprint.name), files);
	writeFile(dir, "README.md", generateReadme(manifest, plan), files);
	return {
		dir,
		files,
		routeCount: routes.length,
		manifest
	};
}
function routeFor(op, blueprint, plan) {
	const entity = op.entity;
	const collection = pluralize(entity.toLowerCase());
	const capability = plan.operationBindings[op.id] ? op.capability : "";
	const roles = blueprint.permissions.filter((p) => p.operationId === op.id).map((p) => p.role);
	const base = {
		id: op.id,
		capability,
		entity,
		roles,
		requiresAuth: true
	};
	switch (op.verb) {
		case "create": return {
			...base,
			method: "POST",
			path: `/${collection}`
		};
		case "list": return {
			...base,
			method: "GET",
			path: `/${collection}`
		};
		case "read": return {
			...base,
			method: "GET",
			path: `/${collection}/:id`
		};
		case "update": return {
			...base,
			method: "PUT",
			path: `/${collection}/:id`
		};
		case "delete": return {
			...base,
			method: "DELETE",
			path: `/${collection}/:id`
		};
		default: return {
			...base,
			method: methodFor(capability),
			path: pathFor(op, capability, collection)
		};
	}
}
function methodFor(capability) {
	if (capability === "file.download" || capability === "report.stats") return "GET";
	return "POST";
}
function pathFor(op, capability, collection) {
	if (capability === "file.upload") return "/files";
	if (capability === "file.download") return "/files/:id";
	if (capability === "approval.decide") return "/approvals";
	if (capability === "notify.send") return "/notifications";
	if (capability === "report.stats") return "/reports/stats";
	return `/${collection}/${op.id}`;
}
/** The runtime template beside this generator, for a caller that names none. */
function defaultRuntimeTemplate() {
	return join(dirname(fileURLToPath(import.meta.url)), "..", "runtime", "app-server.ts");
}
/**
* Copy the standalone runtime into one generated project.
* @param dir - the generated project directory.
* @param files - the project's file list, appended to.
* @param template - absolute path of the runtime template to copy.
*/
function copyRuntime(dir, files, template) {
	writeFile(dir, "server.ts", readFileSync(template, "utf8"), files);
}
function writeFile(dir, rel, content, files) {
	const abs = join(dir, rel);
	const parent = dirname(abs);
	if (!existsSync(parent)) mkdirSync(parent, { recursive: true });
	writeFileSync(abs, content.endsWith("\n") ? content : content + "\n", "utf8");
	files.push(rel);
}
function appPackageJson(name) {
	return {
		name: `generated-${name}`,
		version: "1.0.0",
		private: true,
		type: "module",
		description: `Application generated by App Studio from the '${name}' blueprint.`,
		engines: { node: ">=22.6.0" },
		scripts: {
			start: "node server.ts",
			test: "node --test tests/"
		},
		dependencies: {}
	};
}
function generateMigrations(blueprint) {
	const lines = ["-- Generated schema for platform-managed metadata is separate from this app-owned business schema."];
	for (const entity of blueprint.entities) {
		const cols = entity.fields.map((field) => `  "${field.name}" ${sqlType(field)}`).join(",\n");
		lines.push(`CREATE TABLE IF NOT EXISTS "${pluralize(entity.name.toLowerCase())}" (\n${cols}\n);`);
	}
	return lines.join("\n");
}
function sqlType(field) {
	switch (field.type) {
		case "number": return "NUMERIC";
		case "boolean": return "BOOLEAN";
		case "date": return "TIMESTAMPTZ";
		case "reference": return "TEXT REFERENCES \"" + pluralize((field.references ?? "").toLowerCase()) + "\"(\"id\")";
		default: return "TEXT";
	}
}
function generateDockerfile(name) {
	return `# Independent image: no Harness, no Cordis, no LLM sidecar.
FROM node:24-alpine
WORKDIR /app
COPY . .
ENV NODE_ENV=production
EXPOSE 4310
CMD ["node", "server.ts"]
`;
}
function generateCompose(name, port) {
	return `services:
  ${name}:
    build: .
    ports:
      - "${port}:${port}"
    environment:
      - PORT=${port}
    volumes:
      - ./data:/app/data
    restart: unless-stopped
`;
}
function generateAppTest(name) {
	return `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const PORT = 4399;
const base = \`http://127.0.0.1:\${PORT}\`;

async function start() {
  const child = spawn(process.execPath, [join(process.cwd(), 'server.ts')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(base + '/healthz'); if (r.ok) return child; } catch { /* not up yet */ }
    await new Promise((res) => setTimeout(res, 100));
  }
  child.kill();
  throw new Error('server did not start');
}

test('${name} app runs independently', async () => {
  const child = await start();
  try {
    const login = await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'alice' }) })).json();
    assert.ok(login.token, 'login returns a token');
    const health = await (await fetch(base + '/healthz')).json();
    assert.equal(health.app, '${name}');
    assert.ok(existsSync(join(process.cwd(), 'application.lock.json')));
  } finally {
    child.kill();
  }
});
`;
}
function defaultSeedUsers() {
	return [
		{
			id: "u-admin",
			username: "admin",
			role: "admin"
		},
		{
			id: "u-alice",
			username: "alice",
			role: "employee"
		},
		{
			id: "u-bob",
			username: "bob",
			role: "approver"
		},
		{
			id: "u-mgr",
			username: "manager",
			role: "manager"
		}
	];
}
function pluralize(word) {
	if (word.endsWith("s")) return word + "es";
	if (word.endsWith("y")) return word.slice(0, -1) + "ies";
	return word + "s";
}
function generateReadme(manifest, plan) {
	const moduleRows = manifest.assembledModules.map((m) => `| ${m.moduleId} | ${m.version} | ${m.sourceType} |`).join("\n");
	return `# ${manifest.name}

Generated by DeepSeek App Studio. This project is fully independent: it does
not require DeepSeekHarness, Cordis, the Studio Server or an LLM at runtime.

## Run

\`\`\`bash
node server.ts        # or: npm start
\`\`\`

The server reads \`app.manifest.json\` and \`application.lock.json\` and persists to \`./data\`.

## Assembled modules

| Module | Version | Source |
|---|---|---|
${moduleRows}

## Routes

${manifest.operations.map((r) => `- ${r.method} ${r.path}  (capability: ${r.capability}, roles: ${r.roles.join(",") || "any"})`).join("\n")}

## Independence

- requiresHarness: ${manifest.independence.requiresHarness}
- requiresCordis: ${manifest.independence.requiresCordis}
- requiresLLM: ${manifest.independence.requiresLLM}
- npm dependencies: ${manifest.independence.runtimeDependencies.length}

Assembly matched ${plan.matched.length} capabilities; ${plan.missing.length} were missing.
`;
}
//#endregion
//#region ../../src/studio.ts
/** Thin facade wiring registry + factory and persisting state under `.studio`. */
var Studio = class {
	registry;
	factory;
	rootDir;
	constructor(options) {
		this.rootDir = options.rootDir;
		const stateDir = join(options.rootDir, ".studio");
		if (!existsSync(stateDir)) mkdirSync(stateDir, { recursive: true });
		this.registry = new ModuleRegistry(join(stateDir, "registry.json"));
		this.factory = new ModuleFactory(this.registry, join(stateDir, "jobs.json"));
	}
	/** Register the shared + example-local atomic modules. */
	seedCatalog() {
		const before = this.registry.list().length;
		seedPlatformModules(this.factory);
		crmModules().forEach((draft) => this.factory.create(draft, "create"));
		projectTaskModules().forEach((draft) => this.factory.create(draft, "create"));
		return this.registry.list().length - before;
	}
	/** Catalogue discovered capability candidates (kept unverified). */
	importCandidates(candidates) {
		let added = 0;
		for (const candidate of candidates) try {
			this.factory.fromCandidate(candidate);
			added += 1;
		} catch {}
		return added;
	}
	assemble(blueprint, projectId) {
		return assembleBlueprint(this.registry, blueprint, projectId);
	}
	generate(plan, blueprint, options) {
		return generateApplication(plan, blueprint, {
			...options,
			projectId: plan.projectId
		});
	}
};
//#endregion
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
const name = "assembly-workbench";
const inject = ["tools", "webServer"];
const studioRoot = process.env.DSH_APP_STUDIO_HOME ?? join(homedir(), ".dsh", "app-studio");
const outDir = process.env.DSH_APP_STUDIO_OUT ?? join(studioRoot, "generated-apps");
const BASE = "/app-studio";
const API = {
	blueprints: `${BASE}/api/blueprints`,
	modules: `${BASE}/api/modules`,
	assemble: `${BASE}/api/assemble`,
	generate: `${BASE}/api/generate`,
	apps: `${BASE}/api/apps`
};
/** Blueprint assembled when a caller names none. */
const DEFAULT_BLUEPRINT = "contract-management";
const BLUEPRINTS = {
	"contract-management": contractManagementBlueprint,
	crm: crmBlueprint
};
let studio;
function getStudio() {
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
function asHarnessError(error) {
	if (error instanceof HarnessError) return error;
	if (isStudioError(error)) return new HarnessError(error.message, error.code, { cause: error });
	return new HarnessError(error instanceof Error ? error.message : String(error), "APP_STUDIO_FAILED", { cause: error });
}
function capabilitiesOf(m) {
	const caps = (m.tags ?? []).filter((t) => t.startsWith("cap:")).map((t) => t.slice(4));
	return [...new Set([m.module.id, ...caps])];
}
function moduleView(record) {
	const m = record.manifest;
	return {
		id: m.module.id,
		name: m.module.name,
		version: m.module.version,
		kind: m.module.kind,
		description: m.module.description,
		scope: m.scope,
		tags: m.tags ?? [],
		capabilities: capabilitiesOf(m),
		dependencies: m.dependencies.map((d) => ({
			moduleId: d.moduleId,
			range: d.range,
			optional: !!d.optional
		})),
		runtime: m.runtime,
		data: m.data,
		license: m.license,
		integrity: m.integrity,
		verified: m.source.runtimeVerified,
		tests: m.tests,
		registeredAt: record.registeredAt
	};
}
function graphOf(plan) {
	const byId = /* @__PURE__ */ new Map();
	for (const r of getStudio().registry.list()) byId.set(r.manifest.module.id, r.manifest);
	const order = plan.resolution.order;
	const layer = new Map(order.map((id, i) => [id, i]));
	const nodes = order.map((id) => {
		const m = byId.get(id);
		return {
			id,
			version: m?.module.version ?? "",
			kind: m?.module.kind ?? "",
			layer: layer.get(id) ?? 0,
			verified: m?.source.runtimeVerified ?? false
		};
	});
	const edges = [];
	for (const id of order) for (const dep of byId.get(id)?.dependencies ?? []) if (order.includes(dep.moduleId)) edges.push({
		from: id,
		to: dep.moduleId
	});
	return {
		nodes,
		edges
	};
}
function planView(plan) {
	return {
		blueprint: plan.blueprintName,
		matched: plan.matched,
		missing: plan.missing.map((m) => ({
			capability: m.capability,
			operations: m.operations,
			suggestion: m.suggestion
		})),
		order: plan.resolution.order,
		warnings: plan.warnings,
		entityOwners: plan.entityOwners,
		lockfile: plan.resolution.lockfile,
		graph: graphOf(plan)
	};
}
/** Generated application projects on disk, as the panel lists them. */
function appsView() {
	const apps = [];
	if (!existsSync(outDir)) return apps;
	for (const name of readdirSync(outDir)) {
		const manifestPath = join(outDir, name, "app.manifest.json");
		if (!existsSync(manifestPath)) continue;
		let meta;
		try {
			meta = JSON.parse(readFileSync(manifestPath, "utf8"));
		} catch (error) {
			log("warn", "apps", `unreadable manifest in ${name}: ${error.message}`);
			continue;
		}
		apps.push({
			name,
			dir: join(outDir, name),
			app: str(meta.name, name),
			modules: asArray(meta.assembledModules).map(moduleLabel).filter((label) => label !== "")
		});
	}
	return apps;
}
function blueprintSummary(id, bp) {
	return {
		id,
		name: bp.name,
		domain: bp.domain,
		roles: bp.roles,
		entities: bp.entities.map((e) => e.name),
		operations: bp.operations.map((o) => ({
			id: o.id,
			capability: o.capability,
			verb: o.verb
		})),
		pages: bp.pages.map((p) => ({
			id: p.id,
			name: p.name,
			pattern: p.pattern
		})),
		workflows: bp.workflows.map((w) => w.name),
		version: bp.version
	};
}
/** Allowed operation verbs, page patterns and field types for blueprint coercion. */
const VERBS = new Set([
	"create",
	"read",
	"update",
	"delete",
	"list",
	"custom"
]);
const PATTERNS = new Set([
	"list",
	"detail",
	"create-form",
	"edit-form",
	"dashboard",
	"approval",
	"custom"
]);
const FIELD_TYPES = new Set([
	"string",
	"number",
	"boolean",
	"date",
	"enum",
	"reference",
	"file"
]);
function str(v, fallback = "") {
	return typeof v === "string" ? v : fallback;
}
function asArray(v) {
	return Array.isArray(v) ? v : [];
}
/**
* One `moduleId@version` label from an application manifest's assembled-module
* entry; an entry this cannot read contributes nothing.
* @param entry - one `assembledModules` member of a generated application's manifest.
* @returns the label, or an empty string when the entry names no module.
*/
function moduleLabel(entry) {
	if (typeof entry === "string") return entry;
	if (typeof entry !== "object" || entry === null) return "";
	const record = entry;
	const id = str(record.moduleId);
	if (id === "") return "";
	const version = str(record.version);
	return version === "" ? id : `${id}@${version}`;
}
function fieldType(v) {
	return FIELD_TYPES.has(str(v)) ? str(v) : "string";
}
/**
* Coerce an untrusted object (model JSON or a posted blueprint) into a
* structurally valid Blueprint so the deterministic engine runs on sound input.
* Model choices keep provenance `ai-recommended`.
*/
function normalizeBlueprint(parsed) {
	const name = str(parsed.name).replace(/\s+/g, "-") || "ai-app";
	const roles = [...new Set(asArray(parsed.roles).map((r) => str(r)).filter(Boolean))];
	if (roles.length === 0) roles.push("user");
	const entities = [];
	const seenEntities = /* @__PURE__ */ new Set();
	const addEntity = (n) => {
		if (n && !seenEntities.has(n)) {
			seenEntities.add(n);
			entities.push({
				name: n,
				provenance: "ai-recommended",
				fields: [{
					name: "id",
					type: "string"
				}]
			});
		}
	};
	for (const raw of asArray(parsed.entities)) {
		const o = raw;
		const n = str(o?.name);
		if (!n || seenEntities.has(n)) continue;
		seenEntities.add(n);
		const fields = asArray(o?.fields).map((f) => {
			const fo = f;
			const type = fieldType(fo?.type);
			return {
				name: str(fo?.name, "field") || "field",
				type,
				...fo?.required === true ? { required: true } : {},
				...type === "enum" ? { enumValues: asArray(fo?.enumValues).map(String) } : {},
				...str(fo?.references) ? { references: str(fo?.references) } : {}
			};
		});
		entities.push({
			name: n,
			provenance: "ai-recommended",
			fields: fields.length > 0 ? fields : [{
				name: "id",
				type: "string"
			}]
		});
	}
	const opVerb = (v) => VERBS.has(str(v)) ? str(v) : "custom";
	const operations = [];
	const seenOps = /* @__PURE__ */ new Set();
	for (const raw of asArray(parsed.operations)) {
		const o = raw;
		let id = str(o?.id) || `${str(o?.entity, "record").toLowerCase()}.${str(o?.verb, "custom")}`;
		if (seenOps.has(id)) continue;
		seenOps.add(id);
		const entity = str(o?.entity) || entities[0]?.name || "Record";
		addEntity(entity);
		operations.push({
			id,
			name: str(o?.name, id) || id,
			entity,
			verb: opVerb(o?.verb),
			capability: str(o?.capability, id) || id,
			provenance: "ai-recommended"
		});
	}
	if (operations.length === 0) {
		const base = entities[0]?.name ?? "Record";
		addEntity(base);
		for (const verb of ["create", "list"]) operations.push({
			id: `${base.toLowerCase()}.${verb}`,
			name: `${verb} ${base}`,
			entity: base,
			verb,
			capability: `${base.toLowerCase()}.${verb}`,
			provenance: "ai-recommended"
		});
	}
	const pagePattern = (v) => PATTERNS.has(str(v)) ? str(v) : "list";
	const pages = [];
	const seenPages = /* @__PURE__ */ new Set();
	for (const raw of asArray(parsed.pages)) {
		const p = raw;
		const id = str(p?.id) || `page.${pages.length + 1}`;
		if (seenPages.has(id)) continue;
		seenPages.add(id);
		const ops = asArray(p?.operations).map(String).filter((x) => seenOps.has(x));
		pages.push({
			id,
			name: str(p?.name, id) || id,
			pattern: pagePattern(p?.pattern),
			entity: seenEntities.has(str(p?.entity)) ? str(p?.entity) : entities[0]?.name ?? "Record",
			operations: ops
		});
	}
	const relations = asArray(parsed.relations).map((r) => r).filter((r) => seenEntities.has(str(r?.from)) && seenEntities.has(str(r?.to))).map((r) => ({
		from: str(r?.from),
		to: str(r?.to),
		cardinality: str(r?.cardinality) === "one-to-one" || str(r?.cardinality) === "many-to-many" ? str(r?.cardinality) : "one-to-many"
	}));
	const permissions = asArray(parsed.permissions).map((x) => x).filter((x) => roles.includes(str(x?.role)) && seenOps.has(str(x?.operationId))).map((x) => ({
		role: str(x?.role),
		operationId: str(x?.operationId)
	}));
	const workflows = asArray(parsed.workflows).map((w) => w).map((w, i) => ({
		id: str(w?.id) || `wf.${i + 1}`,
		name: str(w?.name, "Workflow") || "Workflow",
		steps: asArray(w?.steps).map((s) => s).filter((s) => seenOps.has(str(s?.operationId))).map((s) => ({
			operationId: str(s?.operationId),
			...s?.approval === true ? { approval: true } : {}
		}))
	})).filter((w) => w.steps.length > 0);
	const acceptance = asArray(parsed.acceptanceCriteria).map(String).filter(Boolean);
	return {
		schemaVersion: "1.0.0",
		name,
		domain: str(parsed.domain, "general") || "general",
		roles,
		entities,
		relations,
		operations,
		pages,
		permissions,
		workflows,
		integrations: [],
		nonFunctional: { dataIsolation: "per-project" },
		deployment: "docker-compose",
		acceptanceCriteria: acceptance.length > 0 ? acceptance : ["runs without Cordis/Harness"],
		version: "1.0.0"
	};
}
/**
* Resolve one blueprint from text: a preset id, or Blueprint JSON the
* deterministic engine can coerce. Anything else is a caller error.
* @param raw - preset id or JSON text.
* @returns the blueprint to assemble.
* @throws HarnessError `INVALID_BLUEPRINT` when `raw` is neither.
*/
function blueprintOf(raw) {
	const preset = BLUEPRINTS[raw];
	if (preset !== void 0) return preset();
	let parsed;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new HarnessError(`blueprint "${raw}" is neither a preset id (${Object.keys(BLUEPRINTS).join(", ")}) nor JSON: ${error.message}`, "INVALID_BLUEPRINT", { cause: error });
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
function resolveBlueprint(value, fallback) {
	if (value === void 0 || value === null) return blueprintOf(fallback);
	if (typeof value === "string") return blueprintOf(value);
	return blueprintFromValue(value);
}
/**
* Coerce one already-parsed blueprint value.
* @param value - the parsed value.
* @returns the blueprint to assemble.
* @throws HarnessError `INVALID_BLUEPRINT` when the value is not a JSON object.
*/
function blueprintFromValue(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new HarnessError("blueprint JSON must be an object", "INVALID_BLUEPRINT");
	return normalizeBlueprint(value);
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
function runtimeTemplatePath() {
	const named = process.env.DSH_APP_STUDIO_RUNTIME;
	if (named !== void 0 && named !== "") return named;
	const here = dirname(fileURLToPath(import.meta.url));
	const candidates = [join(here, "..", "runtime", "app-server.ts"), join(here, "..", "..", "..", "src", "runtime", "app-server.ts")];
	const found = candidates.find((candidate) => existsSync(candidate));
	if (found !== void 0) return found;
	throw new HarnessError(`runtime template not found; looked in ${candidates.join(", ")} — name it with DSH_APP_STUDIO_RUNTIME`, "RUNTIME_TEMPLATE_NOT_FOUND");
}
/**
* Assemble one blueprint, reporting a studio failure as the harness's typed failure.
* @param blueprint - the blueprint to assemble.
* @returns the assembly plan.
*/
function assemblePlan(blueprint) {
	try {
		return getStudio().assemble(blueprint, `assembly-workbench-${blueprint.name}`);
	} catch (error) {
		throw asHarnessError(error);
	}
}
/**
* Assemble one blueprint and generate its application project.
* @param blueprint - the blueprint to assemble and generate.
* @returns the plan and the generated project.
*/
function generateApp(blueprint) {
	const runtimeTemplate = runtimeTemplatePath();
	const plan = assemblePlan(blueprint);
	try {
		return {
			plan,
			app: getStudio().generate(plan, blueprint, {
				outDir,
				runtimeTemplate
			})
		};
	} catch (error) {
		throw asHarnessError(error);
	}
}
/** The model-visible tools the current Session drives App Studio with. */
function workbenchTools() {
	const blueprintParam = {
		type: "string",
		description: `Preset id (${Object.keys(BLUEPRINTS).join(" | ")}) or Blueprint JSON as a string. Defaults to ${DEFAULT_BLUEPRINT}.`
	};
	return [
		defineTool({
			name: "app_studio_modules",
			description: "List App Studio's atomic capability modules: id, version, kind, and whether each is runtime-verified.",
			parameters: { text: {
				type: "string",
				description: "Filter term matched against module id, name, description, and tags."
			} },
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute(args) {
				const records = getStudio().registry.search(args.text === void 0 || args.text === "" ? {} : { text: args.text });
				if (records.length === 0) return "No modules matched.";
				return records.map((r) => `${r.manifest.module.id}@${r.manifest.module.version} [${r.manifest.module.kind}] verified=${r.manifest.source.runtimeVerified}`).join("\n");
			}
		}),
		defineTool({
			name: "app_studio_assemble",
			description: "Assemble an application blueprint with App Studio's deterministic engine. Returns the matched modules, the missing capabilities, the assembly order, and any warnings.",
			parameters: { blueprint: blueprintParam },
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute(args) {
				const plan = assemblePlan(resolveBlueprint(args.blueprint, DEFAULT_BLUEPRINT));
				return [
					`blueprint: ${plan.blueprintName}`,
					`matched: ${plan.matched.length}`,
					`missing: ${plan.missing.length > 0 ? plan.missing.map((m) => m.capability).join(", ") : "none"}`,
					`order: ${plan.resolution.order.join(" -> ")}`,
					`warnings: ${plan.warnings.length > 0 ? plan.warnings.join("; ") : "none"}`
				].join("\n");
			}
		}),
		defineTool({
			name: "app_studio_generate",
			description: "Assemble an application blueprint and generate a standalone application project on disk. Returns the project directory, its route count, and its file count.",
			parameters: { blueprint: blueprintParam },
			output: {
				schema: { type: "string" },
				render: (_args, value) => [{
					type: "text",
					text: value
				}]
			},
			async execute(args) {
				const { app } = generateApp(resolveBlueprint(args.blueprint, DEFAULT_BLUEPRINT));
				return `Generated ${app.dir} (routes ${app.routeCount}, files ${app.files.length})`;
			}
		})
	];
}
/**
* Every data route the workbench tab reads: the module catalogue, the blueprint
* presets, one assembly plan per blueprint, and the generated projects on disk.
* @returns the routes, in registration order.
*/
function dataRoutes() {
	return [
		{
			path: API.blueprints,
			handler: (_req, res) => {
				sendJson(res, 200, Object.entries(BLUEPRINTS).map(([id, make]) => blueprintSummary(id, make())));
			}
		},
		{
			path: API.modules,
			handler: (_req, res) => {
				sendJson(res, 200, getStudio().registry.list().map(moduleView));
			}
		},
		{
			path: API.assemble,
			handler: (req, res) => {
				const bp = blueprintOf(query(req, "blueprint") ?? DEFAULT_BLUEPRINT);
				const plan = assemblePlan(bp);
				log("info", "studio", `assembled '${bp.name}' (${plan.matched.length} matched, ${plan.missing.length} missing)`);
				sendJson(res, 200, planView(plan));
			}
		},
		{
			path: API.generate,
			handler: async (req, res) => {
				const bp = resolveBlueprint((req.method === "POST" ? await jsonBody(req) : {}).blueprint, query(req, "blueprint") ?? DEFAULT_BLUEPRINT);
				const { plan, app } = generateApp(bp);
				log("info", "studio", `generated '${app.dir}' (${app.files.length} files)`);
				sendJson(res, 200, {
					name: bp.name,
					dir: app.dir,
					routeCount: app.routeCount,
					fileCount: app.files.length,
					order: plan.resolution.order
				});
			}
		},
		{
			path: API.apps,
			handler: (_req, res) => {
				sendJson(res, 200, appsView());
			}
		}
	];
}
function apply(ctx) {
	for (const tool of workbenchTools()) ctx.tools.register(tool);
	for (const entry of dataRoutes()) ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		auth: "anonymous",
		path: entry.path,
		handler: route(entry.handler)
	}), `app-studio: ${entry.path}`);
	log("info", "studio", `data routes ready under ${BASE}/api`);
}
//#endregion
export { apply, inject, name };
