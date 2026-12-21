/**
 * Pure logic for the list_models tool: thinking-default validation, model
 * filtering, provider sampling, and rendering. No pi imports and no I/O, so
 * it is unit-tested with `node --test` (see list-models-core.test.ts).
 * The pi-facing glue lives in list-models.ts.
 */

/**
 * Valid pi thinking levels, used to discard malformed settings values.
 * pi-ai exports only the `ModelThinkingLevel` type (no runtime list), so keep
 * this in sync with pi's `ThinkingLevel` / settings schema.
 */
export const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

/** Providers with more than this many matches show samples instead of a full dump. */
export const PROVIDER_SUMMARY_THRESHOLD = 20;
/** Model lines shown per provider when a provider is summarized. */
export const SAMPLE_PER_PROVIDER = 5;

/** Compact number for display: 1048576 -> "1049k", 512 -> "512". */
export function formatNumber(value: number): string {
	return value >= 1000 ? `${Math.round(value / 1000)}k` : `${value}`;
}

/** Extract valid `modelThinkingLevels` entries from effective settings, discarding malformed values. */
export function modelThinkingDefaults(value: unknown): Map<string, string> {
	const defaults = new Map<string, string>();
	if (typeof value !== "object" || value === null || Array.isArray(value)) return defaults;
	for (const [key, level] of Object.entries(value)) {
		if (typeof level === "string" && THINKING_LEVELS.has(level)) defaults.set(key, level);
	}
	return defaults;
}

/** Filter models by exact provider and case-insensitive query over provider, id, and name. */
export function filterModels<T extends { provider: string; id: string; name: string }>(
	models: readonly T[],
	filters: { provider?: string; query?: string },
): T[] {
	const query = filters.query?.trim().toLowerCase();
	return models.filter(
		(model) =>
			(!filters.provider || model.provider === filters.provider) &&
			(!query ||
				model.provider.toLowerCase().includes(query) ||
				model.id.toLowerCase().includes(query) ||
				model.name.toLowerCase().includes(query)),
	);
}

/** A model as rendered: plain data, no pi types. */
export interface ListingModel {
	/** `provider/id`. */
	key: string;
	id: string;
	name: string;
	current: boolean;
	scoped: boolean;
	/** Thinking level pinned by the scoped pattern, when set. */
	pinnedThinking?: string;
	/** Configured default thinking level from settings, when set. */
	defaultThinking?: string;
	thinkingLevels: readonly string[];
	contextWindow: number;
	maxTokens: number;
	input: readonly string[];
}

/** A provider group as rendered. */
export interface ListingProvider {
	provider: string;
	name: string;
	authConfigured: boolean;
	authSource?: string;
	authLabel?: string;
	truncated?: boolean;
	totalModels?: number;
	models: ListingModel[];
}

/** State for an explicitly requested provider with no matching models. */
export interface EmptyProviderState {
	provider: string;
	/** False when the id is not in the catalogue at all. */
	known: boolean;
	configured: boolean;
	source?: string;
	label?: string;
}

export interface RenderInput {
	/** Current session model, with its effective thinking level when present. */
	current?: { provider: string; model: string; thinkingLevel?: string };
	/** Resolved session picker set, for the header line. Omitted when unscoped. */
	scopedModels?: { provider: string; model: string; thinkingLevel?: string }[];
	total: number;
	/** Model count before provider/query filters, to tell "no auth" from "no match". */
	sourceTotal: number;
	availableOnly: boolean;
	scopedOnly?: boolean;
	query?: string;
	provider?: string;
	providers: ListingProvider[];
	emptyProvider?: EmptyProviderState;
	/** Pre-rendered notes such as a failed refresh. */
	notes?: string[];
}

/** Human-readable auth detail: `configured (source: label)` or `NOT configured`. */
export function formatAuthDetail(configured: boolean, source?: string, label?: string): string {
	if (!configured) return "NOT configured";
	const details = [source, label && label !== source ? label : undefined].filter((part): part is string => Boolean(part));
	return details.length > 0 ? `configured (${details.join(": ")})` : "configured";
}

/**
 * Models to show for a provider. Over the threshold, show up to `sample`
 * models with scoped and current models first.
 */
