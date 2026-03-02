import express from "express";
import { requireAdmin } from "../auth/requireAdmin";
import type { CodexMcpCli } from "../codex/codexMcpCli";

type CreateMcpAdminRoutesOptions = {
  // MCP 调用器：由 app.ts 注入，路由层只做鉴权与输入校验。
  codexMcp: CodexMcpCli | null;
};

function normalizeName(name: unknown): string {
  return String(name ?? "").trim();
}

function normalizeUrl(url: unknown): string {
  return String(url ?? "").trim();
}

export function createMcpAdminRoutes(opts: CreateMcpAdminRoutesOptions): express.Router {
  const router = express.Router();
  router.use(requireAdmin);

  router.get("/servers", async (_req, res) => {
    if (!opts.codexMcp) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }
    try {
      const servers = await opts.codexMcp.listServers();
      res.json({ ok: true, servers });
    } catch (err) {
      res.status(500).json({ ok: false, error: "list_failed", details: String(err) });
    }
  });

  router.post("/add", async (req, res) => {
    if (!opts.codexMcp) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }

    const body = (req.body ?? {}) as any;
    const name = normalizeName(body.name);
    const url = normalizeUrl(body.url);
    if (!name || !url) {
      res.status(400).json({ ok: false, error: "invalid_input" });
      return;
    }

    try {
      await opts.codexMcp.addUrlServer({ name, url });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ ok: false, error: "add_failed", details: String(err) });
    }
  });

  router.post("/remove", async (req, res) => {
    if (!opts.codexMcp) {
      res.status(501).json({ ok: false, error: "not_supported" });
      return;
    }

    const body = (req.body ?? {}) as any;
    const name = normalizeName(body.name);
    if (!name) {
      res.status(400).json({ ok: false, error: "invalid_input" });
      return;
    }

    try {
      await opts.codexMcp.removeServer({ name });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ ok: false, error: "remove_failed", details: String(err) });
    }
  });

  return router;
}

