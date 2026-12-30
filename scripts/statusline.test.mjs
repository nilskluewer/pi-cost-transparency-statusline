import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

// Pi supplies these peer dependencies to extensions. Also support a global Pi
// install or wrapper script (such as inside a sandbox) without installing a second copy.
let hostParentURL;
function resolveHostPiEntry() {
  const candidates = [];
  if (process.env.PI_PACKAGE_DIR) {
    candidates.push(join(process.env.PI_PACKAGE_DIR, "dist/index.js"));
  }
  try {
    const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
    candidates.push(join(globalRoot, "@earendil-works/pi-coding-agent/dist/index.js"));
  } catch {}
  try {
    const piBin = execFileSync("which", ["pi"], { encoding: "utf8" }).trim();
    if (piBin && existsSync(piBin)) {
      const resolvedBin = realpathSync(piBin);
      const managedAgentDir = dirname(dirname(resolvedBin));
      const versionFile = join(managedAgentDir, "install/current-version");
      if (existsSync(versionFile)) {
        const version = readFileSync(versionFile, "utf8").trim();
        if (version) {
          candidates.push(
            join(managedAgentDir, "install/releases", version, "node_modules/@earendil-works/pi-coding-agent/dist/index.js"),
          );
        }
      }
      const content = readFileSync(resolvedBin, "utf8");
      const match = content.match(/['"]([^'"]+@earendil-works\/pi-coding-agent\/dist\/cli\.js)['"]/);
      if (match) candidates.push(join(dirname(match[1]), "index.js"));
    }
  } catch {}
  return candidates.find((candidate) => existsSync(candidate));
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith("@earendil-works/pi-")) throw error;
      if (!hostParentURL) {
        const entry = resolveHostPiEntry();
        if (!entry) throw error;
        hostParentURL = pathToFileURL(entry).href;
      }
      return nextResolve(specifier, { ...context, parentURL: hostParentURL });
    }
  },
});

const agentDir = mkdtempSync(join(tmpdir(), "pi-statusline-test-"));
const originalAgentDir = process.env.PI_CODING_AGENT_DIR;
process.env.PI_CODING_AGENT_DIR = agentDir;
after(() => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  rmSync(agentDir, { recursive: true, force: true });
});

const { default: statusline } = await import("../extensions/statusline.ts");
const { initTheme } = await import("@earendil-works/pi-coding-agent");
const { visibleWidth } = await import("@earendil-works/pi-tui");
const {
  createDefaultConfig,
  describeConfig,
  isExtensionStatusEnabled,
  loadConfig,
  normalizeConfig,
  setExtensionStatus,
} = await import("../extensions/config.ts");

initTheme();

async function createFooter({
  provider = "github-copilot",
  id = "gpt-6.1-sol",
  cwd = process.cwd(),
  branch = "main",
  layout = "detailed",
  theme = "pastel-sci-fi",
  segments,
  hiddenExtensionStatuses,
  noModel = false,
  entries = [],
  contextUsage,
  contextWindow,
  extensionStatuses = new Map(),
} = {}) {
  const config = createDefaultConfig();
  config.layout = layout;
  config.theme = theme;
  if (segments) config.segments = segments;
  if (hiddenExtensionStatuses) config.hiddenExtensionStatuses = hiddenExtensionStatuses;
  writeFileSync(join(agentDir, "pi-cost-transparency-statusline.json"), JSON.stringify(config));
  const handlers = new Map();
  const commands = new Map();
  const notifications = [];
  let footer;
  let customHandler;
  const stubTheme = {
    fg: (_color, text) => text,
    bold: (text) => text,
  };
  const ctx = {
    cwd,
    mode: "tui",
    model: noModel ? undefined : { provider, id, contextWindow, cost: { cacheWrite: 0 } },
    modelRegistry: { isUsingOAuth: () => false },
    sessionManager: { getEntries: () => entries },
    getContextUsage: () => contextUsage,
    ui: {
      notify(message, level) {
        notifications.push({ message, level });
      },
      async custom(factory) {
        if (!customHandler) return undefined;
        let finished = false;
        let result;
        const component = factory(
          { requestRender() {} },
          stubTheme,
          {},
          (value) => {
            finished = true;
            result = value;
          },
        );
        await customHandler(component, () => finished);
        return result;
      },
      setFooter(factory) {
        if (!factory) return;
        footer = factory({ requestRender() {} }, {}, {
          getGitBranch: () => branch,
          getExtensionStatuses: () => extensionStatuses,
          onBranchChange: () => () => {},
        });
      },
    },
  };
  statusline({
    on: (name, handler) => handlers.set(name, handler),
    registerCommand: (name, def) => commands.set(name, def),
    getThinkingLevel: () => "medium",
  });
  await handlers.get("session_start")({}, ctx);
  return {
    footer,
    ctx,
    handlers,
    commands,
    notifications,
    openSelector: async (interact) => {
      customHandler = interact;
      try {
        await commands.get("statusline").handler("", ctx);
      } finally {
        customHandler = undefined;
      }
    },
    header: (width) => stripVTControlCharacters(footer.render(width)[0] ?? ""),
  };
}

