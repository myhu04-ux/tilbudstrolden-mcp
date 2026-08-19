#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createTilbudsTroldenServer } from "./create-server.js";
import { SERVER_VERSION } from "./version.js";

const PORT = Number.parseInt(process.env.PORT ?? "10000", 10);
const HOST = "0.0.0.0";
const MCP_PATH = "/mcp";
const HEALTH_PATH = "/health";
const MAX_BODY_BYTES = 1_000_000;

type McpSession = {
  transport: StreamableHTTPServerTransport;
  server: ReturnType<typeof createTilbudsTroldenServer>;
};

const sessions = new Map<string, McpSession>();

function writeJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function getSessionId(req: IncomingMessage): string | undefined {
  const value = req.headers["mcp-session-id"];
  return Array.isArray(value) ? value[0] : value;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("Request body too large");
    }
    chunks.push(buffer);
  }

  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function removeTransportSessions(transport: StreamableHTTPServerTransport): void {
  for (const [sessionId, session] of sessions.entries()) {
    if (session.transport === transport) {
      sessions.delete(sessionId);
    }
  }
}

async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "POST") {
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid request body";
      writeJson(res, message === "Request body too large" ? 413 : 400, { error: message });
      return;
    }

    const sessionId = getSessionId(req);
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (!session) {
        writeJson(res, 404, { error: "Unknown MCP session" });
        return;
      }
      await session.transport.handleRequest(req, res, body);
      return;
    }

    if (!isInitializeRequest(body)) {
      writeJson(res, 400, { error: "Missing MCP session ID or initialize request" });
      return;
    }

    const server = createTilbudsTroldenServer();
    let transport!: StreamableHTTPServerTransport;
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (newSessionId) => {
        sessions.set(newSessionId, { transport, server });
      },
    });

    transport.onerror = (error) => {
      console.error("MCP transport error:", error);
    };
    transport.onclose = () => {
      removeTransportSessions(transport);
    };

    await server.connect(transport);
    await transport.handleRequest(req, res, body);
    return;
  }

  if (req.method === "GET" || req.method === "DELETE") {
    const sessionId = getSessionId(req);
    if (!sessionId) {
      writeJson(res, 400, { error: "Missing MCP session ID" });
      return;
    }

    const session = sessions.get(sessionId);
    if (!session) {
      writeJson(res, 404, { error: "Unknown MCP session" });
      return;
    }

    await session.transport.handleRequest(req, res);
    if (req.method === "DELETE") {
      sessions.delete(sessionId);
    }
    return;
  }

  res.writeHead(405, { allow: "GET, POST, DELETE" });
  res.end();
}

const httpServer = http.createServer(async (req, res) => {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

  try {
    if (req.method === "GET" && pathname === HEALTH_PATH) {
      writeJson(res, 200, {
        ok: true,
        service: "tilbudstrolden-mcp",
        version: SERVER_VERSION,
        transport: "streamable-http",
        endpoint: MCP_PATH,
        activeSessions: sessions.size,
      });
      return;
    }

    if (pathname === MCP_PATH) {
      await handleMcp(req, res);
      return;
    }

    writeJson(res, 404, { error: "Not found" });
  } catch (error) {
    console.error("HTTP request failed:", error);
    if (!res.headersSent) {
      writeJson(res, 500, { error: "Internal server error" });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

httpServer.listen(PORT, HOST, () => {
  console.error(
    `TilbudsTrolden MCP server v${SERVER_VERSION} listening on http://${HOST}:${PORT}${MCP_PATH}`,
  );
});

async function shutdown(signal: string): Promise<void> {
  console.error(`${signal} received, shutting down`);
  httpServer.close();
  await Promise.allSettled([...sessions.values()].map(({ transport }) => transport.close()));
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
