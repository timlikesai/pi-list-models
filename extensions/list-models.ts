/**
 * list-models extension: a `list_models` tool exposing the models and
 * providers this session can actually use, with per-model thinking levels,
 * configured defaults, and the session's scoped picker set — so subagent
 * spawns can pass exact `provider`, `model`, and `thinking` values instead
 * of probing the CLI or guessing.
 * Rendering and sampling logic live in list-models-core.ts.
 */

import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	filterModels,
	modelThinkingDefaults,
	renderListing,
	selectProviderModels,
	type ListingProvider,
} from "./list-models-core.ts";

const PARAMS = Type.Object({
	query: Type.Optional(
		Type.String({ minLength: 1, description: "Case-insensitive substring over provider, model id, and display name." }),
	),
	provider: Type.Optional(
		Type.String({ minLength: 1, description: "Exact provider id, e.g. \"anthropic\". Omit for all providers." }),
	),
	availableOnly: Type.Optional(
		Type.Boolean({
			description: "Only models whose provider has configured auth (default true). Set false to list the whole catalogue.",
		}),
	),
	scopedOnly: Type.Optional(
		Type.Boolean({ description: "Only the session's scoped picker set (from --models / enabledModels). Default false." }),
	),
	refresh: Type.Optional(
		Type.Boolean({ description: "Re-check auth and the model catalogue before listing (default false)." }),
	),
});

export default function listModelsExtension(pi: ExtensionAPI) {
	pi.registerTool({
		name: "list_models",
		label: "List models",
		description:
			"List the models and providers this session can use, with auth status, per-model thinking levels, configured defaults, and scoped marks. " +
			"Call before spawning a subagent with a non-default provider, model, or thinking level; copy provider, model, and thinking exactly from the output. " +
			"Current model marked *; large providers are sampled (narrow with provider or query).",
		promptSnippet: "List available models, providers, and thinking levels for this session (current marked *)",
		promptGuidelines: [
			"Use list_models instead of shell commands or config files to discover available providers, models, and thinking levels.",
			"Call list_models before spawning a subagent with a non-default provider, model, or thinking level; copy provider, model, and thinking exactly from its output, passing only a thinking level listed for the target model (or omitting thinking to inherit this session's).",
			"Use list_models with scopedOnly: true for the session's scoped picker set.",
		],
		parameters: PARAMS,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			const notes: string[] = [];
			if (params.refresh) {
				try {
					const result = await ctx.modelRegistry.refresh(signal ? { signal } : undefined);
					if (result.aborted) {
						notes.push("Refresh aborted; showing cached catalogue.");
					} else if (result.errors.size > 0) {
						notes.push(`Refresh failed for ${[...result.errors.keys()].join(", ")}; showing cached catalogue.`);
					}
				} catch {
					notes.push(
						signal?.aborted
							? "Refresh aborted; showing cached catalogue."
							: "Refresh failed; showing cached catalogue.",
					);
				}
			}

			const defaultThinkingLevels = modelThinkingDefaults(pi.getSettings().modelThinkingLevels);
			const scopedByKey = new Map(
				ctx.scopedModels.map((scoped) => [`${scoped.model.provider}/${scoped.model.id}`, scoped.thinkingLevel]),
			);
			const scopedModels = ctx.scopedModels.map((scoped) => ({
				provider: scoped.model.provider,
				model: scoped.model.id,
				...(scoped.thinkingLevel ? { thinkingLevel: scoped.thinkingLevel } : {}),
			}));

			const available = ctx.modelRegistry.getAvailable();
			const source = params.scopedOnly
				? ctx.scopedModels.map((scoped) => scoped.model)
				: params.availableOnly === false
					? ctx.modelRegistry.getAll()
					: available;
			const providerFilter = params.provider?.trim() || undefined;
			const query = params.query?.trim() || undefined;
			const filtered = filterModels(source, { provider: providerFilter, query });

			const byProvider = new Map<string, typeof filtered>();
			for (const model of filtered) {
				const group = byProvider.get(model.provider);
				if (group) group.push(model);
				else byProvider.set(model.provider, [model]);
			}

			const current = ctx.model
				? {
						provider: ctx.model.provider,
						model: ctx.model.id,
						...(ctx.thinkingLevel ? { thinkingLevel: ctx.thinkingLevel } : {}),
					}
				: undefined;
			const currentKey = current ? `${current.provider}/${current.model}` : undefined;
			const providers: ListingProvider[] = [...byProvider.entries()].map(([provider, providerModels]) => {
				const auth = ctx.modelRegistry.getProviderAuthStatus(provider);
				const keyed = providerModels.map((model) => ({ ...model, key: `${model.provider}/${model.id}` }));
				const selection = selectProviderModels(keyed, {
					currentKey,
					scopedKeys: new Set(scopedByKey.keys()),
				});
				return {
					provider,
					name: ctx.modelRegistry.getProviderDisplayName(provider),
					authConfigured: auth.configured,
					...(auth.source ? { authSource: auth.source } : {}),
					...(auth.label ? { authLabel: auth.label } : {}),
					...(selection.truncated ? { totalModels: selection.total, truncated: true } : {}),
					models: selection.shown.map((model) => {
						const key = `${model.provider}/${model.id}`;
						const pinnedThinking = scopedByKey.get(key);
						const defaultThinking = defaultThinkingLevels.get(key);
						return {
							key,
							id: model.id,
							name: model.name,
							current: key === currentKey,
							scoped: scopedByKey.has(key),
							...(pinnedThinking ? { pinnedThinking } : {}),
							...(defaultThinking ? { defaultThinking } : {}),
							thinkingLevels: getSupportedThinkingLevels(model),
							contextWindow: model.contextWindow,
							maxTokens: model.maxTokens,
							input: model.input,
						};
					}),
				};
			});

			const emptyProvider =
				providerFilter && filtered.length === 0
					? (() => {
							const auth = ctx.modelRegistry.getProviderAuthStatus(providerFilter);
							return {
								provider: providerFilter,
								known: ctx.modelRegistry.getProvider(providerFilter) !== undefined,
								configured: auth.configured,
								...(auth.source ? { source: auth.source } : {}),
								...(auth.label ? { label: auth.label } : {}),
							};
						})()
					: undefined;

			return {
				content: [
					{
						type: "text",
						text: renderListing({
							...(current ? { current } : {}),
							...(scopedModels.length > 0 ? { scopedModels } : {}),
							...(notes.length > 0 ? { notes } : {}),
							total: filtered.length,
							sourceTotal: source.length,
							availableOnly: params.availableOnly !== false,
							...(params.scopedOnly ? { scopedOnly: true } : {}),
							...(query ? { query } : {}),
							...(providerFilter ? { provider: providerFilter } : {}),
							providers,
							...(emptyProvider ? { emptyProvider } : {}),
						}),
					},
				],
				details: {
					...(current ? { current } : {}),
					...(scopedModels.length > 0 ? { scopedModels } : {}),
					total: filtered.length,
					truncated: providers.some((provider) => provider.truncated),
				},
			};
		},
	});
}