// Oracles: the requested provider identity comes from ctx.model.provider, not
// the model ID; Pi's TUI contract requires every rendered line to fit width.
// Wrong implementations rejected: fixed MODEL_COLUMN, provider inferred from
// the model ID, stale provider after a switch, and dangling segment separators.
test("model item includes the selected provider, including custom providers", async () => {
  for (const provider of ["github-copilot", "google-vertex", "anthropic", "openai-codex", "company-gateway"]) {
    const { header } = await createFooter({ provider });
    assert.ok(header(180).includes(`◈ ${provider}/gpt-6.1-sol · medium`), header(180));
  }
});

test("resize shrinks the leader and preserves the complete provider/model/reasoning", async () => {
  const { header, footer } = await createFooter();
  const expected = "◈ github-copilot/gpt-6.1-sol · medium";
  const wide = header(180);
  for (const width of [180, 160, 120, 100, 80, 60, 50, 42, 180]) {
    const line = header(width);
    assert.ok(line.endsWith(expected), `width ${width}: ${line}`);
    assert.equal(visibleWidth(line), width, `header should use available width ${width}`);
    for (const row of footer.render(width)) assert.ok(visibleWidth(row) <= width);
  }
  assert.ok((wide.match(/┄/g) ?? []).length > (header(160).match(/┄/g) ?? []).length);
  assert.equal(header(180), wide, "growing the terminal restores the original header");
});

test("very narrow widths stay bounded and prefer model information over directory", async () => {
  const { header, footer } = await createFooter();
  for (const width of [0, 1, 2, 3, 10, 20, 34, 35, 36, 37, 38, 39]) {
    for (const row of footer.render(width)) assert.ok(visibleWidth(row) <= width, `width ${width}: ${row}`);
    const line = header(width);
    assert.ok(!line.includes("┄"), `no leader without directory space: ${line}`);
    if (width >= 2) assert.ok(line.startsWith("◈ "), `width ${width}: ${line}`);
  }
});

test("provider updates when the selected model changes, without duplicating ID prefixes", async () => {
  const { header, ctx, handlers } = await createFooter();
  ctx.model = { provider: "google-vertex", id: "publishers/google/models/gemini-pro", cost: { cacheWrite: 0 } };
  await handlers.get("model_select")({}, ctx);
  const line = header(120);
  assert.ok(line.endsWith("◈ google-vertex/gemini-pro · medium"), line);
  assert.ok(!line.includes("github-copilot"));
});

test("missing model has a clear fallback", async () => {
  const { header } = await createFooter({ noModel: true });
  assert.ok(header(100).endsWith("◈ no model · medium"));
  assert.ok(!header(100).includes("undefined"));
});

test("disabled header segments leave no dangling dots or separators", async () => {
  const cases = [
    { segments: ["model"], expected: "◈ github-copilot/gpt-6.1-sol" },
    { segments: ["thinking"], expected: "medium" },
    { segments: ["run-state"], expected: "Ready" },
    { segments: ["cwd"], expected: "/project" },
    { segments: ["git-branch"], expected: "⎇ main" },
    { segments: ["git-worktree"], expected: "⌂ no worktree" },
    { segments: [], expected: "" },
  ];
  for (const { segments, expected } of cases) {
    const { header } = await createFooter({ cwd: "/project", segments });
    assert.equal(header(100), expected);
  }
});

