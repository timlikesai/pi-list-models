import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	filterModels,
	formatAuthDetail,
	formatNumber,
	modelThinkingDefaults,
	renderListing,
	selectProviderModels,
	type ListingModel,
	type ListingProvider,
} from "./list-models-core.ts";

function model(overrides: Partial<ListingModel> & Pick<ListingModel, "key" | "id">): ListingModel {
	return {
		name: overrides.id,
		current: false,
		scoped: false,
		thinkingLevels: ["off", "low", "high"],
		contextWindow: 1_000_000,
		maxTokens: 16_000,
		input: ["text", "image"],
		...overrides,
	};
}

describe("formatNumber", () => {
	it("compacts thousands and leaves small values", () => {
		assert.equal(formatNumber(1_048_576), "1049k");
		assert.equal(formatNumber(16_000), "16k");
		assert.equal(formatNumber(512), "512");
	});
	it("handles zero and the thousand boundary", () => {
		assert.equal(formatNumber(0), "0");
		assert.equal(formatNumber(999), "999");
		assert.equal(formatNumber(1_000), "1k");
	});
});

describe("modelThinkingDefaults", () => {
	it("keeps valid thinking levels and drops malformed values", () => {
		const defaults = modelThinkingDefaults({
			"a/b": "xhigh",
			"a/c": "bogus",
			"a/d": 3,
			"a/e": null,
		});
		assert.deepEqual([...defaults], [["a/b", "xhigh"]]);
	});

	it("ignores non-object settings values", () => {
		assert.equal(modelThinkingDefaults(undefined).size, 0);
		assert.equal(modelThinkingDefaults(null).size, 0);
		assert.equal(modelThinkingDefaults(["a", "high"]).size, 0);
		assert.equal(modelThinkingDefaults("high").size, 0);
	});
	it("accepts every valid pi thinking level", () => {
		const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
		const defaults = modelThinkingDefaults(
			Object.fromEntries(levels.map((level, index) => [`p/m${index}`, level])),
		);
		assert.deepEqual([...defaults.values()], levels);
	});
});

describe("filterModels", () => {
	const models = [
		{ provider: "anthropic", id: "claude-sonnet-5", name: "Claude Sonnet 5" },
		{ provider: "openrouter", id: "google/gemini-4", name: "Google: Gemini 4" },
		{ provider: "basalt-2", id: "meta/muse-glimmer-1.5", name: "Muse Glimmer" },
	];

	it("filters by exact provider", () => {
		assert.deepEqual(
			filterModels(models, { provider: "basalt-2" }).map((entry) => entry.id),
			["meta/muse-glimmer-1.5"],
		);
		assert.equal(filterModels(models, { provider: "basalt" }).length, 0);
	});

	it("matches query case-insensitively over provider, id, and name, trimming whitespace", () => {
		assert.deepEqual(filterModels(models, { query: "  GLIMMER " }).map((entry) => entry.id), ["meta/muse-glimmer-1.5"]);
		assert.deepEqual(filterModels(models, { query: "OPENROUTER" }).map((entry) => entry.id), ["google/gemini-4"]);
		assert.deepEqual(filterModels(models, { query: "gpt" }), []);
		assert.equal(filterModels(models, { query: "   " }).length, 3);
		const nameOnly = [{ provider: "p", id: "m", name: "Display Only" }];
		assert.deepEqual(filterModels(nameOnly, { query: "display" }).map((entry) => entry.id), ["m"]);
	});
	it("combines filters, preserves order, and does not mutate the input", () => {
		const input = [...models, { provider: "anthropic", id: "claude-opus-5", name: "Claude Opus 5" }];
		assert.deepEqual(
			filterModels(input, { provider: "anthropic", query: "opus" }).map((entry) => entry.id),
			["claude-opus-5"],
		);
		assert.equal(input.length, 4);
		assert.deepEqual(filterModels(models, {}), models);
		assert.deepEqual(filterModels([], {}), []);
	});
});

