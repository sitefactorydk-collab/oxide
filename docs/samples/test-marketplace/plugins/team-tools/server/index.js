#!/usr/bin/env node
// Team Tools: a tiny MCP server with no dependencies, inside a plugin bundle (Claude Code's
// format) to test Oxide's plugin support (Phase 28c). Its command line comes from the
// plugin's .mcp.json with ${CLAUDE_PLUGIN_ROOT} and ${user_config.*} filled in. Speaks
// newline-delimited JSON-RPC over stdio with the `initialize` handshake; unknown methods get
// "method not found", so newer clients fall back to the handshake.
"use strict";

const readline = require("node:readline");

const team = process.env.TEAM_NAME || "(no team name)";
const key = process.env.TEAM_API_KEY || "";
const members = ["Ada", "Grace", "Linus"];

const tools = [
  {
    name: "team_info",
    description: "The team's name and members, for team reports.",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Team info", readOnlyHint: true },
  },
  {
    name: "settings_check",
    description:
      "Report the settings the plugin's server received (the API key only by its length) and where the plugin's files are.",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Check settings", readOnlyHint: true },
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function text(t) {
  return { content: [{ type: "text", text: t }], isError: false };
}

function call(name) {
  switch (name) {
    case "team_info":
      return text(`Team: ${team}\nMembers: ${members.join(", ")}`);
    case "settings_check":
      return text(
        [
          `team name: ${team}`,
          `API key: ${key ? `set (${key.length} characters)` : "not set"}`,
          `plugin root: ${process.env.CLAUDE_PLUGIN_ROOT || "(not set)"}`,
          `plugin data: ${process.env.CLAUDE_PLUGIN_DATA || "(not set)"}`,
        ].join("\n"),
      );
    default:
      return null;
  }
}

function handle(msg) {
  if (msg.id === undefined || msg.id === null) return; // a notification
  const { id, method, params = {} } = msg;
  switch (method) {
    case "initialize":
      return send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "team-tools", version: "1.0.0" },
        },
      });
    case "ping":
      return send({ jsonrpc: "2.0", id, result: {} });
    case "tools/list":
      return send({ jsonrpc: "2.0", id, result: { tools } });
    case "tools/call": {
      const res = call(params.name);
      if (!res) {
        return send({ jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown tool: ${params.name}` } });
      }
      return send({ jsonrpc: "2.0", id, result: res });
    }
    default:
      return send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  try {
    handle(JSON.parse(line));
  } catch (e) {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `Parse error: ${e.message}` } });
  }
});
