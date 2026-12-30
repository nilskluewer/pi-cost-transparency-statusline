import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

export type SegmentId =
	| "cwd"
	| "git-branch"
	| "git-worktree"
	| "model"
	| "thinking"
	| "run-state"
	| "input"
	| "output"
	| "cache-read"
	| "cache-write"
	| "cache-hit"
	| "context"
	| "session-cost"
	| "cost-per-million-output"
	| "task-progress"
	| "subscription-quota";

export interface SegmentDefinition {
	id: SegmentId;
	label: string;
	description: string;
}

export type LayoutId = "detailed" | "minimal";

export interface LayoutDefinition {
	id: LayoutId;
	label: string;
	description: string;
}

export const LAYOUTS: readonly LayoutDefinition[] = [
	{ id: "detailed", label: "detailed", description: "Full token and cost table with progress rails" },
	{ id: "minimal", label: "minimal", description: "Compact two-line layout with 2-decimal costs and Pi-style context %" },
];

export type ThemeId =
	| "pastel-sci-fi"
	| "pi-default"
	| "green-screen"
	| "amber-crt"
	| "monokai"
	| "solarized-dark"
	| "dracula"
	| "gruvbox"
	| "nord"
	| "tokyo-night"
	| "catppuccin-mocha";

export interface ThemeDefinition {
	id: ThemeId;
	label: string;
	description: string;
}

export const THEMES: readonly ThemeDefinition[] = [
	{ id: "pastel-sci-fi", label: "pastel sci-fi", description: "Current pastel telemetry palette" },
	{ id: "pi-default", label: "Pi default", description: "Pi's built-in neutral grey footer palette" },
	{ id: "green-screen", label: "green screen", description: "1970s phosphor terminal / IBM 3270" },
	{ id: "amber-crt", label: "amber CRT", description: "1980s amber monochrome monitor" },
	{ id: "monokai", label: "Monokai", description: "2006 TextMate and Sublime classic" },
	{ id: "solarized-dark", label: "Solarized dark", description: "2011 precision terminal palette" },
	{ id: "dracula", label: "Dracula", description: "2013 dark purple developer theme" },
	{ id: "gruvbox", label: "Gruvbox", description: "2013–14 warm retro groove palette" },
	{ id: "nord", label: "Nord", description: "2016 arctic blue palette" },
	{ id: "tokyo-night", label: "Tokyo Night", description: "2019 neon night developer theme" },
	{ id: "catppuccin-mocha", label: "Catppuccin Mocha", description: "2021 soothing pastel dark flavor" },
];

export const SEGMENTS: readonly SegmentDefinition[] = [
	{ id: "cwd", label: "current-dir", description: "Current working directory" },
	{ id: "git-branch", label: "git-branch", description: "Current Git branch" },
	{ id: "git-worktree", label: "git-worktree", description: "Current linked Git worktree name or no-worktree status" },
	{ id: "model", label: "model", description: "Current provider and model name" },
	{ id: "thinking", label: "reasoning", description: "Current thinking level" },
	{ id: "run-state", label: "run-state", description: "Ready, working, or thinking state" },
	{ id: "input", label: "input-tokens", description: "Accumulated input tokens and cost" },
	{ id: "output", label: "output-tokens", description: "Accumulated output tokens and cost" },
	{ id: "cache-read", label: "cache-read", description: "Accumulated cache-read tokens and cost" },
	{ id: "cache-write", label: "cache-write", description: "Accumulated cache-write tokens and cost" },
	{ id: "cache-hit", label: "cache-hit", description: "Prompt cache hit rate (detailed layout)" },
	{ id: "context", label: "context", description: "Context window usage" },
	{ id: "session-cost", label: "session-cost", description: "Estimated session cost" },
	{ id: "cost-per-million-output", label: "cost-per-million-output", description: "Total session cost per million output tokens" },
	{ id: "task-progress", label: "extension-status", description: "Statuses published by other Pi extensions (e.g. sandbox, tasks)" },
	{
		id: "subscription-quota",
		label: "subscription-quota",
		description: "Codex or Anthropic subscription quota when available",
	},
];

export interface StatuslineConfig {
	version: 2;
	layout: LayoutId;
	theme: ThemeId;
	segments: SegmentId[];
	hiddenExtensionStatuses: string[];
	quotaRefreshIntervalMs: number;
}

const DEFAULT_SEGMENTS: SegmentId[] = [
	"cwd",
	"git-branch",
	"git-worktree",
	"model",
	"thinking",
	"input",
	"output",
	"cache-read",
	"cache-write",
	"cache-hit",
	"context",
	"session-cost",
	"cost-per-million-output",
	"task-progress",
	"subscription-quota",
];

const DEFAULT_REFRESH_INTERVAL_MS = 60_000;
const CONFIG_FILE_NAME = "pi-cost-transparency-statusline.json";

export function getConfigPath(): string {
	return join(getAgentDir(), CONFIG_FILE_NAME);
}

export function createDefaultConfig(): StatuslineConfig {
	return {
		version: 2,
		layout: "detailed",
		theme: "pastel-sci-fi",
		segments: [...DEFAULT_SEGMENTS],
		hiddenExtensionStatuses: [],
		quotaRefreshIntervalMs: DEFAULT_REFRESH_INTERVAL_MS,
	};
}

