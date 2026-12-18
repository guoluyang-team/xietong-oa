import http from "node:http";
import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { createDatabase } from "../server/db.ts";
import { assert } from "../server/core.ts";
import { resourceRead } from "./resources.ts";
import { platformControl, runtimeSocketPath } from "./runtime.ts";

export const bridgeSource = `(() => {
 const context=window.__OA_APP__;
 const originalFetch=window.fetch.bind(window);
 window.fetch=(input,init={})=>{
   const u=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);
   if(u.origin!==location.origin)return Promise.reject(new Error('应用不能连接外部地址'));
   const headers=new Headers(init.headers || (input instanceof Request?input.headers:undefined));
   headers.set('Authorization','Bearer '+context.token);
   return originalFetch(input,{...init,headers,credentials:'omit'});
 };
 const originalOpen=XMLHttpRequest.prototype.open;
 XMLHttpRequest.prototype.open=function(method,url,...args){const target=new URL(String(url),location.href);if(target.origin!==location.origin)throw Error('应用不能连接外部地址');target.searchParams.set('access_token',context.token);return originalOpen.call(this,method,target.href,...args);};
 addEventListener('message',event=>{
   if(event.source!==parent || event.origin!==context.platform_origin)return;
   const m=event.data;
   if(!m || m.type!=='oa.app.token' || m.installation_id!==context.installation_id || m.generation!==context.generation || typeof m.token!=='string')return;
   context.token=m.token;
   originalFetch('/sdk/session',{headers:{Authorization:'Bearer '+m.token},credentials:'include'}).catch(()=>{});
 });
 document.addEventListener('click',event=>{const anchor=event.target.closest?.('a[href]');if(!anchor)return;const u=new URL(anchor.href,location.href);if(u.origin===location.origin && u.pathname.startsWith('/api/')){u.searchParams.set('access_token',context.token);anchor.href=u.href;}});
 const locationChanged=()=>parent.postMessage({type:'oa.app.location',installation_id:context.installation_id,generation:context.generation,location:location.pathname+location.search+location.hash},context.platform_origin);
 for(const method of ['pushState','replaceState']){const original=history[method].bind(history);history[method]=function(...args){const result=original(...args);locationChanged();return result;};}
 addEventListener('popstate',locationChanged);
 addEventListener('hashchange',locationChanged);
 locationChanged();
 parent.postMessage({type:'oa.app.ready',installation_id:context.installation_id,generation:context.generation},context.platform_origin);
})();`;
export function createAppEdge() {
  const db = createDatabase("platform");
  const server = http.createServer(async (req, res) => {
    try {
      const host = String(req.headers.host || "").split(":")[0],
        match = host.match(/^i-([a-f0-9-]{36})-g(\d+)\./);
      assert(match, "安装地址无效", 404);
      const i = await db.one(
        "SELECT i.*,r.quarantined FROM app_installations i JOIN app_releases r ON r.id=i.release_id WHERE i.id=? AND i.generation=? AND i.state='ready' AND r.quarantined=0",
        [match[1], Number(match[2])],
      );
      assert(i?.runtime, "应用安装已变化，请回到平台重新打开", 409);
      const r = await resourceRead(i.runtime.id);
      assert(
        new URL(r.origin).host === req.headers.host,
        "安装地址不匹配",
        403,
      );
      assert(
        ["GET", "HEAD", "OPTIONS"].includes(req.method || "GET") ||
          !req.headers.origin ||
          req.headers.origin === r.origin,
        "请求来源不被允许",
        403,
      );
      const target = new URL(req.url || "/", r.origin),
        cookie = (req.headers.cookie || "")
          .split(";")
          .map((s) => s.trim())
          .find((s) => s.startsWith("oa_app="))
          ?.slice(7);
      const token =
        String(req.headers.authorization || "").replace(/^Bearer /, "") ||
        target.searchParams.get("access_token") ||
        cookie ||
        "";
      const identity = await platformControl("identity", {
        installation_id: i.id,
        generation: i.generation,
        token,
      });
      const platformOrigin = process.env.APP_ORIGIN || "http://localhost:5173";
      res.setHeader(
        "Content-Security-Policy",
        `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-src 'self' blob:; frame-ancestors ${platformOrigin}; form-action 'none'; base-uri 'none'; object-src 'none'`,
      );
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Permissions-Policy",
        "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      );
      res.setHeader("Cache-Control", "private, no-store");
      if (
        target.pathname === "/sdk/session" ||
        (!path.extname(target.pathname) && !target.pathname.startsWith("/api/"))
      )
        res.setHeader(
          "Set-Cookie",
          `oa_app=${token}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=300`,
        );
      target.searchParams.delete("access_token");
      assert(
        !target.pathname.startsWith("/internal/"),
        "内部接口不对应用会话开放",
        403,
      );
      if (target.pathname === "/sdk/session") {
        res.setHeader("Content-Type", "application/json");
        res.end('{"ok":true}');
        return;
      }
      if (target.pathname === "/sdk/bridge.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(bridgeSource);
        return;
      }
      if (target.pathname === "/sdk/context.js") {
        const context = {
          installation_id: i.id,
          generation: i.generation,
          team_id: i.team_id,
          app_id: i.app_id,
          api_key: r.manifest.runtime.api_key,
          platform_origin: platformOrigin,
          extension_id: identity.product_access,
          token,
        };
        res.setHeader("Content-Type", "text/javascript");
        res.end(
          "window.__OA_APP__=" +
            JSON.stringify(context).replaceAll("<", "\\u003c") +
            ";",
        );
        return;
      }
      if (target.pathname === "/sdk/tokens.css") {
        res.setHeader("Content-Type", "text/css");
        res.end(await readFile(new URL("../web/tokens.css", import.meta.url)));
        return;
      }
      if (target.pathname.startsWith("/api/")) {
        if (
          [
            "/api/platform/v1/bootstrap",
            `/api/platform/v1/teams/${i.team_id}/bootstrap`,
          ].includes(target.pathname)
        ) {
          assert(req.method === "GET", "平台接口不向应用开放", 403);
          res.setHeader("Content-Type", "application/json");
          res.end(
            JSON.stringify({
              user: identity.user,
              team: identity.team,
              teams: [],
              product_entries: [],
              modules: [
                {
                  id: r.manifest.runtime.api_key,
                  name: r.manifest.name,
                  roles: Object.fromEntries(
                    Object.entries(r.manifest.roles).map(([k, v]) => [
                      k,
                      v.name,
                    ]),
                  ),
                  role: identity.user.role,
                },
              ],
            }),
          );
          return;
        }
        const api = `/api/${r.manifest.runtime.api_key}/v1/`;
        const allowed = identity.product_access
          ? api + identity.product_access + "/"
          : api + `teams/${i.team_id}/`;
        assert(
          target.pathname.startsWith(allowed),
          "此身份不能访问该接口",
          403,
        );
        const headers: Record<string, string> = {
          "x-oa-app-token": token,
          "x-oa-app-identity": Buffer.from(
            JSON.stringify({
              user: identity.user,
              team_id: identity.team_id,
              team: identity.team,
              installation_id: i.id,
              generation: i.generation,
              product_access: identity.product_access,
            }),
          ).toString("base64url"),
          host: "runtime",
        };
        for (const name of [
          "content-type",
          "content-length",
          "if-match",
          "if-none-match",
          "range",
          "accept",
          "last-event-id",
        ])
          if (typeof req.headers[name] === "string")
            headers[name] = req.headers[name]!;
        // Cookies, platform session, forwarded identity and arbitrary hop-by-hop headers never enter application code.
        const upstream = http.request(
          {
            socketPath: runtimeSocketPath(r),
            method: req.method,
            path: target.pathname + target.search,
            headers,
          },
          (response) => {
            res.statusCode = response.statusCode || 502;
            for (const name of [
              "content-type",
              "content-length",
              "content-disposition",
              "etag",
              "accept-ranges",
              "content-range",
            ])
              if (response.headers[name])
                res.setHeader(name, response.headers[name]!);
            response.pipe(res);
          },
        );
        upstream.on("error", () => {
          if (!res.headersSent) {
            res.statusCode = 503;
            res.end('{"error":"应用暂不可用，请稍后重试"}');
          } else res.destroy();
        });
        upstream.setTimeout(65000, () => upstream.destroy());
        req.on("aborted", () => upstream.destroy());
        res.on("close", () => {
          if (!res.writableFinished) upstream.destroy();
        });
        req.pipe(upstream);
        return;
      }
      assert(
        req.method === "GET" || req.method === "HEAD",
        "不支持的请求",
        405,
      );
      const web = path.join(r.directory, "package/web"),
        prefix = "/" + r.manifest.runtime.api_key + "/";
      let relative = target.pathname.startsWith(prefix)
        ? target.pathname.slice(prefix.length)
        : target.pathname.slice(1);
      const rootPage =
        !path.extname(relative) || relative.endsWith("index.html");
      if (rootPage) relative = "index.html";
      assert(
        relative &&
          !relative.split("/").some((p) => p === ".." || p === ".") &&
          !relative.includes("\\"),
        "资源路径无效",
        400,
      );
      const file = path.resolve(web, relative);
      assert(file.startsWith(web + path.sep), "资源路径无效", 403);
      assert((await stat(file)).isFile(), "资源不存在", 404);
      let bytes = await readFile(file);
      if (rootPage) {
        const safeToken = encodeURIComponent(token);
        const injected = `<script src="/sdk/context.js?access_token=${safeToken}"></script><script src="/sdk/bridge.js?access_token=${safeToken}"></script>`;
        let html = bytes
          .toString()
          .replace(/<head([^>]*)>/i, `<head$1>${injected}`);
        if (!/<head/i.test(html)) html = injected + html;
        // First-load assets are authenticated even when the browser has not accepted its partitioned cookie yet.
        html = html.replace(
          /\b(src|href)="(\/(?!\/)[^"]+)"/g,
          (_match, attribute, url) =>
            url.includes("access_token=")
              ? `${attribute}="${url}"`
              : `${attribute}="${url}${url.includes("?") ? "&" : "?"}access_token=${safeToken}"`,
        );
        bytes = Buffer.from(html);
      }
      const types: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".woff2": "font/woff2",
        ".json": "application/json",
      };
      res.setHeader(
        "Content-Type",
        types[path.extname(file)] || "application/octet-stream",
      );
      res.end(bytes);
    } catch (e: any) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.statusCode = e.status || (e.code === "ENOENT" ? 404 : 503);
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "private, no-store");
      res.end(
        JSON.stringify({
          error: e.status
            ? e.message
            : e.code === "ENOENT"
              ? "应用资源不存在"
              : "应用运行服务暂不可用",
        }),
      );
    }
  });
  return {
    server,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
      await db.pool.end();
    },
  };
}