test("long Git identity and wide Unicode paths cannot displace the model", async () => {
  const expected = "◈ github-copilot/gpt-6.1-sol · medium";
  for (const branch of ["main", "feature/修复", "feature/".repeat(20)]) {
    const { header, footer } = await createFooter({ cwd: "/项目/🚀/e\u0301/".repeat(10), branch });
    for (let width = 0; width <= 240; width++) {
      if (width >= visibleWidth(expected)) assert.ok(header(width).endsWith(expected), header(width));
      for (const row of footer.render(width)) assert.ok(visibleWidth(row) <= width);
    }
  }
});

function recordedUsage(output, total) {
  return {
    input: 20_000,
    output,
    cacheRead: 50_000,
    cacheWrite: 5_000,
    cost: { input: 0.1, output: 0.2, cacheRead: 0.3, cacheWrite: 0.4, total },
  };
}

test("cost per million output uses Pi's recorded totals and output across the whole session", async () => {
  const entries = [
    { type: "message", id: "current", parentId: null, message: { role: "assistant", usage: recordedUsage(60_000, 6) } },
    { type: "message", id: "other-branch", parentId: null, message: { role: "assistant", usage: recordedUsage(20_000, 2) } },
    { type: "message", message: { role: "toolResult", usage: recordedUsage(10_000, 2) } },
    { type: "message", message: { role: "toolResult" } },
    { type: "usage", usage: recordedUsage(5_000, 2) },
    { type: "compaction", usage: recordedUsage(4_000, 2) },
    { type: "branch_summary", usage: recordedUsage(1_000, 2) },
    { type: "compaction" },
  ];
  const { footer } = await createFooter({ entries, segments: ["context", "session-cost", "cost-per-million-output"] });
  const wide = footer.render(120).map(stripVTControlCharacters);
  assert.match(wide.at(-1), /Total \$16\.0000.*\$\/1M Output \$160\.0000/);
  const narrow = footer.render(28).map(stripVTControlCharacters);
  assert.ok(narrow.includes("∑ Total $16.0000"));
  assert.ok(narrow.includes("$/1M Output $160.0000"));
  assert.ok(narrow.every((row) => visibleWidth(row) <= 28));
});

test("the output cost segment is enabled by default and shows no rate without output", async () => {
  const entries = [{ type: "usage", usage: recordedUsage(0, 1) }];
  const { footer: defaults } = await createFooter({ entries });
  assert.match(defaults.render(120).map(stripVTControlCharacters).join("\n"), /\$\/1M Output —/);
  const { footer: enabled } = await createFooter({ entries, segments: ["cost-per-million-output"] });
  assert.deepEqual(enabled.render(120).map(stripVTControlCharacters), ["$/1M Output —"]);
});

test("minimal layout renders two lines with 2-decimal costs, no symbols or tokens, no cache hit, and Pi-style context", async () => {
  const entries = [
    {
      type: "message",
      message: {
        role: "assistant",
        usage: {
          input: 12_345,
          output: 3_456,
          cacheRead: 50_000,
          cacheWrite: 0,
          cost: { input: 0.0154, output: 0.0456, cacheRead: 0.0123, cacheWrite: 0, total: 0.0733 },
        },
      },
    },
  ];
  const { footer } = await createFooter({
    layout: "minimal",
    provider: "google-vertex",
    id: "gemini-4-neon",
    cwd: join(homedir(), "w/harness/pi-cost-transparency-statusline"),
    branch: "main",
    entries,
    contextUsage: { tokens: 62_000, contextWindow: 1_000_000, percent: 6.2 },
  });
  const lines = footer.render(120).map(stripVTControlCharacters);
  assert.equal(lines.length, 2, `expected 2-line minimal layout, got:\n${lines.join("\n")}`);
  assert.ok(lines[0].startsWith("~/w/h/pi-cost-transparency-statusline  ⎇ main  ⌂ no worktree"));
  assert.ok(lines[0].endsWith("◈ google-vertex/gemini-4-neon · medium"));
  assert.equal(lines[1], "In $0.02  Out $0.05  R $0.01  W n/a  ┊  Total $0.07  ┊  $/1M Out $21.21  ┊  62k/1M (6.2%) (auto)");

  const combined = lines.join("\n");
  assert.ok(!combined.includes("12k") && !combined.includes("50k") && !combined.includes("62,000"));
  assert.ok(!/[▲▼◆✦∑├━]/.test(combined) && !combined.includes("Cache hit"));

  const narrow = footer.render(28).map(stripVTControlCharacters);
  assert.ok(narrow.every((row) => visibleWidth(row) <= 28));
});

