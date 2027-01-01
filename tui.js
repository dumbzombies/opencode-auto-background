import { rpcDefinition, TUI_ID } from "./rpc.js"

export { TUI_ID as id }

function errorText(error) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message
  }
  return "unknown error"
}

function client(ctx) {
  return ctx.client.rpc(rpcDefinition)
}

// The server plugin can still be loading right after boot, so the host answers
// "RPC is unavailable" for an id that appears a moment later. Retry briefly
// instead of failing the first /autobg of a session.
const RETRY = /rpc\.(unavailable|method_not_found)|rpc is unavailable|unknown rpc|not (found|registered)/i
const ATTEMPTS = 20
const DELAY_MS = 250

async function call(run) {
  let lastError
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (!RETRY.test(errorText(error))) throw error
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS))
    }
  }
  throw lastError
}

export function setup(ctx) {
  ctx.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: `${TUI_ID}.autobg`,
        title: "Auto background",
        description: "Auto background [on|off]",
        group: "Auto background",
        palette: true,
        slash: { name: "autobg", arguments: true },
        run: async (input) => {
          try {
            const result = await call(() => client(ctx).setEnabled({ arg: input ?? "" }))
            ctx.ui.toast.show({
              title: "Auto background",
              message: result.message,
              variant: result.status === "ok" ? "success" : result.status === "status" ? "info" : "warning",
            })
          } catch (error) {
            ctx.ui.toast.show({
              title: "Auto background",
              message: `Auto background not changed: ${errorText(error)}`,
              variant: "error",
            })
          }
        },
      },
    ],
  }))
}

export default { id: TUI_ID, setup }
