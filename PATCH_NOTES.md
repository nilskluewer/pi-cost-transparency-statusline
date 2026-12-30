# Patch notes

## 0.9.0

### Added

- Added inline per-extension status toggles under `extension-status` in the `/statusline` selector, persisted via `hiddenExtensionStatuses` and applied across both `minimal` and `detailed` layouts.

## 0.8.0

### Added

- Display Pi's `(auto)` auto-compaction indicator next to context usage in both `minimal` and `detailed` layouts when `compaction.enabled` is active (resolving project `.pi/settings.json` over global `settings.json`, updating live on `/settings` toggles).

## 0.7.3

- Clarified how to find the status line by token usage, session cost, and context window usage. No runtime changes.

## 0.7.1

### Changed

- Placed context usage inline next to the cost items in the `minimal` layout instead of right-aligning it, and included the absolute used context token count (`62k/1M (6.2%)`).

## 0.7.0

### Added

- Added selectable `layout` modes (`detailed` and `minimal`) via `/statusline` and `/statusline layout <detailed|minimal>`.
- Added the `minimal` 2-line layout with fish-style shortened directory paths, 2-decimal cost breakdown (`In`, `Out`, `R`, `W`, `Total`, `$/1M Out`) without symbols or token counts, Pi-style context usage (`6.2%/1M`) with warning/error thresholds, and clean extension status display.
- Added the `pi-default` color theme matching Pi's built-in neutral grey footer palette (`#7e888e` / `#9da5a9`) with Pi's warning (`#cd9a22`) and error (`#ea7f81`) highlights.

## 0.6.0

### Added

- Added the `cost-per-million-output` (`$/1M Output`) segment, enabled by default, showing all-in session cost per million output tokens.

### Changed

- Aggregated session token and cost totals across all session entries (`getEntries()`, including `usage`, `compaction`, `branch_summary`, `assistant`, and `toolResult` entries) using Pi's recorded `usage.cost.total`.

## Next release

### Added

- Added configurable statusline items through `/statusline`.
- Added the active provider ID to the model item.
- Added `[x]` and `[]` checkbox indicators to the statusline selector.
- Added task progress and extension-status display.
- Added Git worktree identity next to the Git branch in the statusline.
- Added Codex subscription quota support through the local Codex app server.
- Added Claude/Anthropic subscription quota support when provider rate-limit data is available.
- Added quota reset countdowns and Codex-style `weekly % left` wording.
- Added the statusline preview screenshot.
- Added ten switchable statusline themes: Pastel Sci-Fi, Green Screen, Amber CRT, Monokai, Solarized Dark, Dracula, Gruvbox, Nord, Tokyo Night, and Catppuccin Mocha.
- Added the interactive `theme-preview.html` gallery with historical context and palette sources.

### Changed

- The command surface is now intentionally limited to `/statusline`.
- The dotted separator now adjusts to the terminal width and keeps model details visible when the window gets narrower.
- Quota percentages are clearly labelled as remaining percentage rather than used percentage.
- Statusline preferences are persisted and can be changed without editing configuration files.
- Themes can be changed with `/statusline theme <theme-id>` or from the `/statusline` selector.

### Notes

- Codex quota requires ChatGPT OAuth authentication in the local Codex CLI.
- API-key authentication does not expose subscription quota data.
- Anthropic/Claude quota is shown only when Pi receives the relevant provider data.