test("layout can be switched dynamically via /statusline layout and defaults to detailed", async () => {
  assert.equal(normalizeConfig({ version: 2, theme: "amber-crt", segments: ["cwd"] }).layout, "detailed");
  const { footer, ctx, commands } = await createFooter({
    cwd: join(homedir(), "w/harness/pi-cost-transparency-statusline"),
    contextUsage: { tokens: 62_000, contextWindow: 1_000_000, percent: 6.2 },
  });
  assert.ok(footer.render(120).length >= 5, "detailed layout starts with full telemetry table");
  await commands.get("statusline").handler("layout minimal", ctx);
  assert.equal(footer.render(120).length, 2, "switching to minimal collapses to 2 lines");
  await commands.get("statusline").handler("layout detailed", ctx);
  assert.ok(footer.render(120).length >= 5, "switching back restores detailed layout");
});

test("minimal directory shortening abbreviates ancestors, preserves dotfiles and leaf, and handles home boundaries", async () => {
  const home = homedir();
  const cases = [
    { cwd: home, expected: "~" },
    { cwd: join(home, "w"), expected: "~/w" },
    { cwd: join(home, "w/harness/pi-cost-transparency-statusline"), expected: "~/w/h/pi-cost-transparency-statusline" },
    { cwd: join(home, ".pi/agent/skills"), expected: "~/.p/a/skills" },
    { cwd: "/tmp/project/feature-worktree", expected: "/t/p/feature-worktree" },
    { cwd: "/project", expected: "/project" },
  ];
  for (const { cwd, expected } of cases) {
    const { header } = await createFooter({ layout: "minimal", cwd, segments: ["cwd"] });
    assert.equal(header(120), expected);
  }
});

test("pi-default theme uses Pi's neutral grey and highlights context thresholds with Pi warning/error colors", async () => {
  const { footer: unknown } = await createFooter({
    layout: "minimal",
    theme: "pi-default",
    segments: ["context"],
    contextUsage: { tokens: null, contextWindow: 1_000_000, percent: null },
  });
  assert.equal(stripVTControlCharacters(unknown.render(80)[0]), "?/1M (auto)");

  const { footer: normal } = await createFooter({
    layout: "minimal",
    theme: "pi-default",
    segments: ["cwd", "context"],
    cwd: "/project",
    contextUsage: { tokens: 100_000, contextWindow: 200_000, percent: 50 },
  });
  const { footer: warn } = await createFooter({
    layout: "minimal",
    theme: "pi-default",
    segments: ["context"],
    contextUsage: { tokens: 150_000, contextWindow: 200_000, percent: 75 },
  });
  const { footer: critical } = await createFooter({
    layout: "minimal",
    theme: "pi-default",
    segments: ["context"],
    contextUsage: { tokens: 190_000, contextWindow: 200_000, percent: 95 },
  });

  const normalRows = normal.render(80);
  assert.ok(normalRows[0].includes("\x1b[38;2;126;136;142m"), "cwd uses Pi dim grey #7e888e");
  assert.ok(normalRows[1].includes("\x1b[38;2;126;136;142m100k/200k (50.0%) (auto)"));
  assert.ok(warn.render(80)[0].includes("\x1b[38;2;205;154;34m150k/200k (75.0%) (auto)"), "warning uses Pi #cd9a22");
  assert.ok(critical.render(80)[0].includes("\x1b[38;2;234;127;129m190k/200k (95.0%) (auto)"), "error uses Pi #ea7f81");
});

test("extension statuses such as sandbox status are preserved cleanly in minimal layout", async () => {
  const statuses = new Map([
    ["sandbox", "sandbox: gondolin"],
    ["build", "running\nchecks"],
  ]);
  const { footer } = await createFooter({
    layout: "minimal",
    segments: ["cwd", "task-progress"],
    cwd: "/project",
    extensionStatuses: statuses,
  });
  const lines = footer.render(120).map(stripVTControlCharacters);
  assert.deepEqual(lines, ["/project", "build: running checks  ┊  sandbox: gondolin"]);
});

