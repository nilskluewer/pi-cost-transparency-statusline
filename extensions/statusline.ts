/**
 * Cost transparency statusline for Pi.
 *
 * The footer stays deliberately local: token and cost values come from Pi's session entries,
 * while optional subscription quota values are refreshed through provider-native integrations.
 */

import {
	CONFIG_DIR_NAME,
	getAgentDir,
	getSettingsListTheme,
	type ExtensionAPI,
	type ExtensionContext,
	type ReadonlyFooterDataProvider,
} from "@earendil-works/pi-coding-agent";
import { Container, type SettingItem, SettingsList, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import {
	createDefaultConfig,
	describeConfig,
	isExtensionStatusEnabled,
	isLayoutId,
	isSegmentEnabled,
	isThemeId,
	listLayouts,
	listSegments,
	listThemes,
	loadConfig,
	normalizeConfig,
	saveConfig,
	setExtensionStatus,
	setLayout,
	setSegment,
	setTheme,
	type LayoutId,
	type SegmentId,
	type StatuslineConfig,
	type ThemeId,
} from "./config.ts";
import {
	fetchCodexQuota,
	formatQuota,
	parseAnthropicQuotaHeaders,
	quotaRemaining,
	type QuotaSnapshot,
} from "./quota.ts";

// ── 24-bit ANSI colour helper ───────────────────────────────────────────────
const rgb =
	(r: number, g: number, b: number) =>
	(text: string): string =>
		`\x1b[38;2;${r};${g};${b}m${text}\x1b[0m`;

type Color = (text: string) => string;

type Palette = {
	cwd: Color;
	branch: Color;
	worktree: Color;
	model: Color;
	thinking: Color;
	runState: Color;
	label: Color;
	tokIn: Color;
	tokOut: Color;
	tokCacheR: Color;
	tokCacheW: Color;
	cacheHit: Color;
	context: Color;
	contextEmpty: Color;
	contextText: Color;
	costIn: Color;
	costOut: Color;
	costCacheR: Color;
	costCacheW: Color;
	costTotal: Color;
	task: Color;
	quota: Color;
	warning: Color;
	error: Color;
	sep: Color;
};

interface ThemeColors {
	primary: string;
	secondary: string;
	warning: string;
	accent: string;
	good: string;
	status?: string;
	bad: string;
	text: string;
	muted: string;
	dim: string;
	empty: string;
}

function hexColor(value: string): Color {
	const hex = Number.parseInt(value.replace(/^#/, ""), 16);
	return rgb((hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff);
}

function makePalette(colors: ThemeColors): Palette {
	const primary = hexColor(colors.primary);
	const secondary = hexColor(colors.secondary);
	const warning = hexColor(colors.warning);
	const accent = hexColor(colors.accent);
	const good = hexColor(colors.good);
	const status = hexColor(colors.status ?? colors.good);
	const bad = hexColor(colors.bad);
	const text = hexColor(colors.text);
	const muted = hexColor(colors.muted);
	const dim = hexColor(colors.dim);
	const empty = hexColor(colors.empty);
	return {
		cwd: primary,
		branch: secondary,
		worktree: warning,
		model: accent,
		thinking: warning,
		runState: status,
		label: muted,
		tokIn: good,
		tokOut: bad,
		tokCacheR: secondary,
		tokCacheW: secondary,
		cacheHit: secondary,
		context: accent,
		contextEmpty: empty,
		contextText: text,
		costIn: good,
		costOut: bad,
		costCacheR: secondary,
		costCacheW: secondary,
		costTotal: status,
		task: primary,
		quota: status,
		warning,
		error: bad,
		sep: dim,
	};
}

// The palettes use the canonical colours of the original schemes where they exist.
const PALETTES: Record<ThemeId, Palette> = {
	"pastel-sci-fi": makePalette({
		primary: "#89cff0",
		secondary: "#ffbe98",
		warning: "#ffe28a",
		accent: "#c3b1e1",
		good: "#a8e6a3",
		status: "#98e4c6",
		bad: "#ff9aa2",
		text: "#e7dcff",
		muted: "#aaa6c2",
		dim: "#504c60",
		empty: "#454154",
	}),
	// Pi's built-in dark footer palette (dim #7e888e, muted #9da5a9, warning #cd9a22, error #ea7f81).
	"pi-default": {
		cwd: hexColor("#7e888e"),
		branch: hexColor("#7e888e"),
		worktree: hexColor("#7e888e"),
		model: hexColor("#7e888e"),
		thinking: hexColor("#7e888e"),
		runState: hexColor("#9da5a9"),
		label: hexColor("#768186"),
		tokIn: hexColor("#9da5a9"),
		tokOut: hexColor("#9da5a9"),
		tokCacheR: hexColor("#9da5a9"),
		tokCacheW: hexColor("#9da5a9"),
		cacheHit: hexColor("#9da5a9"),
		context: hexColor("#9da5a9"),
		contextEmpty: hexColor("#4a5156"),
		contextText: hexColor("#7e888e"),
		costIn: hexColor("#9da5a9"),
		costOut: hexColor("#9da5a9"),
		costCacheR: hexColor("#9da5a9"),
		costCacheW: hexColor("#9da5a9"),
		costTotal: hexColor("#9da5a9"),
		task: hexColor("#7e888e"),
		quota: hexColor("#9da5a9"),
		warning: hexColor("#cd9a22"),
		error: hexColor("#ea7f81"),
		sep: hexColor("#5a6368"),
	},
	"green-screen": makePalette({
		primary: "#54d68b",
		secondary: "#84f7aa",
		warning: "#d7f56b",
		accent: "#a5ffd6",
		good: "#66ff99",
		bad: "#ff7777",
		text: "#b7f7c5",
		muted: "#5aa879",
		dim: "#2b6d4a",
		empty: "#123a29",
	}),
	"amber-crt": makePalette({
		primary: "#ffb52e",
		secondary: "#f08a24",
		warning: "#ffe08a",
		accent: "#ffc65c",
		good: "#ffd166",
		bad: "#ff7043",
		text: "#ffd58a",
		muted: "#b8782f",
		dim: "#623b13",
		empty: "#3f2208",
	}),
	monokai: makePalette({
		primary: "#66d9ef",
		secondary: "#fd971f",
		warning: "#e6db74",
		accent: "#ae81ff",
		good: "#a6e22e",
		bad: "#f92672",
		text: "#f8f8f2",
		muted: "#75715e",
		dim: "#49483e",
		empty: "#3e3d32",
	}),
	"solarized-dark": makePalette({
		primary: "#2aa198",
		secondary: "#cb4b16",
		warning: "#b58900",
		accent: "#6c71c4",
		good: "#859900",
		bad: "#dc322f",
		text: "#93a1a1",
		muted: "#657b83",
		dim: "#586e75",
		empty: "#073642",
	}),
	dracula: makePalette({
		primary: "#8be9fd",
		secondary: "#ffb86c",
		warning: "#f1fa8c",
		accent: "#bd93f9",
		good: "#50fa7b",
		bad: "#ff5555",
		text: "#f8f8f2",
		muted: "#6272a4",
		dim: "#44475a",
		empty: "#44475a",
	}),
	gruvbox: makePalette({
		primary: "#8ec07c",
		secondary: "#fe8019",
		warning: "#fabd2f",
		accent: "#d3869b",
		good: "#b8bb26",
		bad: "#fb4934",
		text: "#ebdbb2",
		muted: "#a89984",
		dim: "#665c54",
		empty: "#3c3836",
	}),
	nord: makePalette({
		primary: "#88c0d0",
		secondary: "#d08770",
		warning: "#ebcb8b",
		accent: "#b48ead",
		good: "#a3be8c",
		bad: "#bf616a",
		text: "#eceff4",
		muted: "#81a1c1",
		dim: "#4c566a",
		empty: "#3b4252",
	}),
	"tokyo-night": makePalette({
		primary: "#7dcfff",
		secondary: "#ff9e64",
		warning: "#e0af68",
		accent: "#bb9af7",
		good: "#9ece6a",
		bad: "#f7768e",
		text: "#c0caf5",
		muted: "#a9b1d6",
		dim: "#3b4261",
		empty: "#24283b",
	}),
	"catppuccin-mocha": makePalette({
		primary: "#89dceb",
		secondary: "#fab387",
		warning: "#f9e2af",
		accent: "#cba6f7",
		good: "#a6e3a1",
		bad: "#f38ba8",
		text: "#cdd6f4",
		muted: "#a6adc8",
		dim: "#45475a",
		empty: "#313244",
	}),
};

function getPalette(theme: ThemeId): Palette {
	return PALETTES[theme] ?? PALETTES["pastel-sci-fi"];
}

const STATUSLINE_STATUS_KEY = "pi-cost-transparency-statusline";

type RunState = "Ready" | "Thinking" | "Working";

interface Totals {
	tokIn: number;
	tokOut: number;
	tokCacheRead: number;
	tokCacheWrite: number;
	costIn: number;
	costOut: number;
	costCacheRead: number;
	costCacheWrite: number;
	costTotal: number;
}

function getGitWorktreeName(cwd: string): string | undefined {
	try {
		const gitDir = execFileSync("git", ["-C", cwd, "rev-parse", "--git-dir"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim().replaceAll("\\", "/");
		if (!gitDir.includes("/.git/worktrees/") && !gitDir.startsWith(".git/worktrees/")) return undefined;

		const root = execFileSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		return root ? basename(root) : undefined;
	} catch {
		return undefined;
	}
}

function isUsingOAuth(ctx: ExtensionContext): boolean {
	if (!ctx.model) return false;
	try {
		return ctx.modelRegistry.isUsingOAuth(ctx.model);
	} catch {
		return false;
	}
}

function isCodexSubscription(ctx: ExtensionContext): boolean {
	return ctx.model?.provider === "openai-codex" && isUsingOAuth(ctx);
}

function isAnthropicSubscription(ctx: ExtensionContext): boolean {
	return ctx.model?.provider === "anthropic" && isUsingOAuth(ctx);
}

function formatError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function abbreviateSegment(segment: string): string {
	const graphemes = Array.from(graphemeSegmenter.segment(segment), ({ segment: g }) => g);
	if (graphemes.length <= 1) return segment;
	return graphemes[0] === "." ? `.${graphemes[1]}` : graphemes[0];
}

function shortenCwd(rawCwd: string, home: string): string {
	const normalizedCwd = rawCwd.replaceAll("\\", "/");
	const normalizedHome = home.replaceAll("\\", "/").replace(/\/+$/, "");
	const isHome = normalizedHome.length > 0 && (normalizedCwd === normalizedHome || normalizedCwd.startsWith(`${normalizedHome}/`));
	const display = isHome ? `~${normalizedCwd.slice(normalizedHome.length)}` : normalizedCwd;
	const trimmed = display.length > 1 ? display.replace(/\/+$/, "") : display;

	if (trimmed === "~" || trimmed === "/") return trimmed;

	let prefix = "";
	let rest = trimmed;
	if (rest.startsWith("~/")) {
		prefix = "~/";
		rest = rest.slice(2);
	} else if (rest.startsWith("/")) {
		prefix = "/";
		rest = rest.slice(1);
	}

	const parts = rest.split("/").filter(Boolean);
	if (parts.length <= 1) return prefix + parts.join("/");

	const last = parts.at(-1)!;
	return `${prefix}${[...parts.slice(0, -1).map(abbreviateSegment), last].join("/")}`;
}

function formatCompactTokens(tokens: number): string {
	if (tokens < 1_000) return `${tokens}`;
	if (tokens < 10_000) return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
	if (tokens < 1_000_000) return `${Math.round(tokens / 1_000)}k`;
	if (tokens < 10_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
	return `${Math.round(tokens / 1_000_000)}M`;
}

function formatTokenCount(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
	return `${n}`;
}

function formatExactTokenCount(n: number): string {
	return n.toLocaleString("en-US");
}

function readCompactionEnabledFromFile(filePath: string): boolean | undefined {
	try {
		const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
		const parsed = JSON.parse(raw) as { compaction?: { enabled?: unknown } };
		return typeof parsed?.compaction?.enabled === "boolean" ? parsed.compaction.enabled : undefined;
	} catch {
		return undefined;
	}
}

function fileStamp(filePath: string): string {
	try {
		const stat = statSync(filePath);
		return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
	} catch {
		return "missing";
	}
}

/** Resolve Pi's effective `compaction.enabled` setting (project overrides global, defaults to true). */
function createAutoCompactReader(): (cwd: string) => boolean {
	let cache:
		| {
				globalPath: string;
				projectPath: string;
				globalStamp: string;
				projectStamp: string;
				enabled: boolean;
		  }
		| undefined;

	return (cwd: string): boolean => {
		const globalPath = join(getAgentDir(), "settings.json");
		const projectPath = join(cwd, CONFIG_DIR_NAME, "settings.json");
		const globalStamp = fileStamp(globalPath);
		const projectStamp = fileStamp(projectPath);

		if (
			cache &&
			cache.globalPath === globalPath &&
			cache.projectPath === projectPath &&
			cache.globalStamp === globalStamp &&
			cache.projectStamp === projectStamp
		) {
			return cache.enabled;
		}

		const globalEnabled = globalStamp !== "missing" ? readCompactionEnabledFromFile(globalPath) : undefined;
		const projectEnabled = projectStamp !== "missing" ? readCompactionEnabledFromFile(projectPath) : undefined;
		const enabled = projectEnabled ?? globalEnabled ?? true;

		cache = { globalPath, projectPath, globalStamp, projectStamp, enabled };
		return enabled;
	};
}

function formatContext(
	ctxUsage: ReturnType<ExtensionContext["getContextUsage"]>,
	fallbackWindow: number | undefined,
	c: Palette,
	autoCompactEnabled = true,
): string {
	const window = ctxUsage?.contextWindow ?? fallbackWindow;
	if (!window || window <= 0) return c.label("n/a");

	const autoSuffix = autoCompactEnabled ? " (auto)" : "";
	const tokens = ctxUsage?.tokens;
	const percent = ctxUsage?.percent;
	if (tokens === null || tokens === undefined || percent === null || percent === undefined) {
		return c.label(`?/${formatCompactTokens(window)}${autoSuffix}`);
	}

	const text = `${formatCompactTokens(tokens)}/${formatCompactTokens(window)} (${percent.toFixed(1)}%)${autoSuffix}`;
	if (percent > 90) return c.error(text);
	if (percent > 70) return c.warning(text);
	return c.contextText(text);
}

function formatUsd(n: number, decimals = 4): string {
	return `$${n.toFixed(decimals)}`;
}

function collectTotals(ctx: ExtensionContext): Totals {
	const totals: Totals = {
		tokIn: 0,
		tokOut: 0,
		tokCacheRead: 0,
		tokCacheWrite: 0,
		costIn: 0,
		costOut: 0,
		costCacheRead: 0,
		costCacheWrite: 0,
		costTotal: 0,
	};

	for (const entry of ctx.sessionManager.getEntries()) {
		const usage = entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary"
			? entry.usage
			: entry.type === "message" && (entry.message.role === "assistant" || entry.message.role === "toolResult")
				? entry.message.usage
				: undefined;
		if (!usage) continue;
		totals.tokIn += usage.input;
		totals.tokOut += usage.output;
		totals.tokCacheRead += usage.cacheRead;
		totals.tokCacheWrite += usage.cacheWrite;
		totals.costIn += usage.cost.input;
		totals.costOut += usage.cost.output;
		totals.costCacheRead += usage.cost.cacheRead;
		totals.costCacheWrite += usage.cost.cacheWrite;
		totals.costTotal += usage.cost.total;
	}

	return totals;
}

const EXTENSION_STATUS_ITEM_PREFIX = "ext:";

interface ExtensionStatusOption {
	key: string;
	activeText?: string;
}

function cleanStatusValue(value: string): string {
	return value.replace(/[\r\n\t]/g, " ").replace(/ +/g, " ").trim();
}

function statusText(footerData: ReadonlyFooterDataProvider, config: StatuslineConfig, c: Palette): string | undefined {
	const statuses = [...footerData.getExtensionStatuses()]
		.filter(([key, value]) => key !== STATUSLINE_STATUS_KEY && isExtensionStatusEnabled(config, key) && value.trim().length > 0)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([key, value]) => {
			const clean = cleanStatusValue(value);
			const plain = stripVTControlCharacters(clean).toLowerCase();
			return plain.startsWith(key.toLowerCase()) ? clean : `${c.label(`${key}:`)} ${clean}`;
		});
	return statuses.length > 0 ? statuses.join(c.sep("  ┊  ")) : undefined;
}

function collectExtensionStatusOptions(
	config: StatuslineConfig,
	activeStatuses: ReadonlyMap<string, string> | undefined,
	seenKeys: ReadonlySet<string>,
): ExtensionStatusOption[] {
	const keys = new Set<string>();
	const activeClean = new Map<string, string>();
	if (activeStatuses) {
		for (const [key, value] of activeStatuses) {
			if (key === STATUSLINE_STATUS_KEY || key.trim().length === 0) continue;
			const clean = cleanStatusValue(value);
			if (clean.length > 0) {
				keys.add(key);
				activeClean.set(key, stripVTControlCharacters(clean));
			}
		}
	}
	for (const key of seenKeys) {
		if (key !== STATUSLINE_STATUS_KEY && key.trim().length > 0) keys.add(key);
	}
	for (const key of config.hiddenExtensionStatuses) {
		if (key !== STATUSLINE_STATUS_KEY && key.trim().length > 0) keys.add(key);
	}
	return [...keys]
		.sort((a, b) => a.localeCompare(b))
		.map((key) => ({ key, activeText: activeClean.get(key) }));
}

function formatExtensionStatusDescription(option: ExtensionStatusOption, config: StatuslineConfig): string {
	if (option.activeText) {
		const preview = truncateToWidth(option.activeText, 80);
		return `Current: "${preview}" (status key: ${option.key})`;
	}
	if (!isExtensionStatusEnabled(config, option.key)) {
		return `Hidden in config; no active status right now (status key: ${option.key})`;
	}
	return `No active status right now (status key: ${option.key})`;
}

function statuslineSegment(config: StatuslineConfig, id: SegmentId): boolean {
	return isSegmentEnabled(config, id);
}

function saveSegmentConfig(config: StatuslineConfig, id: SegmentId, enabled: boolean): StatuslineConfig {
	const next = setSegment(config, id, enabled);
	saveConfig(next);
	return next;
}

function saveExtensionStatusConfig(config: StatuslineConfig, key: string, enabled: boolean): StatuslineConfig {
	const next = setExtensionStatus(config, key, enabled);
	saveConfig(next);
	return next;
}

function saveLayoutConfig(config: StatuslineConfig, layout: LayoutId): StatuslineConfig {
	const next = setLayout(config, layout);
	saveConfig(next);
	return next;
}

function saveThemeConfig(config: StatuslineConfig, theme: ThemeId): StatuslineConfig {
	const next = setTheme(config, theme);
	saveConfig(next);
	return next;
}

async function openStatuslineSelector(
	ctx: ExtensionContext,
	getConfig: () => StatuslineConfig,
	setConfig: (config: StatuslineConfig) => void,
	getExtensionStatuses: () => ExtensionStatusOption[],
	refresh: () => void,
): Promise<void> {
	if (ctx.mode !== "tui") {
		ctx.ui.notify("/statusline requires TUI mode", "error");
		return;
	}

	await ctx.ui.custom<void>((tui, theme, _keybindings, done) => {
		const title = new Text(
			theme.fg("accent", theme.bold("Configure Status Line")) +
				"\n" +
				theme.fg("muted", "Choose a layout, color theme, and the items to display in the status line."),
			1,
			1,
		);
		const segmentIds = new Set(listSegments().map((segment) => segment.id));
		const layoutIds = new Set(listLayouts().map((item) => item.id));
		const themeIds = new Set(listThemes().map((item) => item.id));
		const extensionOptions = getExtensionStatuses();
		const extensionKeyById = new Map(
			extensionOptions.map((option) => [`${EXTENSION_STATUS_ITEM_PREFIX}${option.key}`, option.key]),
		);
		const settingsTheme = getSettingsListTheme();
		const checkboxTheme = {
			...settingsTheme,
			value: (value: string, selected: boolean) =>
				settingsTheme.value(value === "enabled" ? "[x]" : value === "disabled" ? "[]" : value, selected),
		};
		const items: SettingItem[] = [
			{
				id: "layout",
				label: "layout",
				description: "Switch between the full telemetry table and the minimal 2-line layout",
				currentValue: getConfig().layout,
				values: listLayouts().map((item) => item.id),
			},
			{
				id: "theme",
				label: "color-theme",
				description: "Switch the statusline palette without changing Pi's main theme",
				currentValue: getConfig().theme,
				values: listThemes().map((item) => item.id),
			},
			...listSegments().flatMap((segment): SettingItem[] => {
				const segmentItem: SettingItem = {
					id: segment.id,
					label: segment.label,
					description: segment.description,
					currentValue: statuslineSegment(getConfig(), segment.id) ? "enabled" : "disabled",
					values: ["enabled", "disabled"],
				};
				if (segment.id !== "task-progress") return [segmentItem];
				return [
					segmentItem,
					...extensionOptions.map((option): SettingItem => ({
						id: `${EXTENSION_STATUS_ITEM_PREFIX}${option.key}`,
						label: `  └ ${truncateToWidth(option.key, 32)}`,
						description: formatExtensionStatusDescription(option, getConfig()),
						currentValue: isExtensionStatusEnabled(getConfig(), option.key) ? "enabled" : "disabled",
						values: ["enabled", "disabled"],
					})),
				];
			}),
			{
				id: "reset",
				label: "Reset defaults",
				description: "Restore the default item set",
				currentValue: "reset",
				values: ["reset"],
			},
		];

		let settingsList: SettingsList;
		const container = new Container();
		container.addChild(title);
		settingsList = new SettingsList(
			items,
			Math.min(items.length + 2, 15),
			checkboxTheme,
			(id, newValue) => {
				try {
					if (id === "reset") {
						const next = createDefaultConfig();
						saveConfig(next);
						setConfig(next);
						settingsList.updateValue("layout", next.layout);
						settingsList.updateValue("theme", next.theme);
						for (const segment of listSegments()) {
							settingsList.updateValue(
								segment.id,
								statuslineSegment(next, segment.id) ? "enabled" : "disabled",
							);
						}
						for (const extItemId of extensionKeyById.keys()) {
							settingsList.updateValue(extItemId, "enabled");
						}
					} else if (layoutIds.has(newValue as LayoutId) && id === "layout") {
						const next = saveLayoutConfig(getConfig(), newValue as LayoutId);
						setConfig(next);
					} else if (themeIds.has(newValue as ThemeId) && id === "theme") {
						const next = saveThemeConfig(getConfig(), newValue as ThemeId);
						setConfig(next);
					} else if (segmentIds.has(id as SegmentId)) {
						const next = saveSegmentConfig(getConfig(), id as SegmentId, newValue === "enabled");
						setConfig(next);
					} else if (extensionKeyById.has(id)) {
						const next = saveExtensionStatusConfig(getConfig(), extensionKeyById.get(id)!, newValue === "enabled");
						setConfig(next);
					}
					refresh();
					tui.requestRender();
				} catch (error) {
					ctx.ui.notify(`Could not save statusline settings: ${formatError(error)}`, "error");
				}
			},
			() => done(undefined),
			{ enableSearch: true },
		);
		container.addChild(settingsList);

		return {
			render: (width: number) => container.render(width),
			invalidate: () => container.invalidate(),
			handleInput: (data: string) => {
				settingsList.handleInput(data);
				tui.requestRender();
			},
		};
	});
}

export default function (pi: ExtensionAPI) {
	let config = loadConfig();
	let quotaSnapshot: QuotaSnapshot | undefined;
	let requestRender: (() => void) | undefined;
	let activeFooterData: ReadonlyFooterDataProvider | undefined;
	let quotaTimer: ReturnType<typeof setInterval> | undefined;
	let sessionGeneration = 0;
	let runState: RunState = "Ready";
	let worktreeName: string | undefined;
	const seenExtensionStatusKeys = new Set<string>();
	const isAutoCompactEnabled = createAutoCompactReader();

	const refresh = () => requestRender?.();

	const clearQuotaTimer = () => {
		if (quotaTimer) clearInterval(quotaTimer);
		quotaTimer = undefined;
	};

	const refreshCodexQuota = async (ctx: ExtensionContext, generation: number) => {
		if (ctx.mode !== "tui" || !isCodexSubscription(ctx) || generation !== sessionGeneration) return;
		const next = await fetchCodexQuota();
		if (generation !== sessionGeneration) return;
		quotaSnapshot = next;
		refresh();
	};

	const startQuotaRefresh = (ctx: ExtensionContext) => {
		clearQuotaTimer();
		quotaSnapshot = undefined;
		const generation = sessionGeneration;
		if (ctx.mode !== "tui" || !isCodexSubscription(ctx)) {
			refresh();
			return;
		}
		void refreshCodexQuota(ctx, generation);
		quotaTimer = setInterval(() => void refreshCodexQuota(ctx, generation), config.quotaRefreshIntervalMs);
		quotaTimer.unref?.();
	};

	const applyConfig = (next: StatuslineConfig, ctx?: ExtensionContext) => {
		config = normalizeConfig(next);
		if (ctx) startQuotaRefresh(ctx);
		refresh();
	};

	const setSegmentFromCommand = (ctx: ExtensionContext, name: string | undefined, enabled: boolean) => {
		if (!name || !listSegments().some((segment) => segment.id === name)) {
			ctx.ui.notify(`Unknown segment "${name ?? ""}". Run /statusline list to see all segments.`, "warning");
			return;
		}
		try {
			const next = saveSegmentConfig(config, name as SegmentId, enabled);
			applyConfig(next, ctx);
			ctx.ui.notify(`Segment "${name}" turned ${enabled ? "on" : "off"}.`, "info");
		} catch (error) {
			ctx.ui.notify(`Could not save statusline settings: ${formatError(error)}`, "error");
		}
	};

	const resetConfig = (ctx: ExtensionContext) => {
		try {
			const next = createDefaultConfig();
			saveConfig(next);
			applyConfig(next, ctx);
			ctx.ui.notify("Statusline settings reset to defaults.", "info");
		} catch (error) {
			ctx.ui.notify(`Could not save statusline settings: ${formatError(error)}`, "error");
		}
	};

	const setLayoutFromCommand = (ctx: ExtensionContext, name: string | undefined) => {
		const layout = name?.toLowerCase();
		if (!layout) {
			const current = listLayouts().find((item) => item.id === config.layout);
			ctx.ui.notify(
				`Current layout: ${current?.label ?? config.layout}\nAvailable: ${listLayouts().map((item) => item.id).join(", ")}`,
				"info",
			);
			return;
		}
		if (!isLayoutId(layout)) {
			ctx.ui.notify(`Unknown layout "${name}". Available: ${listLayouts().map((item) => item.id).join(", ")}`, "warning");
			return;
		}
		try {
			const next = saveLayoutConfig(config, layout);
			applyConfig(next, ctx);
			ctx.ui.notify(`Statusline layout set to "${layout}".`, "info");
		} catch (error) {
			ctx.ui.notify(`Could not save statusline settings: ${formatError(error)}`, "error");
		}
	};

	const setThemeFromCommand = (ctx: ExtensionContext, name: string | undefined) => {
		const theme = name?.toLowerCase();
		if (!theme) {
			const current = listThemes().find((item) => item.id === config.theme);
			ctx.ui.notify(
				`Current theme: ${current?.label ?? config.theme}\nAvailable: ${listThemes().map((item) => item.id).join(", ")}`,
				"info",
			);
			return;
		}
		if (!isThemeId(theme)) {
			ctx.ui.notify(`Unknown theme "${name}". Available: ${listThemes().map((item) => item.id).join(", ")}`, "warning");
			return;
		}
		try {
			const next = saveThemeConfig(config, theme);
			applyConfig(next, ctx);
			ctx.ui.notify(`Statusline theme set to "${theme}".`, "info");
		} catch (error) {
			ctx.ui.notify(`Could not save statusline settings: ${formatError(error)}`, "error");
		}
	};

	const statuslineCommand = {
		description: "Configure statusline layout, theme, and items: list, layout, theme, add/on, remove/off, reset",
		handler: async (args: string, ctx: ExtensionContext) => {
			const tokens = args.trim().split(/\s+/).filter(Boolean);
			const command = tokens[0]?.toLowerCase();
			const name = tokens[1];

			if (!command) {
				await openStatuslineSelector(
					ctx,
					() => config,
					(next) => applyConfig(next, ctx),
					() => collectExtensionStatusOptions(config, activeFooterData?.getExtensionStatuses(), seenExtensionStatusKeys),
					refresh,
				);
				return;
			}
			if (command === "list") {
				ctx.ui.notify(describeConfig(config), "info");
				return;
			}
			if (command === "reset") {
				resetConfig(ctx);
				return;
			}
			if (command === "layout") {
				setLayoutFromCommand(ctx, name);
				return;
			}
			if (command === "theme") {
				setThemeFromCommand(ctx, name);
				return;
			}
			if (["on", "add"].includes(command)) {
				setSegmentFromCommand(ctx, name, true);
				return;
			}
			if (["off", "remove", "rm"].includes(command)) {
				setSegmentFromCommand(ctx, name, false);
				return;
			}
			ctx.ui.notify("Usage: /statusline [list|layout|theme|reset|on|off|add|remove] [layout|theme|segment]", "warning");
		},
		getArgumentCompletions: (argumentPrefix: string) => {
			const tokens = argumentPrefix.split(/\s+/);
			if (tokens.length <= 1) {
				const prefix = tokens[0] ?? "";
				return ["list", "layout", "theme", "reset", "on", "off", "add", "remove"]
					.filter((value) => value.startsWith(prefix))
					.map((value) => ({ value, label: value }));
			}
			const prefix = tokens.at(-1) ?? "";
			if (tokens[0] === "layout") {
				return listLayouts()
					.filter((layout) => layout.id.startsWith(prefix))
					.map((layout) => ({ value: layout.id, label: layout.label, description: layout.description }));
			}
			if (tokens[0] === "theme") {
				return listThemes()
					.filter((theme) => theme.id.startsWith(prefix))
					.map((theme) => ({ value: theme.id, label: theme.label, description: theme.description }));
			}
			if (!["on", "off", "add", "remove", "rm"].includes(tokens[0] ?? "")) return null;
			return listSegments()
				.filter((segment) => segment.id.startsWith(prefix))
				.map((segment) => ({ value: segment.id, label: segment.label, description: segment.description }));
		},
	};
	pi.registerCommand("statusline", statuslineCommand);

	pi.on("session_start", async (_event, ctx) => {
		sessionGeneration++;
		config = loadConfig();
		runState = "Ready";
		worktreeName = getGitWorktreeName(ctx.cwd);
		seenExtensionStatusKeys.clear();

		ctx.ui.setFooter((tui, theme, footerData) => {
			requestRender = () => tui.requestRender();
			activeFooterData = footerData;
			const unsubBranch = footerData.onBranchChange(() => tui.requestRender());

			return {
				dispose() {
					requestRender = undefined;
					if (activeFooterData === footerData) activeFooterData = undefined;
					unsubBranch();
				},
				invalidate() {},
				render(width: number): string[] {
					const c = getPalette(config.theme);
					const isMinimal = config.layout === "minimal";
					const totals = collectTotals(ctx);
					const enabled = (id: SegmentId) => statuslineSegment(config, id);
					const cacheWriteSupported = totals.tokCacheWrite > 0 || (ctx.model?.cost.cacheWrite ?? 0) > 0;

					const thinkingLabels: Record<string, string> = {
						off: "off",
						minimal: "minimal",
						low: "low",
						medium: "medium",
						high: "high",
						xhigh: "x-high",
						max: "max",
					};
					const thinking = thinkingLabels[pi.getThinkingLevel()] ?? pi.getThinkingLevel();
					const modelId = ctx.model?.id ?? "no model";
					const modelShort = modelId.includes("/") ? modelId.split("/").pop()! : modelId;
					const modelLabel = ctx.model ? `${ctx.model.provider}/${modelShort}` : modelShort;
					const home = homedir();
					const cwd = isMinimal
						? shortenCwd(ctx.cwd, home)
						: ctx.cwd === home || ctx.cwd.startsWith(`${home}/`)
							? `~${ctx.cwd.slice(home.length)}`
							: ctx.cwd;
					const branch = footerData.getGitBranch();

					const cwdPart = enabled("cwd") ? c.cwd(cwd) : "";
					const identityParts: string[] = [];
					if (enabled("git-branch") && branch) identityParts.push(c.branch(`⎇ ${branch}`));
					if (enabled("git-worktree")) {
						identityParts.push(c.worktree(worktreeName ? `⌂ worktree:${worktreeName}` : "⌂ no worktree"));
					}
					const rightParts: string[] = [];
					if (enabled("model")) rightParts.push(c.model(`◈ ${modelLabel}`));
					if (enabled("thinking")) rightParts.push(c.thinking(thinking));
					if (enabled("run-state")) {
						const stateColor = runState === "Working" ? c.costCacheW : runState === "Thinking" ? c.thinking : c.runState;
						rightParts.push(stateColor(runState));
					}
					const right1 = truncateToWidth(rightParts.join(c.label(" · ")), width, "");

					// Reserve the model's space first; shrink the leader and directory on resize.
					// Three columns leave room for the minimum leader: " ┄ ".
					const leftWidth = right1 ? Math.max(0, width - visibleWidth(right1) - 3) : width;
					const identity = truncateToWidth(identityParts.join("  "), leftWidth, "");
					const cwdSeparator = cwdPart && identity ? "  " : "";
					const cwdWidth = Math.max(0, leftWidth - visibleWidth(identity) - visibleWidth(cwdSeparator));
					const fixedCwd = cwdPart && cwdWidth > 0 ? truncateToWidth(cwdPart, cwdWidth) : "";
					const left1 = [fixedCwd, identity].filter((part) => visibleWidth(part) > 0).join("  ");

					let line1 = "";
					if (left1 && right1) {
						const leaderWidth = width - visibleWidth(left1) - visibleWidth(right1) - 2;
						line1 = left1 + c.sep(" " + "┄".repeat(leaderWidth) + " ") + right1;
					} else {
						line1 = left1 || right1;
					}

					const SEP = c.sep("  ┊  ");
					const metricsLines: string[] = [];
					const autoCompactEnabled = isAutoCompactEnabled(ctx.cwd);

					if (isMinimal) {
						const breakdownItems: string[] = [];
						if (enabled("input")) breakdownItems.push(c.label("In ") + c.costIn(formatUsd(totals.costIn, 2)));
						if (enabled("output")) breakdownItems.push(c.label("Out ") + c.costOut(formatUsd(totals.costOut, 2)));
						if (enabled("cache-read")) breakdownItems.push(c.label("R ") + c.costCacheR(formatUsd(totals.costCacheRead, 2)));
						if (enabled("cache-write")) {
							breakdownItems.push(c.label("W ") + c.costCacheW(cacheWriteSupported ? formatUsd(totals.costCacheWrite, 2) : "n/a"));
						}

						const summaryItems: string[] = [];
						if (enabled("session-cost")) {
							summaryItems.push(c.label("Total ") + c.costTotal(formatUsd(totals.costTotal, 2)));
						}
						if (enabled("cost-per-million-output")) {
							const rate = totals.tokOut > 0 ? formatUsd(totals.costTotal * 1_000_000 / totals.tokOut, 2) : "—";
							summaryItems.push(c.label("$/1M Out ") + c.costTotal(rate));
						}
						if (enabled("context")) {
							summaryItems.push(formatContext(ctx.getContextUsage(), ctx.model?.contextWindow, c, autoCompactEnabled));
						}

						const breakdownLine = breakdownItems.join("  ");
						const fullLine = [breakdownLine, ...summaryItems].filter(Boolean).join(SEP);

						if (fullLine) {
							if (visibleWidth(fullLine) <= width) {
								metricsLines.push(fullLine);
							} else {
								if (breakdownLine) metricsLines.push(breakdownLine);
								const summaryLine = summaryItems.join(SEP);
								if (summaryLine) {
									metricsLines.push(...(visibleWidth(summaryLine) <= width ? [summaryLine] : summaryItems));
								}
							}
						}
					} else {
						const totalInTokens = totals.tokIn + totals.tokCacheRead + totals.tokCacheWrite;
						const cacheHitPct = totalInTokens > 0 ? ((totals.tokCacheRead / totalInTokens) * 100).toFixed(1) : "0.0";

						const progressRail = (
							percent: number,
							fillColor: (text: string) => string,
							railWidth = 18,
						): string => {
							const pct = Math.max(0, Math.min(100, percent || 0));
							const filled = Math.round((pct / 100) * railWidth);
							return (
								c.sep("├") +
								fillColor("━".repeat(filled)) +
								c.contextEmpty("─".repeat(railWidth - filled)) +
								c.sep("┤")
							);
						};

						const ctxUsage = ctx.getContextUsage();
						const autoSuffix = autoCompactEnabled ? c.label(" (auto)") : "";
						const contextText = ctxUsage
							? `${c.context(formatExactTokenCount(ctxUsage.tokens ?? 0))}${c.label("/")}${c.context(formatExactTokenCount(ctxUsage.contextWindow))} tok ${progressRail(ctxUsage.percent ?? 0, c.cwd)} ${c.contextText(`${(ctxUsage.percent ?? 0).toFixed(1)}%`)}${autoSuffix}`
							: c.context("n/a");

						const columns: Array<{
							header: string;
							tokens: string;
							cost: string;
						}> = [];
						if (enabled("input")) columns.push({ header: c.tokIn("▲ ") + c.label("Input"), tokens: c.tokIn(formatTokenCount(totals.tokIn)), cost: c.costIn(formatUsd(totals.costIn)) });
						if (enabled("output")) columns.push({ header: c.tokOut("▼ ") + c.label("Output"), tokens: c.tokOut(formatTokenCount(totals.tokOut)), cost: c.costOut(formatUsd(totals.costOut)) });
						if (enabled("cache-read")) columns.push({ header: c.tokCacheR("◆ ") + c.label("Cache read"), tokens: c.tokCacheR(formatTokenCount(totals.tokCacheRead)), cost: c.costCacheR(formatUsd(totals.costCacheRead)) });
						if (enabled("cache-write")) columns.push({ header: c.tokCacheW("◆ ") + c.label("Cache write"), tokens: c.tokCacheW(cacheWriteSupported ? formatTokenCount(totals.tokCacheWrite) : "n/a"), cost: c.costCacheW(cacheWriteSupported ? formatUsd(totals.costCacheWrite) : "n/a") });
						if (enabled("cache-hit")) columns.push({ header: c.cacheHit("✦ ") + c.label("Cache hit"), tokens: c.cacheHit(`${cacheHitPct}%`), cost: progressRail(totalInTokens > 0 ? (totals.tokCacheRead / totalInTokens) * 100 : 0, c.cacheHit, 10) });

						const cells = columns.map((column) => {
							const columnWidth = Math.max(visibleWidth(column.header), visibleWidth(column.tokens), visibleWidth(column.cost));
							const pad = (value: string) => value + " ".repeat(columnWidth - visibleWidth(value));
							return { header: pad(column.header), tokens: pad(column.tokens), cost: pad(column.cost) };
						});
						if (cells.length > 0) {
							metricsLines.push(
								cells.map((cell) => cell.header).join(SEP),
								cells.map((cell) => cell.tokens).join(SEP),
								cells.map((cell) => cell.cost).join(SEP),
							);
						}

						const costItems: string[] = [];
						if (enabled("session-cost")) {
							costItems.push(c.costTotal("∑ ") + c.label("Total ") + c.costTotal(formatUsd(totals.costTotal)));
						}
						if (enabled("cost-per-million-output")) {
							const rate = totals.tokOut > 0 ? formatUsd(totals.costTotal * 1_000_000 / totals.tokOut) : "—";
							costItems.push(c.label("$/1M Output ") + c.costTotal(rate));
						}
						const contextLine = enabled("context") ? c.label("Context ") + contextText : "";
						const costLine = costItems.join(SEP);
						const gap = width - visibleWidth(contextLine) - visibleWidth(costLine);
						const summaryLines = contextLine && costLine && gap >= 2
							? [contextLine + " ".repeat(gap) + costLine]
							: [contextLine, ...(visibleWidth(costLine) <= width ? [costLine] : costItems)];
						metricsLines.push(...summaryLines);
					}

					for (const [key, value] of footerData.getExtensionStatuses()) {
						if (key !== STATUSLINE_STATUS_KEY && key.trim().length > 0 && value.trim().length > 0) {
							seenExtensionStatusKeys.add(key);
						}
					}

					const extraLines: string[] = [];
					if (enabled("task-progress")) {
						const progress = statusText(footerData, config, c);
						if (progress) extraLines.push(truncateToWidth(isMinimal ? progress : c.task("Task ") + progress, width));
					}
					if (enabled("subscription-quota") && quotaSnapshot) {
						const activeProvider = ctx.model?.provider;
						const matches = (quotaSnapshot.provider === "codex" && activeProvider === "openai-codex") ||
							(quotaSnapshot.provider === "anthropic" && activeProvider === "anthropic");
						if (matches) {
							const minimumRemaining = Math.min(...quotaSnapshot.windows.map(quotaRemaining));
							const color = minimumRemaining <= 10 ? c.error : minimumRemaining <= 25 ? c.warning : c.quota;
							extraLines.push(truncateToWidth(color(`Quota ${formatQuota(quotaSnapshot)}`), width));
						}
					}

					return [line1, ...metricsLines, ...extraLines]
						.filter((line) => line.length > 0)
						.map((line) => truncateToWidth(line, width, ""));
				},
			};
		});

		startQuotaRefresh(ctx);
	});

	pi.on("session_shutdown", async (_event, ctx) => {
		sessionGeneration++;
		clearQuotaTimer();
		quotaSnapshot = undefined;
		try {
			ctx.ui.setFooter(undefined);
		} catch {
			// The footer may already be disposed during a reload.
		}
	});

	pi.on("agent_start", () => {
		runState = "Thinking";
		refresh();
	});
	pi.on("turn_start", () => {
		runState = "Thinking";
		refresh();
	});
	pi.on("tool_execution_start", () => {
		runState = "Working";
		refresh();
	});
	pi.on("tool_execution_end", () => {
		runState = "Thinking";
		refresh();
	});
	pi.on("agent_end", () => {
		runState = "Ready";
		refresh();
	});
	pi.on("turn_end", async (_event, ctx) => {
		refresh();
		if (isCodexSubscription(ctx)) void refreshCodexQuota(ctx, sessionGeneration);
	});
	pi.on("model_select", async (_event, ctx) => {
		startQuotaRefresh(ctx);
		refresh();
	});
	pi.on("thinking_level_select", () => refresh());
	pi.on("after_provider_response", async (event, ctx) => {
		if (ctx.mode !== "tui" || !isAnthropicSubscription(ctx)) return;
		const next = parseAnthropicQuotaHeaders(event.headers);
		if (next) {
			quotaSnapshot = next;
			refresh();
		}
	});
}