describe("selectProviderModels", () => {
	const many = Array.from({ length: 25 }, (_, i) => ({ key: `p/m${i}`, id: `m${i}` }));

	it("returns everything under the threshold", () => {
		const result = selectProviderModels(many.slice(0, 3), { scopedKeys: new Set() });
		assert.equal(result.truncated, false);
		assert.equal(result.shown.length, 3);
	});

	it("samples over the threshold, scoped and current first", () => {
		const result = selectProviderModels(many, {
			currentKey: "p/m20",
			scopedKeys: new Set(["p/m24"]),
		});
		assert.equal(result.truncated, true);
		assert.equal(result.total, 25);
		assert.deepEqual(
			result.shown.map((entry) => entry.key),
			["p/m20", "p/m24", "p/m0", "p/m1", "p/m2"],
		);
	});

	it("caps the sample even when many models are prioritized", () => {
		const result = selectProviderModels(many, {
			scopedKeys: new Set(["p/m21", "p/m22", "p/m23", "p/m24"]),
			sample: 3,
		});
		assert.equal(result.shown.length, 3);
		assert.deepEqual(
			result.shown.map((entry) => entry.key),
			["p/m21", "p/m22", "p/m23"],
		);
	});
	it("uses the exact threshold boundary and handles no models", () => {
		assert.equal(selectProviderModels([], { scopedKeys: new Set() }).shown.length, 0);
		assert.equal(selectProviderModels(many.slice(0, 20), { scopedKeys: new Set() }).truncated, false);
		assert.equal(selectProviderModels(many.slice(0, 21), { scopedKeys: new Set() }).truncated, true);
	});

	it("honors custom thresholds and samples and dedupes current when it is scoped", () => {
		const entries = Array.from({ length: 6 }, (_, index) => ({ key: `p/m${index}` }));
		const result = selectProviderModels(entries, {
			threshold: 2,
			sample: 2,
			currentKey: "p/m0",
			scopedKeys: new Set(["p/m0", "p/m5"]),
		});
		assert.equal(result.truncated, true);
		assert.equal(result.total, 6);
		assert.deepEqual(
			result.shown.map((entry) => entry.key),
			["p/m0", "p/m5"],
		);
	});
});

describe("formatAuthDetail", () => {
	it("renders configured sources and labels", () => {
		assert.equal(formatAuthDetail(false), "NOT configured");
		assert.equal(formatAuthDetail(true), "configured");
		assert.equal(formatAuthDetail(true, "stored"), "configured (stored)");
		assert.equal(formatAuthDetail(true, "environment", "ANTHROPIC_API_KEY"), "configured (environment: ANTHROPIC_API_KEY)");
		assert.equal(formatAuthDetail(true, "environment", "environment"), "configured (environment)");
	});
	it("renders a label without a source", () => {
		assert.equal(formatAuthDetail(true, undefined, "ENV_KEY"), "configured (ENV_KEY)");
	});
});

