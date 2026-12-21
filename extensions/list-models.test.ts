import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";

// The extension imports host packages supplied by pi. Stub them so the glue can
// be loaded and executed under `node --test` without installing pi or adding
// dependencies. `registerHooks` is synchronous and available since Node 22.15,
// below this package's Node 22.19 floor.
registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === "@earendil-works/pi-ai") return { url: "stub:pi-ai", shortCircuit: true };
		if (specifier === "@earendil-works/pi-coding-agent") {
			return { url: "stub:pi-coding-agent", shortCircuit: true };
		}
		if (specifier === "typebox") return { url: "stub:typebox", shortCircuit: true };
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url === "stub:pi-ai") {
			return {
				format: "module",
				source: `export function getSupportedThinkingLevels(model) {
					return model.testThinkingLevels ?? ["off"];
				}`,
				shortCircuit: true,
			};
		}
		if (url === "stub:pi-coding-agent") {
			return { format: "module", source: `export const CONFIG_DIR_NAME = ".pi";`, shortCircuit: true };
		}
		if (url === "stub:typebox") {
			return {
				format: "module",
				source: `export const Type = {
					Object: (properties) => ({ type: "object", properties }),
					Optional: (schema) => schema,
					String: (options) => ({ type: "string", ...options }),
					Boolean: (options) => ({ type: "boolean", ...options }),
				};`,
				shortCircuit: true,
			};
		}
		return nextLoad(url, context);
	},
});

const { default: listModelsExtension } = await import("./list-models.ts");

interface TestModel {
	provider: string;
	id: string;
	name: string;
	contextWindow: number;
	maxTokens: number;
	input: string[];
	testThinkingLevels?: string[];
}

interface ScopedTestModel {
	model: TestModel;
	thinkingLevel?: string;
}

interface AuthState {
	configured: boolean;
	source?: string;
	label?: string;
}

function makeModel(
	provider: string,
	id: string,
	overrides: Partial<TestModel> = {},
): TestModel {
	return {
		provider,
		id,
		name: id,
		contextWindow: 200_000,
		maxTokens: 8_192,
		input: ["text"],
		...overrides,
	};
}

function registerTool(options: { settings?: unknown } = {}) {
	let registered: any;
	let settingsCalls = 0;
	const settings = options.settings ?? {};
	const pi = {
		getSettings() {
			settingsCalls++;
			return settings;
		},
		registerTool(tool: unknown) {
			registered = tool;
		},
	};
	listModelsExtension(pi as any);
	assert.ok(registered, "extension must register a tool");
	return {
		tool: registered,
		get settingsCalls() {
			return settingsCalls;
		},
	};
}

function makeContext(options: {
	model?: TestModel;
	thinkingLevel?: string;
	scopedModels?: ScopedTestModel[];
	available?: TestModel[];
	all?: TestModel[];
	auth?: Record<string, AuthState>;
	names?: Record<string, string>;
	refresh?: (options?: { signal?: AbortSignal }) => Promise<{
		aborted: boolean;
		errors: Map<string, Error>;
	}>;
}) {
	const available = options.available ?? [];
	const all = options.all ?? available;
	const auth = options.auth ?? {};
	const names = options.names ?? {};
	const refreshCalls: unknown[] = [];
	const knownProviders = new Set([...available, ...all, ...(options.scopedModels ?? []).map((scoped) => scoped.model)].map((model) => model.provider));
	const registry = {
		getAvailable: () => available,
		getAll: () => all,
		getProviderAuthStatus: (provider: string): AuthState => auth[provider] ?? { configured: false },
		getProviderDisplayName: (provider: string) => names[provider] ?? provider,
		getProvider: (provider: string) => (knownProviders.has(provider) ? { id: provider } : undefined),
		refresh: async (refreshOptions?: { signal?: AbortSignal }) => {
			refreshCalls.push(refreshOptions);
			return options.refresh ? options.refresh(refreshOptions) : { aborted: false, errors: new Map<string, Error>() };
		},
	};
	const ctx = {
		model: options.model,
		thinkingLevel: options.thinkingLevel,
		scopedModels: options.scopedModels ?? [],
		modelRegistry: registry,
		cwd: "/work",
	};
	return { ctx, refreshCalls };
}

