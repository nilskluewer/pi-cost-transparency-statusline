# @nilskluewer/pi-cost-transparency-statusline

[![npm version](https://img.shields.io/npm/v/@nilskluewer/pi-cost-transparency-statusline?style=for-the-badge)](https://www.npmjs.com/package/@nilskluewer/pi-cost-transparency-statusline)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)

See token usage, session cost, prompt cache hit rate, and context window usage in a configurable status line for the [Pi coding agent](https://pi.dev/).

## Setup

```text
/statusline
```

After installing the package, run `/statusline` in Pi to open the selector and choose the status-line items to display.

![Pi cost transparency status line showing its pastel sci-fi telemetry dashboard](./assets/statusline-preview.png)

It replaces Pi's footer with a configurable telemetry status line available in two layouts (`detailed` and `minimal`):

- current working directory (shortened in `minimal` layout), Git branch, and Git worktree name or no-worktree status
- active provider, model, and thinking level
- `detailed` layout: accumulated input/output/cache-read/cache-write tokens, cache hit rate with progress rail, context progress rail, and 4-decimal cost breakdown
- `minimal` layout: compact two-line view with 2-decimal costs (`In`, `Out`, `R`, `W`, `Total`, `$/1M Out`) and inline context usage (`62k/1M (6.2%) (auto)` when auto-compaction is enabled)
- configurable extension statuses (such as sandbox status or task progress), with per-extension toggles inside `/statusline`
- Codex or Anthropic subscription quota when provider data is available

## Install

```bash
pi install npm:@nilskluewer/pi-cost-transparency-statusline
```

For local development, install the checkout directly. Pi keeps the path live, so edits are available after `/reload`:

```bash
pi install /absolute/path/to/pi-cost-transparency-statusline
```

## Configure

The `/statusline` selector follows Codex's status-line configuration pattern. Toggle items with Space or Enter, search with typing, and close with Escape. Preferences are stored in `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-cost-transparency-statusline.json`.

The same settings are available without the selector:

```text
/statusline list
/statusline layout minimal
/statusline layout detailed
/statusline theme pi-default
/statusline theme dracula
/statusline theme
/statusline add run-state
/statusline remove cost-per-million-output
/statusline remove cache-write
/statusline reset
```

Available items include provider/model, reasoning, Git branch/worktree, token/cost counters (input, output, cache read, cache write), cache hit rate (`detailed`), context usage, estimated session cost, cost per million output tokens, extension statuses, and subscription quota.

The model item includes the provider ID, for example `◈ github-copilot/gpt-6.1-sol · medium` or `◈ google-vertex/gemini-pro · medium`. It uses your existing model-item setting; no configuration change is needed.

The dotted separator adjusts to the terminal width. When the window gets narrower, the directory and Git details are shortened before the provider/model. The model details are shortened only when they cannot fit on their own.

### Themes

`/statusline` includes a switchable color-theme setting. The palette set combines the most recognizable terminal-era and developer themes rather than claiming a single universal popularity ranking:

| Theme ID | Historical reference |
| --- | --- |
| `pastel-sci-fi` | Existing default telemetry palette |
| `pi-default` | Pi's built-in neutral grey footer palette |
| `green-screen` | 1970s phosphor terminals and IBM 3270 |
| `amber-crt` | 1980s P3 amber monochrome monitors |
| `monokai` | 2006 TextMate; later Sublime Text default |
| `solarized-dark` | Ethan Schoonover's 2011 terminal palette |
| `dracula` | 2013 open-source dark theme |
| `gruvbox` | 2013–14 retro Vim palette |
| `nord` | 2016 arctic palette |
| `tokyo-night` | 2019 night-themed editor palette |
| `catppuccin-mocha` | 2021 pastel dark flavor |

Open [theme-preview.html](./theme-preview.html) for an interactive visual gallery and source links. The statusline uses 24-bit foreground colors, so each theme keeps the user's terminal background.

Historical references: [Smithsonian P3 monitor](https://www.si.edu/object/nmah_1321868), [IBM 3270 field attributes](https://www.ibm.com/docs/en/cics-ts/5.6.0?topic=terminals-3270-field-attributes), [Monokai](https://monokai.com/articles/monokai-pro-beautiful-functionality-for-professional-developers/), [Solarized](https://ethanschoonover.com/solarized/), [Dracula](https://github.com/dracula/dracula-theme), [Gruvbox](https://github.com/morhetz/gruvbox), [Nord](https://www.nordtheme.com/), [Tokyo Night](https://github.com/tokyo-night/tokyo-night-vscode-theme), and [Catppuccin](https://github.com/catppuccin/palette).

In a Git worktree, the first line includes both identities:

```text
/t/p/feature-worktree  ⎇ feature  ⌂ worktree:feature-worktree
```

## Session cost

The cost rows use Pi's recorded usage for the whole session, including other branches and tracked work such as tools and summaries. They are not an invoice or subscription charge.

The `$/1M Output` segment (enabled by default) divides total session cost (including input, output, and cache costs) by session output tokens and multiplies by 1,000,000. It shows `—` when no output tokens have been recorded. This is an all-in cost per million output tokens, not the model's output list price.

## Subscription quota

When `openai-codex` uses ChatGPT OAuth, the optional quota row queries the local Codex app server (`account/rateLimits/read`). It follows Codex's wording and shows the rolling window, remaining percentage, plan, and reset countdown without making a model request:

```text
Quota Codex Plus · weekly 78% left · resets in 6d 19h 3m
```

API-key authentication does not expose ChatGPT subscription quota.

For Anthropic/Claude OAuth, Pi uses subscription rate-limit headers when the provider exposes them. API-key usage is not presented as a subscription quota.

## Patch notes

See [PATCH_NOTES.md](./PATCH_NOTES.md) for the current feature and compatibility notes.

## Notes

This package was previously published as `@nilskluewer/pi-statusline`.
Use this package going forward.


## License

MIT
