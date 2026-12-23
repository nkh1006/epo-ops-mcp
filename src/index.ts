#!/usr/bin/env node
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { OpsClient } from "./client.js";
import { createServer } from "./server.js";

// MCP 클라이언트마다 실행 폴더가 다르므로 .env 는 항상 프로젝트 폴더에서 찾는다.
const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const key = process.env.EPO_CONSUMER_KEY?.trim();
const secret = process.env.EPO_CONSUMER_SECRET?.trim();
if (!key || !secret) {
  // stdout 은 MCP 통신에 쓰이므로 안내는 stderr 로 보낸다.
  console.error("인증키가 없습니다. .env.example을 .env로 복사해 EPO_CONSUMER_KEY와 EPO_CONSUMER_SECRET을 넣으세요.");
  process.exit(1);
}
await createServer(new OpsClient({ key, secret })).connect(new StdioServerTransport());