async function runTool(
	tool: any,
	ctx: unknown,
	params: Record<string, unknown> = {},
	signal?: AbortSignal,
) {
	const result = await tool.execute("call-1", params, signal, undefined, ctx);
	assert.equal(result.content.length, 1);
	assert.equal(result.content[0].type, "text");
	return { text: result.content[0].text as string, result };
}

const sonnet = makeModel("anthropic", "claude-sonnet", {
	name: "Claude Sonnet",
	contextWindow: 200_000,
	maxTokens: 8_192,
	input: ["text", "image"],
	testThinkingLevels: ["off", "low", "high"],
});
const haiku = makeModel("anthropic", "claude-haiku", {
	name: "Claude Haiku",
	contextWindow: 100_000,
	maxTokens: 4_096,
	input: ["text"],
	testThinkingLevels: ["off"],
});
const glimmer = makeModel("basalt-2", "meta/muse-glimmer-1.5", {
	name: "Muse Glimmer",
	contextWindow: 1_048_576,
	maxTokens: 16_000,
	input: ["text", "image"],
	testThinkingLevels: ["off", "high", "xhigh"],
});
const localLlama = makeModel("local", "llama", {
	name: "Local Llama",
	contextWindow: 32_000,
	maxTokens: 4_096,
	input: ["text"],
	testThinkingLevels: ["off"],
});

const baseAuth: Record<string, AuthState> = {
	anthropic: { configured: true, source: "environment", label: "ANTHROPIC_API_KEY" },
	"basalt-2": { configured: true, source: "models_json_key" },
	local: { configured: false },
};

describe("list_models registration", () => {
	it("registers the tool with schema and prompt metadata", () => {
		const { tool } = registerTool();
		assert.equal(tool.name, "list_models");
		assert.equal(tool.label, "List models");
		assert.match(tool.description, /provider, model, and thinking exactly/);
		assert.match(tool.promptSnippet, /current marked \*/);
		assert.equal(tool.promptGuidelines.length, 3);
		for (const guideline of tool.promptGuidelines) {
			assert.match(guideline, /\blist_models\b/, "each guideline must name the tool");
		}
		assert.match(tool.promptGuidelines[0], /instead of shell commands or config files/);
		assert.deepEqual(Object.keys(tool.parameters.properties), [
			"query",
			"provider",
			"availableOnly",
			"scopedOnly",
			"refresh",
		]);
		assert.match(tool.parameters.properties.query.description, /case-insensitive/i);
		assert.equal(tool.parameters.properties.query.minLength, 1);
		assert.equal(tool.parameters.properties.provider.minLength, 1);
		assert.match(tool.parameters.properties.provider.description, /exact provider id/i);
		assert.match(tool.parameters.properties.availableOnly.description, /default true/i);
		assert.match(tool.parameters.properties.scopedOnly.description, /default false/i);
		assert.match(tool.parameters.properties.refresh.description, /default false/i);
	});
});