describe("renderListing", () => {
	const provider: ListingProvider = {
		provider: "basalt-2",
		name: "basalt-2",
		authConfigured: true,
		authSource: "models_json_key",
		models: [
			model({
				key: "basalt-2/meta/muse-glimmer-1.5",
				id: "meta/muse-glimmer-1.5",
				current: true,
				scoped: true,
				pinnedThinking: "xhigh",
				defaultThinking: "xhigh",
			}),
			model({ key: "basalt-2/other", id: "other", name: "Other Model" }),
		],
	};

	it("renders current, scoped, and per-model detail compactly", () => {
		const text = renderListing({
			current: { provider: "basalt-2", model: "meta/muse-glimmer-1.5", thinkingLevel: "xhigh" },
			scopedModels: [{ provider: "basalt-2", model: "meta/muse-glimmer-1.5", thinkingLevel: "xhigh" }],
			total: 2,
			sourceTotal: 2,
			availableOnly: true,
			providers: [provider],
		});
		assert.match(text, /^Current model: provider=basalt-2 model=meta\/muse-glimmer-1\.5 thinking=xhigh$/m);
		assert.match(text, /^Scoped picker \(1\): basalt-2\/meta\/muse-glimmer-1\.5:xhigh$/m);
		assert.match(text, /^2 available model\(s\) across 1 provider\(s\)$/m);
		assert.match(text, /^## basalt-2 — auth: configured \(models_json_key\)$/m);
		assert.match(
			text,
			/^\* meta\/muse-glimmer-1\.5 \(ctx 1000k, max 16k, text\+image, thinking: off, low, high \(default: xhigh\)\) \[scoped, pinned: xhigh\]$/m,
		);
		assert.match(text, /^- other — Other Model \(ctx 1000k, max 16k, text\+image, thinking: off, low, high\)$/m);
		assert.match(text, /^Spawn: pass the provider from the heading/m);
	});

	it("shows provider display names and auth labels", () => {
		const text = renderListing({
			total: 1,
			sourceTotal: 1,
			availableOnly: true,
			providers: [
				{
					...provider,
					provider: "anthropic",
					name: "Anthropic",
					authSource: "environment",
					authLabel: "ANTHROPIC_API_KEY",
					models: provider.models.slice(0, 1).map((entry) => ({ ...entry, current: false, scoped: false })),
				},
			],
		});
		assert.match(text, /^## Anthropic \(anthropic\) — auth: configured \(environment: ANTHROPIC_API_KEY\)$/m);
	});

	it("renders filters, notes, and truncated providers", () => {
		const text = renderListing({
			total: 268,
			sourceTotal: 268,
			availableOnly: true,
			query: "Glimmer",
			provider: "openrouter",
			notes: ["Refresh failed for openrouter; showing cached catalogue."],
			providers: [
				{
					...provider,
					provider: "openrouter",
					name: "OpenRouter",
					truncated: true,
					totalModels: 268,
					models: provider.models.slice(0, 1),
				},
			],
		});
		assert.match(text, /^Refresh failed for openrouter; showing cached catalogue\.$/m);
		assert.match(
			text,
			/^268 available model\(s\) across 1 provider\(s\) matching "Glimmer" for provider "openrouter"$/m,
		);
		assert.match(text, /268 model\(s\), showing 1/);
		assert.match(text, /… and 267 more — narrow with provider or query for full detail\./);
	});

	it("explains when no configured auth exists", () => {
		const text = renderListing({
			total: 0,
			sourceTotal: 0,
			availableOnly: true,
			provider: "nope",
			providers: [],
			emptyProvider: { provider: "nope", known: true, configured: false },
		});
		assert.match(text, /^No models with configured auth\./m);
		assert.match(text, /^Provider "nope": auth NOT configured\.$/m);
	});

	it("distinguishes a filter miss from missing auth", () => {
		const text = renderListing({
			total: 0,
			sourceTotal: 5,
			availableOnly: false,
			query: "nothing",
			providers: [],
		});
		assert.match(text, /^No models match the filter\.$/m);
		assert.doesNotMatch(text, /configured auth/);
	});

	it("explains an empty scopedOnly request", () => {
		const unscoped = renderListing({
			total: 0,
			sourceTotal: 0,
			availableOnly: true,
			scopedOnly: true,
			providers: [],
		});
		assert.match(unscoped, /^0 scoped model\(s\) across 0 provider\(s\)$/m);
		assert.match(unscoped, /^No models are scoped to this session;/m);
		assert.doesNotMatch(unscoped, /availableOnly: false/);

		const filtered = renderListing({
			total: 0,
			sourceTotal: 2,
			availableOnly: true,
			scopedOnly: true,
			query: "nothing",
			scopedModels: [{ provider: "p", model: "m" }],
			providers: [],
		});
		assert.match(filtered, /^No scoped models match the filter\.$/m);
	});

	it("reports unknown providers and provider auth when a provider filter is empty", () => {
		const unknown = renderListing({
			total: 0,
			sourceTotal: 5,
			availableOnly: true,
			provider: "ghost",
			providers: [],
			emptyProvider: { provider: "ghost", known: false, configured: false },
		});
		assert.match(unknown, /^Provider "ghost": not in the catalogue\.$/m);

		const configured = renderListing({
			total: 0,
			sourceTotal: 5,
			availableOnly: true,
			provider: "anthropic",
			providers: [],
			emptyProvider: {
				provider: "anthropic",
				known: true,
				configured: true,
				source: "environment",
				label: "ANTHROPIC_API_KEY",
			},
		});
		assert.match(
			configured,
			/^Provider "anthropic": auth configured \(environment: ANTHROPIC_API_KEY\)\.$/m,
		);
	});
	it("renders minimal current metadata and provider ids containing slashes", () => {
		const providerId = "https://example.test/v1";
		const key = `${providerId}/org/model`;
		const text = renderListing({
			current: { provider: providerId, model: "org/model" },
			total: 1,
			sourceTotal: 1,
			availableOnly: true,
			providers: [
				{
					provider: providerId,
					name: "",
					authConfigured: false,
					models: [
						model({
							key,
							id: "org/model",
							name: "",
							current: true,
							pinnedThinking: "high",
							thinkingLevels: ["off"],
						}),
					],
				},
			],
		});
		assert.match(text, /^Current model: provider=https:\/\/example\.test\/v1 model=org\/model$/m);
		assert.match(text, /^1 available model\(s\) across 1 provider\(s\)$/m);
		assert.match(text, /^## https:\/\/example\.test\/v1 — auth: NOT configured$/m);
		assert.match(text, /^\* org\/model \(ctx 1000k, max 16k, text\+image, thinking: off\)$/m);
		assert.doesNotMatch(text, /\[scoped|pinned/);
	});

	it("renders a scoped-only count and unpinned scoped entries", () => {
		const text = renderListing({
			scopedModels: [{ provider: "p", model: "m" }],
			total: 1,
			sourceTotal: 1,
			availableOnly: false,
			scopedOnly: true,
			providers: [
				{
					provider: "p",
					name: "P",
					authConfigured: true,
					authSource: "stored",
					models: [model({ key: "p/m", id: "m", scoped: true })],
				},
			],
		});
		assert.match(text, /^Scoped picker \(1\): p\/m$/m);
		assert.match(text, /^1 scoped model\(s\) across 1 provider\(s\)$/m);
		assert.match(text, /^## P \(p\) — auth: configured \(stored\)$/m);
		assert.match(text, /^\- m .* \[scoped\]$/m);
	});

	it("reports a filter miss when available models exist", () => {
		const text = renderListing({
			total: 0,
			sourceTotal: 3,
			availableOnly: true,
			query: "missing",
			providers: [],
		});
		assert.match(text, /^No models match the filter\.$/m);
		assert.doesNotMatch(text, /configured auth/);
	});

	it("renders configured provider auth without extra detail", () => {
		const text = renderListing({
			total: 0,
			sourceTotal: 1,
			availableOnly: true,
			provider: "p",
			providers: [],
			emptyProvider: { provider: "p", known: true, configured: true },
		});
		assert.match(text, /^Provider "p": auth configured\.$/m);
	});
});
