import { getDomain } from "tldts";
import { assert } from "./core.ts";
export function appOrigin(
  installationId: string,
  generation: number,
  wildcard = false,
) {
  const scheme =
      process.env.OA_APPS_SCHEME ||
      (process.env.NODE_ENV === "production" ? "https" : "http"),
    domain = process.env.OA_APPS_DOMAIN || "localhost";
  assert(
    /^[a-z0-9.-]+$/.test(domain) && ["http", "https"].includes(scheme),
    "应用独立域名配置无效",
    503,
  );
  if (process.env.NODE_ENV === "production") {
    const platform = new URL(process.env.APP_ORIGIN!);
    const applicationDomain = getDomain(domain, { allowPrivateDomains: true }),
      platformDomain = getDomain(platform.hostname, {
        allowPrivateDomains: true,
      });
    assert(
      scheme === "https" &&
        platform.protocol === "https:" &&
        applicationDomain &&
        platformDomain &&
        applicationDomain !== platformDomain,
      "应用必须使用与平台不同的独立注册域名及 HTTPS",
      503,
    );
  }
  const port =
    process.env.OA_APP_PUBLIC_PORT ||
    (scheme === "http" ? process.env.OA_APP_EDGE_PORT || "3010" : "");
  assert(
    !port ||
      (/^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535),
    "应用入口端口无效",
    503,
  );
  return `${scheme}://${wildcard ? "*" : `i-${installationId}-g${generation}`}.${domain}${port ? ":" + port : ""}`;
}