test("auto-compaction indicator (auto) follows Pi global and project settings in both layouts", async () => {
  const globalSettingsPath = join(agentDir, "settings.json");
  const projectDir = mkdtempSync(join(tmpdir(), "pi-statusline-proj-"));
  const projectSettingsDir = join(projectDir, ".pi");
  const projectSettingsPath = join(projectSettingsDir, "settings.json");
  const contextUsage = { tokens: 68_000, contextWindow: 272_000, percent: 25 };

  try {
    rmSync(globalSettingsPath, { force: true });

    const { footer: minimal } = await createFooter({
      layout: "minimal",
      cwd: projectDir,
      segments: ["context"],
      contextUsage,
    });
    const { footer: detailed } = await createFooter({
      layout: "detailed",
      cwd: projectDir,
      segments: ["context"],
      contextUsage,
    });

    // Default (no settings.json): auto-compaction enabled -> (auto) shown
    assert.equal(stripVTControlCharacters(minimal.render(120)[0]), "68k/272k (25.0%) (auto)");
    assert.match(stripVTControlCharacters(detailed.render(120)[0]), /^Context 68,000\/272,000 tok .* 25\.0% \(auto\)$/);

    // Global compaction.enabled: false -> hides (auto) on next render without restart
    writeFileSync(globalSettingsPath, JSON.stringify({ compaction: { enabled: false } }));
    assert.equal(stripVTControlCharacters(minimal.render(120)[0]), "68k/272k (25.0%)");
    assert.match(stripVTControlCharacters(detailed.render(120)[0]), /^Context 68,000\/272,000 tok .* 25\.0%$/);

    // Project compaction.enabled: true overrides global false
    mkdirSync(projectSettingsDir, { recursive: true });
    writeFileSync(projectSettingsPath, JSON.stringify({ compaction: { enabled: true } }));
    assert.equal(stripVTControlCharacters(minimal.render(120)[0]), "68k/272k (25.0%) (auto)");
    assert.match(stripVTControlCharacters(detailed.render(120)[0]), /^Context 68,000\/272,000 tok .* 25\.0% \(auto\)$/);

    // Project compaction.enabled: false overrides global true
    writeFileSync(globalSettingsPath, JSON.stringify({ compaction: { enabled: true } }));
    writeFileSync(projectSettingsPath, JSON.stringify({ compaction: { enabled: false } }));
    assert.equal(stripVTControlCharacters(minimal.render(120)[0]), "68k/272k (25.0%)");
    assert.match(stripVTControlCharacters(detailed.render(120)[0]), /^Context 68,000\/272,000 tok .* 25\.0%$/);
  } finally {
    rmSync(globalSettingsPath, { force: true });
    rmSync(projectDir, { recursive: true, force: true });
  }
});

test("hiddenExtensionStatuses normalizes cleanly and filters individual extension statuses in both layouts", async () => {
  assert.deepEqual(normalizeConfig({ version: 2, segments: ["cwd"] }).hiddenExtensionStatuses, []);
  assert.deepEqual(
    normalizeConfig({
      hiddenExtensionStatuses: ["sandbox", " ", 42, "dreaming", "sandbox", ""],
    }).hiddenExtensionStatuses,
    ["dreaming", "sandbox"],
  );

  const muted = setExtensionStatus(createDefaultConfig(), "dreaming", false);
  assert.equal(isExtensionStatusEnabled(muted, "dreaming"), false);
  assert.equal(isExtensionStatusEnabled(muted, "sandbox"), true);
  assert.match(describeConfig(muted), /✓ extension-status[^\n]*\n    └ dreaming — hidden/);
  assert.equal(isExtensionStatusEnabled(setExtensionStatus(muted, "dreaming", true), "dreaming"), true);

  const statuses = new Map([
    ["sandbox", "sandbox: gondolin"],
    ["dreaming", "idle"],
    ["plan-mode", "step 2/4"],
  ]);
  const { footer: minimal } = await createFooter({
    layout: "minimal",
    segments: ["cwd", "task-progress"],
    hiddenExtensionStatuses: ["dreaming"],
    cwd: "/project",
    extensionStatuses: statuses,
  });
  assert.deepEqual(
    minimal.render(120).map(stripVTControlCharacters),
    ["/project", "plan-mode: step 2/4  ┊  sandbox: gondolin"],
  );

  const { footer: detailed } = await createFooter({
    layout: "detailed",
    segments: ["cwd", "task-progress"],
    hiddenExtensionStatuses: ["dreaming", "plan-mode"],
    cwd: "/project",
    extensionStatuses: statuses,
  });
  assert.deepEqual(
    detailed.render(120).map(stripVTControlCharacters),
    ["/project", "Task sandbox: gondolin"],
  );

  // Hiding every active extension status omits the extension status line completely.
  const { footer: allHidden } = await createFooter({
    layout: "detailed",
    segments: ["cwd", "task-progress"],
    hiddenExtensionStatuses: ["dreaming", "plan-mode", "sandbox"],
    cwd: "/project",
    extensionStatuses: statuses,
  });
  assert.deepEqual(allHidden.render(120).map(stripVTControlCharacters), ["/project"]);
});