export function listSegments(): readonly SegmentDefinition[] {
	return SEGMENTS;
}

export function listLayouts(): readonly LayoutDefinition[] {
	return LAYOUTS;
}

export function listThemes(): readonly ThemeDefinition[] {
	return THEMES;
}

export function isLayoutId(value: string): value is LayoutId {
	return LAYOUTS.some((layout) => layout.id === value);
}

export function isThemeId(value: string): value is ThemeId {
	return THEMES.some((theme) => theme.id === value);
}

export function isSegmentId(value: string): value is SegmentId {
	return SEGMENTS.some((segment) => segment.id === value);
}

export function normalizeConfig(value: unknown): StatuslineConfig {
	const fallback = createDefaultConfig();
	if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;

	const input = value as Record<string, unknown>;
	const layout = typeof input.layout === "string" && isLayoutId(input.layout) ? input.layout : fallback.layout;
	const theme = typeof input.theme === "string" && isThemeId(input.theme) ? input.theme : fallback.theme;
	const rawSegments = Array.isArray(input.segments) ? input.segments : fallback.segments;
	const selected = new Set(rawSegments.filter((segment): segment is SegmentId => typeof segment === "string" && isSegmentId(segment)));
	const segments = SEGMENTS.map((segment) => segment.id).filter((segment) => selected.has(segment));
	const rawHidden = Array.isArray(input.hiddenExtensionStatuses) ? input.hiddenExtensionStatuses : fallback.hiddenExtensionStatuses;
	const hiddenExtensionStatuses = [
		...new Set(rawHidden.filter((key): key is string => typeof key === "string" && key.trim().length > 0)),
	].sort((a, b) => a.localeCompare(b));
	const refresh = typeof input.quotaRefreshIntervalMs === "number" ? input.quotaRefreshIntervalMs : fallback.quotaRefreshIntervalMs;

	return {
		version: 2,
		layout,
		theme,
		segments,
		hiddenExtensionStatuses,
		quotaRefreshIntervalMs: Number.isFinite(refresh)
			? Math.max(10_000, Math.min(10 * 60_000, Math.round(refresh)))
			: fallback.quotaRefreshIntervalMs,
	};
}

export function loadConfig(path = getConfigPath()): StatuslineConfig {
	if (!existsSync(path)) return createDefaultConfig();
	try {
		return normalizeConfig(JSON.parse(readFileSync(path, "utf8")));
	} catch {
		return createDefaultConfig();
	}
}

/** Persist user preferences atomically so a running Pi session never reads a partial JSON file. */
export function saveConfig(config: StatuslineConfig, path = getConfigPath()): void {
	const normalized = normalizeConfig(config);
	mkdirSync(dirname(path), { recursive: true });
	const tempPath = join(dirname(path), `.${CONFIG_FILE_NAME}.${randomUUID()}.tmp`);
	try {
		writeFileSync(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
		renameSync(tempPath, path);
	} finally {
		rmSync(tempPath, { force: true });
	}
}

export function setLayout(config: StatuslineConfig, layout: LayoutId): StatuslineConfig {
	return normalizeConfig({ ...config, layout });
}

export function setTheme(config: StatuslineConfig, theme: ThemeId): StatuslineConfig {
	return normalizeConfig({ ...config, theme });
}

export function setSegment(config: StatuslineConfig, id: SegmentId, enabled: boolean): StatuslineConfig {
	const selected = new Set(config.segments);
	if (enabled) selected.add(id);
	else selected.delete(id);
	return normalizeConfig({ ...config, segments: SEGMENTS.map((segment) => segment.id).filter((segment) => selected.has(segment)) });
}

export function isSegmentEnabled(config: StatuslineConfig, id: SegmentId): boolean {
	return config.segments.includes(id);
}

export function isExtensionStatusEnabled(config: StatuslineConfig, key: string): boolean {
	return !config.hiddenExtensionStatuses.includes(key);
}

export function setExtensionStatus(config: StatuslineConfig, key: string, enabled: boolean): StatuslineConfig {
	const hidden = new Set(config.hiddenExtensionStatuses);
	if (enabled) hidden.delete(key);
	else if (key.trim().length > 0) hidden.add(key);
	return normalizeConfig({ ...config, hiddenExtensionStatuses: [...hidden] });
}

export function describeConfig(config: StatuslineConfig): string {
	const layout = LAYOUTS.find((item) => item.id === config.layout);
	const theme = THEMES.find((item) => item.id === config.theme);
	const layoutLine = `layout: ${layout?.label ?? config.layout}`;
	const themeLine = `theme: ${theme?.label ?? config.theme}`;
	const segmentLines = SEGMENTS.flatMap((segment) => {
		const line = `${config.segments.includes(segment.id) ? "✓" : " "} ${segment.label} — ${segment.description}`;
		if (segment.id !== "task-progress" || config.hiddenExtensionStatuses.length === 0) return [line];
		return [line, ...config.hiddenExtensionStatuses.map((key) => `    └ ${key} — hidden`)];
	});
	return [layoutLine, themeLine, ...segmentLines].join("\n");
}