describe("list_models execute", () => {
	it("lists available models with current, scoped, defaults, auth, and thinking levels", async () => {
		const registered = registerTool({
			settings: {
				modelThinkingLevels: {
					"anthropic/claude-sonnet": "low",
					"basalt-2/meta/muse-glimmer-1.5": "xhigh",
					"anthropic/claude-haiku": "bogus",
				},
			},
		});
		const { tool } = registered;
		const { ctx } = makeContext({
			model: sonnet,
			thinkingLevel: "high",
			scopedModels: [{ model: glimmer, thinkingLevel: "xhigh" }, { model: sonnet }],
			available: [sonnet, haiku, glimmer],
			all: [sonnet, haiku, glimmer, localLlama],
			auth: baseAuth,
			names: { anthropic: "Anthropic", "basalt-2": "basalt-2" },
		});
		const { text, result } = await runTool(tool, ctx);
		assert.equal(registered.settingsCalls, 1);
		assert.match(text, /^Current model: provider=anthropic model=claude-sonnet thinking=high$/m);
		assert.match(text, /^Scoped picker \(2\): basalt-2\/meta\/muse-glimmer-1\.5:xhigh, anthropic\/claude-sonnet$/m);
		assert.match(text, /^3 available model\(s\) across 2 provider\(s\)$/m);
		assert.match(text, /^## Anthropic \(anthropic\) — auth: configured \(environment: ANTHROPIC_API_KEY\)$/m);
		assert.match(text, /^## basalt-2 — auth: configured \(models_json_key\)$/m);
		assert.match(
			text,
			/^\* claude-sonnet — Claude Sonnet \(ctx 200k, max 8k, text\+image, thinking: off, low, high \(default: low\)\) \[scoped\]$/m,
		);
		assert.match(
			text,
			/^- meta\/muse-glimmer-1\.5 — Muse Glimmer \(ctx 1049k, max 16k, text\+image, thinking: off, high, xhigh \(default: xhigh\)\) \[scoped, pinned: xhigh\]$/m,
		);
		assert.match(text, /^- claude-haiku — Claude Haiku /m);
		assert.doesNotMatch(text, /Local Llama|\(default: bogus\)/);
		assert.match(text, /^Spawn: pass the provider from the heading/m);
		assert.deepEqual(result.details, {
			current: { provider: "anthropic", model: "claude-sonnet", thinkingLevel: "high" },
			scopedModels: [
				{ provider: "basalt-2", model: "meta/muse-glimmer-1.5", thinkingLevel: "xhigh" },
				{ provider: "anthropic", model: "claude-sonnet" },
			],
			total: 3,
			truncated: false,
		});
	});

	it("supports the full catalogue, provider, and query filters", async () => {
		const { tool } = registerTool();
		const { ctx } = makeContext({
			model: sonnet,
			thinkingLevel: "low",
			available: [sonnet, haiku, glimmer],
			all: [sonnet, haiku, glimmer, localLlama],
			auth: baseAuth,
			names: { anthropic: "Anthropic" },
		});
		const { text } = await runTool(tool, ctx, {
			availableOnly: false,
			provider: "local",
			query: "  LLaMA ",
		});
		assert.match(text, /^1 catalogued model\(s\) across 1 provider\(s\) matching "LLaMA" for provider "local"$/m);
		assert.match(text, /^## local — auth: NOT configured$/m);
		assert.match(text, /^- llama — Local Llama \(ctx 32k, max 4k, text, thinking: off\)$/m);
		assert.match(text, /^Current model: provider=anthropic model=claude-sonnet thinking=low$/m);

		const filtered = await runTool(tool, ctx, { provider: "anthropic", query: "haiku" });
		assert.match(filtered.text, /^1 available model\(s\) across 1 provider\(s\) matching "haiku" for provider "anthropic"$/m);
		assert.match(filtered.text, /^- claude-haiku — Claude Haiku /m);
		assert.doesNotMatch(filtered.text, /claude-sonnet — Claude Sonnet/);
		assert.match(filtered.text, /^Current model: provider=anthropic model=claude-sonnet thinking=low$/m);

		const padded = await runTool(tool, ctx, { provider: "  anthropic  ", query: " haiku " });
		assert.match(padded.text, /^- claude-haiku — Claude Haiku /m);
		assert.doesNotMatch(padded.text, /claude-sonnet — Claude Sonnet/);
	});

	it("lists only the session scope with scopedOnly", async () => {
		const { tool } = registerTool();
		const { ctx } = makeContext({
			model: sonnet,
			thinkingLevel: "low",
			scopedModels: [{ model: glimmer, thinkingLevel: "xhigh" }],
			available: [sonnet, haiku, glimmer],
			auth: baseAuth,
		});
		const { text } = await runTool(tool, ctx, { scopedOnly: true });
		assert.match(text, /^1 scoped model\(s\) across 1 provider\(s\)$/m);
		assert.match(text, /^Scoped picker \(1\): basalt-2\/meta\/muse-glimmer-1\.5:xhigh$/m);
		assert.match(text, /meta\/muse-glimmer-1\.5/);
		assert.doesNotMatch(text, /claude-sonnet — Claude Sonnet|claude-haiku/);

		const miss = await runTool(tool, ctx, { scopedOnly: true, query: "nothing" });
		assert.match(miss.text, /^No scoped models match the filter\.$/m);
	});

	it("explains empty auth, empty scope, unknown providers, and provider auth", async () => {
		const { tool } = registerTool();
		const noAuth = makeContext({
			available: [],
			all: [localLlama],
			auth: baseAuth,
		});
		const noAuthResult = await runTool(tool, noAuth.ctx);
		assert.match(noAuthResult.text, /^No models with configured auth\./m);

		const unscoped = makeContext({ available: [sonnet], auth: baseAuth });
		const unscopedResult = await runTool(tool, unscoped.ctx, { scopedOnly: true });
		assert.match(unscopedResult.text, /^No models are scoped to this session;/m);

		const unknown = makeContext({ available: [sonnet], all: [sonnet, localLlama], auth: baseAuth });
		const unknownResult = await runTool(tool, unknown.ctx, { provider: "ghost" });
		assert.match(unknownResult.text, /^Provider "ghost": not in the catalogue\.$/m);

		const knownUnconfigured = await runTool(tool, unknown.ctx, { provider: "local" });
		assert.match(knownUnconfigured.text, /^Provider "local": auth NOT configured\.$/m);

		const knownConfigured = await runTool(tool, unknown.ctx, { provider: "anthropic", query: "missing" });
		assert.match(
			knownConfigured.text,
			/^Provider "anthropic": auth configured \(environment: ANTHROPIC_API_KEY\)\.$/m,
		);
	});

	it("passes the abort signal to refresh and reports refresh failures", async () => {
		const { tool } = registerTool();
		const controller = new AbortController();
		const failed = makeContext({
			available: [sonnet],
			auth: baseAuth,
			refresh: async () => ({ aborted: false, errors: new Map([["openrouter", new Error("timeout")]]) }),
		});
		const failedResult = await runTool(tool, failed.ctx, { refresh: true, provider: "anthropic" }, controller.signal);
		assert.equal(failed.refreshCalls.length, 1);
		assert.deepEqual(failed.refreshCalls[0], { signal: controller.signal });
		assert.match(failedResult.text, /^Refresh failed for openrouter; showing cached catalogue\.$/m);

		const aborted = makeContext({
			available: [sonnet],
			auth: baseAuth,
			refresh: async () => ({ aborted: true, errors: new Map([["ignored", new Error("x")]]) }),
		});
		const abortedResult = await runTool(tool, aborted.ctx, { refresh: true });
		assert.match(abortedResult.text, /^Refresh aborted; showing cached catalogue\.$/m);
		assert.doesNotMatch(abortedResult.text, /ignored/);
		assert.deepEqual(aborted.refreshCalls[0], undefined);
		const thrown = makeContext({
			available: [sonnet],
			auth: baseAuth,
			refresh: async () => {
				throw new Error("boom");
			},
		});
		const thrownResult = await runTool(tool, thrown.ctx, { refresh: true });
		assert.match(thrownResult.text, /^Refresh failed; showing cached catalogue\.$/m);
		assert.doesNotMatch(thrownResult.text, /boom/);

		const abortedController = new AbortController();
		abortedController.abort();
		const thrownAborted = makeContext({
			available: [sonnet],
			auth: baseAuth,
			refresh: async () => {
				throw new Error("aborted");
			},
		});
		const thrownAbortedResult = await runTool(tool, thrownAborted.ctx, { refresh: true }, abortedController.signal);
		assert.match(thrownAbortedResult.text, /^Refresh aborted; showing cached catalogue\.$/m);

		const noRefresh = makeContext({ available: [sonnet], auth: baseAuth });
		await runTool(tool, noRefresh.ctx);
		assert.equal(noRefresh.refreshCalls.length, 0);
	});

	it("tolerates missing current model and malformed modelThinkingLevels", async () => {
		const { tool } = registerTool({ settings: { modelThinkingLevels: ["not", "an", "object"] } });
		const { ctx } = makeContext({ available: [sonnet], auth: baseAuth });
		const { text } = await runTool(tool, ctx);
		assert.doesNotMatch(text, /^Current model:/m);
		assert.doesNotMatch(text, /\(default:/);
		assert.match(text, /claude-sonnet/);
	});

	it("summarizes large providers with scoped and current models prioritized", async () => {
		const { tool } = registerTool();
		const many = Array.from({ length: 25 }, (_, index) =>
			makeModel("big", `m${index}`, { name: `Model ${index}`, testThinkingLevels: ["off", "high"] }),
		);
		const { ctx } = makeContext({
			model: many[24],
			thinkingLevel: "high",
			scopedModels: [{ model: many[23] }],
			available: many,
			auth: { big: { configured: true, source: "stored" } },
			names: { big: "Big Provider" },
		});
		const { text, result } = await runTool(tool, ctx);
		assert.match(text, /^## Big Provider \(big\) — auth: configured \(stored\) — 25 model\(s\), showing 5$/m);
		assert.match(text, /^- m23 — Model 23 /m);
		assert.match(text, /^\* m24 — Model 24 /m);
		assert.match(text, /^- m0 — Model 0 /m);
		assert.match(text, /^- m1 — Model 1 /m);
		assert.match(text, /^- m2 — Model 2 /m);
		assert.doesNotMatch(text, /Model 3 /);
		assert.match(text, /… and 20 more — narrow with provider or query for full detail\./);
		assert.deepEqual(result.details, {
			current: { provider: "big", model: "m24", thinkingLevel: "high" },
			scopedModels: [{ provider: "big", model: "m23" }],
			total: 25,
			truncated: true,
		});
	});
	it("handles a session without a thinking level and a clean refresh", async () => {
		const { tool } = registerTool();
		const clean = makeContext({
			model: sonnet,
			available: [sonnet],
			auth: baseAuth,
			refresh: async () => ({ aborted: false, errors: new Map<string, Error>() }),
		});
		const { text, result } = await runTool(tool, clean.ctx, { refresh: true });
		assert.equal(clean.refreshCalls.length, 1);
		assert.deepEqual(clean.refreshCalls[0], undefined);
		assert.match(text, /^Current model: provider=anthropic model=claude-sonnet$/m);
		assert.doesNotMatch(text, /^Refresh /m);
		assert.deepEqual(result.details.current, { provider: "anthropic", model: "claude-sonnet" });
	});

	it("preserves an off pinned thinking level in scope metadata", async () => {
		const { tool } = registerTool();
		const { ctx } = makeContext({
			scopedModels: [{ model: glimmer, thinkingLevel: "off" }],
			available: [glimmer],
			auth: baseAuth,
		});
		const { text, result } = await runTool(tool, ctx, { scopedOnly: true });
		assert.match(text, /^Scoped picker \(1\): basalt-2\/meta\/muse-glimmer-1\.5:off$/m);
		assert.match(text, /\[scoped, pinned: off\]/);
		assert.deepEqual(result.details.scopedModels, [
			{ provider: "basalt-2", model: "meta/muse-glimmer-1.5", thinkingLevel: "off" },
		]);
	});
});
