# opencode-auto-background

OpenCode V2 plugin that backgrounds long-running `shell`/`bash` tools automatically instead of waiting for you to press the background key.

## Install

Copy this directory into `~/.config/opencode/plugins/opencode-auto-background/` and register it in `opencode.json(c)`:

```jsonc
{
  "plugins": [
    {
      "package": "./plugins/opencode-auto-background",
      "options": {
        "tools": ["shell", "bash"],
        "delayMs": 1500
      }
    }
  ]
}
```

## Options

| Option | Default | Description |
| --- | --- | --- |
| `tools` | `["shell", "bash"]` | Tool names watched for automatic backgrounding. |
| `delayMs` | `1500` | How long a tool may run before it is backgrounded. |
| `dryRun` | `false` | Log intended calls without calling the background endpoint. |
| `endpoint` | auto | Override the local OpenCode service base URL. |

The plugin reads the live service URL and password from `~/.local/state/opencode/service.json` (or `$XDG_STATE_HOME/opencode/service.json`), falling back to `$OPENCODE_AUTO_BG_ENDPOINT` and `~/.config/opencode/service.json`.

## Toggle

Use `/autobg` to show the current status, `/autobg on` to enable, or `/autobg off` to disable automatic backgrounding. Feedback appears as a terminal toast. State persists across sessions and service restarts via plugin storage (`enabled`, default on).

## Logging

Decisions append to `/data/data/com.termux/files/usr/tmp/opencode/auto-background.log` (override with `OPENCODE_AUTO_BG_LOG`; silence with `OPENCODE_AUTO_BG_QUIET=1`).
