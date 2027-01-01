export const SERVER_ID = "auto-background"
export const TUI_ID = `${SERVER_ID}.tui`

const EMPTY_INPUT = { type: "object", properties: {}, additionalProperties: false }
const ARG_INPUT = {
  type: "object",
  properties: { arg: { type: "string" } },
  required: ["arg"],
  additionalProperties: false,
}
const RESULT_OUTPUT = {
  type: "object",
  properties: {
    status: { type: "string", enum: ["ok", "status", "invalid"] },
    enabled: { type: "boolean" },
    message: { type: "string" },
  },
  required: ["status", "enabled", "message"],
  additionalProperties: false,
}

export const rpcDefinition = {
  id: SERVER_ID,
  methods: {
    getStatus: { input: EMPTY_INPUT, output: RESULT_OUTPUT },
    setEnabled: { input: ARG_INPUT, output: RESULT_OUTPUT },
  },
  events: {},
}
