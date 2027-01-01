// opencode-auto-background — server part
//
// Automatically background the tools you choose, instead of pressing a key.
//
// OpenCode backgrounds a session's *running foreground* tools via
//   POST /api/session/{sessionID}/background      (the `session.background` bind)
// and calling it when the session is idle is a no-op. That endpoint is not
// exposed on the plugin API (ctx.session has no `background` method), so this
// plugin reaches it over the local HTTP service, authenticated with the
// password from the service.json the running server writes.
//
// Configuration (opencode.json / opencode.jsonc):
//
//   {
//     "plugins": [
//       { "package": "./plugins/opencode-auto-background",
//         "options": { "tools": ["shell", "bash"] } }
//     ]
//   }
//
// Options:
//   tools      tool names to background when they start (default ["shell","bash"])
//   dryRun     log intended calls without calling the endpoint
//   endpoint   override the discovered base URL, e.g. "http://127.0.0.1:4096"
//
// Toggle on/off at runtime with the /autobg slash command.

import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { rpcDefinition, SERVER_ID } from "./rpc.js"

const DEFAULT_TOOLS = ["shell", "bash"]
// A tool still running after this long is backgrounded. 1500ms lets quick
// commands finish while catching anything that would actually block.
const DEFAULT_DELAY_MS = 1500

// Logging: plugin console output does not reach opencode.log, so append to a
// file next to the plugin. Delete the file to silence it.
const LOG_FILE = process.env.OPENCODE_AUTO_BG_LOG ?? "/data/data/com.termux/files/usr/tmp/opencode/auto-background.log"
// Log every decision by default so failures are diagnosable without needing
// an env var on the server process. Set OPENCODE_AUTO_BG_QUIET=1 to silence.
const QUIET = process.env.OPENCODE_AUTO_BG_QUIET === "1"