export function selectProviderModels<T extends { key: string }>(
	models: readonly T[],
	options: { currentKey?: string; scopedKeys: ReadonlySet<string>; threshold?: number; sample?: number },
): { shown: T[]; truncated: boolean; total: number } {
	const threshold = options.threshold ?? PROVIDER_SUMMARY_THRESHOLD;
	const sample = options.sample ?? SAMPLE_PER_PROVIDER;
	if (models.length <= threshold) return { shown: [...models], truncated: false, total: models.length };
	const prioritized = models.filter(
		(model) => options.scopedKeys.has(model.key) || model.key === options.currentKey,
	);
	const rest = models.filter(
		(model) => !options.scopedKeys.has(model.key) && model.key !== options.currentKey,
	);
	return { shown: [...prioritized, ...rest].slice(0, sample), truncated: true, total: models.length };
}

/** Render the listing text shown to the model. */
export function renderListing(input: RenderInput): string {
	const lines: string[] = [];
	if (input.current) {
		lines.push(
			`Current model: provider=${input.current.provider} model=${input.current.model}` +
				(input.current.thinkingLevel ? ` thinking=${input.current.thinkingLevel}` : ""),
		);
	}
	if (input.scopedModels && input.scopedModels.length > 0) {
		lines.push(
			`Scoped picker (${input.scopedModels.length}): ${input.scopedModels
				.map((scoped) => `${scoped.provider}/${scoped.model}${scoped.thinkingLevel ? `:${scoped.thinkingLevel}` : ""}`)
				.join(", ")}`,
		);
	}
	for (const note of input.notes ?? []) lines.push(note);

	const count = input.scopedOnly
		? `${input.total} scoped model(s)`
		: `${input.total} ${input.availableOnly ? "available" : "catalogued"} model(s)`;
	lines.push(
		`${count} across ${input.providers.length} provider(s)` +
			(input.query ? ` matching "${input.query}"` : "") +
			(input.provider ? ` for provider "${input.provider}"` : ""),
	);
	if (input.total === 0) {
		if (input.scopedOnly) {
			lines.push(
				input.scopedModels && input.scopedModels.length > 0
					? "No scoped models match the filter."
					: "No models are scoped to this session; all available models are usable. Omit scopedOnly: true or configure enabledModels / --models.",
			);
		} else if (input.availableOnly && input.sourceTotal === 0) {
			lines.push(
				"No models with configured auth. Try availableOnly: false for the full catalogue, or log in / set a key for a provider.",
			);
		} else {
			lines.push("No models match the filter.");
		}
		if (input.emptyProvider) {
			const provider = input.emptyProvider;
			lines.push(
				provider.known
					? `Provider "${provider.provider}": auth ${formatAuthDetail(provider.configured, provider.source, provider.label)}.`
					: `Provider "${provider.provider}": not in the catalogue.`,
			);
		}
	}
	for (const group of input.providers) {
		const heading =
			group.name && group.name !== group.provider ? `${group.name} (${group.provider})` : group.provider;
		const truncated = group.truncated ? ` — ${group.totalModels} model(s), showing ${group.models.length}` : "";
		lines.push(
			"",
			`## ${heading} — auth: ${formatAuthDetail(group.authConfigured, group.authSource, group.authLabel)}${truncated}`,
		);
		for (const model of group.models) {
			const name = model.name && model.name !== model.id ? ` — ${model.name}` : "";
			const pinned = model.scoped && model.pinnedThinking ? `, pinned: ${model.pinnedThinking}` : "";
			lines.push(
				`${model.current ? "* " : "- "}${model.id}${name} ` +
					`(ctx ${formatNumber(model.contextWindow)}, max ${formatNumber(model.maxTokens)}, ${model.input.join("+")}, ` +
					`thinking: ${model.thinkingLevels.join(", ")}${model.defaultThinking ? ` (default: ${model.defaultThinking})` : ""})` +
					`${model.scoped ? ` [scoped${pinned}]` : ""}`,
			);
		}
		if (group.truncated) {
			lines.push(`  … and ${(group.totalModels ?? 0) - group.models.length} more — narrow with provider or query for full detail.`);
		}
	}
	lines.push(
		"",
		"Spawn: pass the provider from the heading, the model id from the line, and a thinking level listed for that model (omit thinking to inherit this session's level).",
	);
	return lines.join("\n");
}
