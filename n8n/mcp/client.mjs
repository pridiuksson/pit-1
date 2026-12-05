#!/usr/bin/env node
/**
 * Minimal MCP client for the n8n instance-level MCP server.
 *
 * Usage:
 *   node n8n/mcp/client.mjs tools
 *   node n8n/mcp/client.mjs call search_projects '{"query":""}'
 *   node n8n/mcp/client.mjs call get_workflow_details '{"workflowId":"abc"}'
 *   node n8n/mcp/client.mjs resource n8n://instance/context
 *
 * Reads N8N_TOKEN from .env.local. The token is never printed.
 */

import fs from "node:fs";

const MCP_URL = "https://matmissionen.app.n8n.cloud/mcp-server/http";

function readEnv() {
  const env = {};
  for (const line of fs.readFileSync(new URL("../../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
  return env;
}

function parseSse(text) {
  const events = [];
  let data = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("data:")) {
      data.push(line.slice(5).trimStart());
    } else if (line === "" && data.length) {
      events.push(data.join("\n"));
      data = [];
    }
  }
  if (data.length) events.push(data.join("\n"));
  return events;
}

async function rpc(method, params = {}, id = 1) {
  const token = readEnv().N8N_TOKEN;
  if (!token) throw new Error("N8N_TOKEN missing from .env.local");

  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 1000)}`);
  }

  const events = parseSse(text);
  const payload = events.length ? events[events.length - 1] : text;
  const msg = JSON.parse(payload);
  if (msg.error) throw new Error(JSON.stringify(msg.error, null, 2));
  return msg.result;
}

async function listTools() {
  const result = await rpc("tools/list");
  return result.tools ?? [];
}

async function callTool(name, args = {}) {
  return rpc("tools/call", { name, arguments: args });
}

async function readResource(uri) {
  return rpc("resources/read", { uri });
}

function print(value) {
  if (typeof value === "string") {
    console.log(value);
  } else {
    console.log(JSON.stringify(value, null, 2));
  }
}

const [, , command, ...rest] = process.argv;

try {
  if (command === "tools") {
    const tools = await listTools();
    console.log(`${tools.length} tools`);
    for (const t of tools) console.log(`- ${t.name}`);
  } else if (command === "call") {
    const [name, rawArgs] = rest;
    if (!name) throw new Error("usage: client.mjs call <tool> '<json-args>'");
    const args = rawArgs ? JSON.parse(rawArgs) : {};
    print(await callTool(name, args));
  } else if (command === "resource") {
    const [uri] = rest;
    if (!uri) throw new Error("usage: client.mjs resource <uri>");
    print(await readResource(uri));
  } else if (command === "call-file") {
    const [name, file] = rest;
    if (!name || !file) throw new Error("usage: client.mjs call-file <tool> <args.json>");
    print(await callTool(name, JSON.parse(fs.readFileSync(file, "utf8"))));
  } else if (command === "validate") {
    const [file] = rest;
    if (!file) throw new Error("usage: client.mjs validate <workflow.ts>");
    print(await callTool("validate_workflow", { code: fs.readFileSync(file, "utf8") }));
  } else if (command === "create") {
    const [file, name, description] = rest;
    if (!file) throw new Error("usage: client.mjs create <workflow.ts> [name] [description]");
    const args = { code: fs.readFileSync(file, "utf8") };
    if (name) args.name = name;
    if (description) args.description = description;
    print(await callTool("create_workflow_from_code", args));
  } else {
    console.error("usage: client.mjs <tools|call|resource> ...");
    process.exit(1);
  }
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