function log(message) {
  if (QUIET) return
  try {
    // Keep the log bounded: reset once it passes ~256 KB.
    try {
      if (statSync(LOG_FILE).size > 256 * 1024) writeFileSync(LOG_FILE, "")
    } catch {
      // file missing is fine
    }
    appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`)
  } catch {
    // logging must never break tool execution
  }
}

function configDir() {
  return process.env.XDG_CONFIG_HOME
    ? join(process.env.XDG_CONFIG_HOME, "opencode")
    : join(homedir(), ".config", "opencode")
}

function stateDir() {
  return process.env.XDG_STATE_HOME
    ? join(process.env.XDG_STATE_HOME, "opencode")
    : join(homedir(), ".local", "state", "opencode")
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch {
    return undefined
  }
}

/**
 * Resolve the base URL + password for the local OpenCode service.
 *
 * The server writes its listening URL and password to state/opencode/service.json
 * on startup; reading it fresh on each call survives service restarts and port
 * changes. Endpoint override order:
 *   1. options.endpoint
 *   2. OPENCODE_AUTO_BG_ENDPOINT env var
 *   3. state/opencode/service.json url
 * Password: state password, falling back to config/opencode/service.json.
 */
function resolveService(override) {
  const state = readJson(join(stateDir(), "service.json")) ?? {}
  const baseUrl = override || process.env.OPENCODE_AUTO_BG_ENDPOINT || state.url
  const password = state.password ?? readJson(join(configDir(), "service.json"))?.password
  return { baseUrl, password }
}

export default {
  id: SERVER_ID,

  async setup(ctx) {
    const options = ctx.options ?? {}
    const tools = Array.isArray(options.tools) && options.tools.length > 0 ? options.tools : DEFAULT_TOOLS
    const dryRun = options.dryRun === true
    // How long a tool may run before it is backgrounded. Short enough that
    // blocking builds stop blocking, long enough that ordinary commands
    // (ls, git status, grep) finish first and are never touched.
    const delayMs =
      Number.isFinite(options.delayMs) && options.delayMs >= 0 ? options.delayMs : DEFAULT_DELAY_MS
    const wanted = new Set(tools.map((name) => String(name).toLowerCase()))

    log(`setup: tools=${[...wanted].join(",")} delayMs=${delayMs} dryRun=${dryRun}`)

    // pending: call key -> { timer, sessionID, tool }
    const pending = new Map()

    const clearTimers = () => {
      for (const entry of pending.values()) clearTimeout(entry.timer)
      pending.clear()
    }

    const status = async () => {
      const enabled = (await ctx.storage.get("enabled")) !== false
      return { status: "status", enabled, message: `Auto background: ${enabled ? "on" : "off"}` }
    }

    // Register RPC first so the TUI slash command can reach the server as soon
    // as it loads. Toasts live in the TUI plugin; the server only owns state.
    await ctx.rpc.register(rpcDefinition, {
      getStatus: status,
      setEnabled: async (input) => {
        const arg = typeof input?.arg === "string" ? input.arg.trim().toLowerCase() : ""
        if (arg === "") return status()
        if (arg !== "on" && arg !== "off") {
          const enabled = (await ctx.storage.get("enabled")) !== false
          return { status: "invalid", enabled, message: "Usage: /autobg [on|off]" }
        }
        const enabled = arg === "on"
        await ctx.storage.set("enabled", enabled)
        if (!enabled) clearTimers()
        return { status: "ok", enabled, message: `Auto background toggled ${enabled ? "on" : "off"}` }
      },
    })

    const background = async (sessionID) => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const { baseUrl, password } = resolveService(options.endpoint)
        if (!baseUrl) {
          log("no base URL; cannot background")
          return false
        }
        const url = `${baseUrl.replace(/\/$/, "")}/api/session/${encodeURIComponent(sessionID)}/background`
        const headers = {}
        if (password) headers.authorization = "Basic " + Buffer.from(`opencode:${password}`).toString("base64")

        let response
        try {
          response = await fetch(url, { method: "POST", headers, signal: AbortSignal.timeout(5000) })
        } catch (error) {
          log(`background ${sessionID} failed: ${error?.message ?? error}`)
          continue
        }

        if (response.ok) return true
        log(`background ${sessionID} -> HTTP ${response.status}`)
        // Stale URL/credentials are the usual cause; retry once with a fresh
        // resolve, otherwise give up.
        if (response.status === 401 || response.status === 404 || response.status === 502) continue
        return false
      }
      return false
    }

    // Delay-then-background.
    //
    // Backgrounding a tool the instant it starts is almost always useless: a
    // command that finishes in 50ms never blocks anything, and the extra work
    // only adds overhead. So arm a timer on start and background only tools
    // still running when it fires. `execute.after` cancels the timer for fast
    // tools, which is the common case.
    // Key on the call identity, not the tool name: another hook may rename the
    // tool between execute.before and execute.after.
    const keyOf = (event) =>
      String(event?.sessionID ?? "") + ":" + String(event?.messageID ?? "") + ":" + String(event?.id ?? "")

    await ctx.tool.hook("execute.before", async (event) => {
      const enabled = (await ctx.storage.get("enabled")) !== false
      if (!enabled) return

      const name = String(event?.tool ?? "").toLowerCase()
      if (!name || !wanted.has(name)) return

      const sessionID = event?.sessionID
      if (!sessionID) {
        log(`${name}: no sessionID on event, skipping`)
        return
      }

      if (dryRun) {
        log(`dryRun: would watch ${name} in ${sessionID} for ${delayMs}ms`)
        return
      }

      const key = keyOf(event)
      // Re-arming should not leave a dangling timer
      const existing = pending.get(key)
      if (existing) clearTimeout(existing.timer)

      const timer = setTimeout(() => {
        pending.delete(key)
        // Still armed => the tool had not finished within delayMs.
        background(sessionID)
          .then((ok) => {
            if (ok) log(`${name}: still running after ${delayMs}ms -> backgrounded`)
          })
          .catch((error) => log(`${name}: background failed: ${error?.message ?? error}`))
      }, delayMs)

      // Don't hold the server open because of this timer
      timer.unref?.()

      pending.set(key, { timer, sessionID, tool: name })
    })

    await ctx.tool.hook("execute.after", (event) => {
      const key = keyOf(event)
      const entry = pending.get(key)
      if (!entry) return
      clearTimeout(entry.timer)
      pending.delete(key)
      log(`${entry.tool}: finished within ${delayMs}ms, not backgrounded`)
    })

    return () => {
      clearTimers()
    }
  },
}
