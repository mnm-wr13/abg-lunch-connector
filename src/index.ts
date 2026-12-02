import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Env } from "./restaurants";
import { createServer } from "./tools";
import { handleUploadPage, handleUploadPost } from "./upload";

const notFound = () => new Response("Not found", { status: 404 });

export default {
  async fetch(req: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    // shortcut: the secret path is the only access control for the trial; add OAuth before wider rollout.
    if (env.MCP_PATH_SECRET && url.pathname === `/mcp/${env.MCP_PATH_SECRET}`) {
      return createMcpHandler(() => createServer(env, url.origin)).fetch(req);
    }
    if (url.pathname === "/upload") {
      if (req.method === "GET") return handleUploadPage(req, env);
      if (req.method === "POST") return handleUploadPost(req, env);
      return new Response("Method not allowed", { status: 405 });
    }
    return notFound();
  },
} satisfies ExportedHandler<Env>;
