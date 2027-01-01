# AGENTS.md — opencode-auto-background

OpenCode V2 server plugin. Single entrypoint: `server.js` (`export default { id: "auto-background", async setup(ctx) }`), loaded via `package.json` `exports["./server"]`. No dependencies, no build step, no tests, no lint/CI config.

## Commands

```sh
node --check server.js                         # syntax check
bun build server.js --target=bun --outfile=/data/data/com.termux/files/usr/tmp/opencode/autobg-check.js
cp server.js package.json ~/.config/opencode/plugins/opencode-auto-background/  # install active copy
tail -20 /data/data/com.termux/files/usr/tmp/opencode/auto-background.log       # plugin decisions
```

Config watcher reloads the installed plugin on save; force reload with `POST /api/location/reload` (HTTP 204) against the service URL from `~/.local/state/opencode/service.json`. Never echo that file's `password`.

## Runtime architecture

- `execute.before` arms a `delayMs` timer for watched tools (`tools`, default `["shell","bash"]`); `execute.after` cancels it. Pending map key is `sessionID:messageID:id` — do NOT include `tool`; another hook can rename `event.tool` between before/after.
- `POST /api/session/{sessionID}/background` does the actual backgrounding. Plugin `ctx` has no `session.background` in OpenCode 2.7.0, so HTTP is required. Auth is HTTP Basic `opencode:<password>` (Bearer fails).
- `/autobg` registered via `ctx.command.transform((editor) => editor.add({ name: "autobg", description, execute: async ({ sessionID, prompt }) => ... }))`; command names have no leading slash and args arrive in `prompt.text`. `/autobg` shows status, `/autobg on|off` toggles. Executor return value is ignored; only throws surface in TUI. Feedback uses `ctx.session.synthetic({ sessionID, text, resume: false })` with no `description` so the transcript shows `text` instead of a label (`resume:false` avoids waking the model; text still enters model context on next run).
- Toggle state: `ctx.storage.get/set("enabled", boolean)` — durable SQLite KV (`~/.local/share/opencode/opencode.db`, table `kv`), prefixed by plugin id, shared globally across locations/sessions, survives reload/restarts. Absent key means enabled (`!== false`). Off clears pending timers.
- `setup` returns a cleanup function clearing timers.

## Service discovery (do not regress)

- Resolve fresh on every attempt from `~/.local/state/opencode/service.json` (`$XDG_STATE_HOME/opencode/service.json`): keys `url`, `password`. Password fallback: `~/.config/opencode/service.json` (password only). Order: `options.endpoint` → `OPENCODE_AUTO_BG_ENDPOINT` → state `url`.
- Do NOT use `/proc/net/tcp*` (Permission denied on Android/Termux) or spawn `opencode service status` from the server process (hangs/times out). No stale port cache.
- `background()` retries once on fetch error or HTTP 401/404/502; 5s `AbortSignal.timeout`. Log `backgrounded` only on real 2xx success.

## Testing without a suite

Use a temp session via HTTP API (`POST /api/session`, `POST /api/session/{id}/command` with `{"name":"autobg","text":"on|off|"}`, delete after). Check persistence in `kv` with key `plugin:` + hex UTF-16 code units of `auto-background` + `:enabled`, and check `/api/session/{id}/inbox` for the synthetic status text. End-to-end: run `sleep 3` through shell tool → log should show `still running after 1500ms -> backgrounded`.

## Gotchas

- Log path is Termux-hardcoded (`/data/data/com.termux/files/usr/tmp/opencode/auto-background.log`, override `OPENCODE_AUTO_BG_LOG`, silence `OPENCODE_AUTO_BG_QUIET=1`); rotates at 256 KB.
- Editing plugin `options` in `opencode.json` does not re-run `setup`; reload the plugin.
- Keep installed copy and project `server.js` in sync (`diff -q`).