test("/statusline selector shows inline per-extension toggles under extension-status and persists changes", async () => {
  const statuses = new Map([
    ["sandbox", "sandbox: gondolin"],
    ["dreaming", "idle"],
    ["layout", "custom ext using a built-in id"],
    ["pi-cost-transparency-statusline", "internal"],
  ]);
  const { footer, openSelector, commands, ctx, notifications } = await createFooter({
    layout: "minimal",
    segments: ["cwd", "task-progress"],
    hiddenExtensionStatuses: ["saved-only"],
    cwd: "/project",
    extensionStatuses: statuses,
  });

  // Render once so transient keys seen during the session are also tracked after being cleared.
  footer.render(120);
  statuses.delete("dreaming");

  await openSelector((component) => {
    const view = (query = "") => {
      for (const ch of query) component.handleInput(ch);
      return component.render(100).map(stripVTControlCharacters).join("\n");
    };

    // Unfiltered list places indented extension rows right under extension-status and excludes self key.
    const initial = view();
    assert.ok(!initial.includes("pi-cost-transparency-statusline"), initial);

    // Search for "dreaming" (previously seen in session) and toggle it off.
    const dreamingView = view("dreaming");
    assert.match(dreamingView, /└ dreaming\s+\[x\]/);
    assert.match(dreamingView, /No active status right now \(status key: dreaming\)/);
    component.handleInput("\r");
    assert.match(component.render(100).map(stripVTControlCharacters).join("\n"), /└ dreaming\s+\[\]/);

    // Clear search, search for "layout" (colliding with built-in setting ID), verify live preview, and toggle off.
    for (let i = 0; i < "dreaming".length; i++) component.handleInput("\x7f");
    const layoutView = view("└ layout");
    assert.match(layoutView, /└ layout\s+\[x\]/);
    assert.match(layoutView, /Current: "custom ext using a built-in id" \(status key: layout\)/);
    component.handleInput("\r");

    // Verify saved-only hidden key is also listed and starts unchecked.
    for (let i = 0; i < "└ layout".length; i++) component.handleInput("\x7f");
    const savedView = view("saved-only");
    assert.match(savedView, /└ saved-only\s+\[\]/);
    assert.match(savedView, /Hidden in config; no active status right now \(status key: saved-only\)/);

    // Close selector with Escape.
    component.handleInput("\x1b");
  });

  // Built-in layout setting must be untouched while extension key "layout" is hidden.
  const persisted = loadConfig();
  assert.equal(persisted.layout, "minimal");
  assert.deepEqual(persisted.hiddenExtensionStatuses, ["dreaming", "layout", "saved-only"]);
  assert.deepEqual(
    footer.render(120).map(stripVTControlCharacters),
    ["/project", "sandbox: gondolin"],
  );

  // Reset defaults inside the selector restores all extension toggles to enabled.
  await openSelector((component) => {
    for (const ch of "Reset defaults") component.handleInput(ch);
    component.handleInput("\r");
    for (let i = 0; i < "Reset defaults".length; i++) component.handleInput("\x7f");
    for (const ch of "saved-only") component.handleInput(ch);
    const resetView = component.render(100).map(stripVTControlCharacters).join("\n");
    assert.match(resetView, /└ saved-only\s+\[x\]/);
    component.handleInput("\x1b");
  });
  assert.deepEqual(loadConfig().hiddenExtensionStatuses, []);

  // No extra CLI subcommands were added for extension toggles.
  await commands.get("statusline").handler("ext off sandbox", ctx);
  assert.equal(notifications.at(-1)?.level, "warning");
});
