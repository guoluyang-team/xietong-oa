import archiver from "archiver";
import type { Request, Response } from "express";
import { z } from "zod";
import { directory, identity, identityTeam } from "./identity.ts";
import { getObject } from "./storage.ts";
export type RecordSection = { title: string; rows: Record<string, unknown>[] };
export type RecordDocument = {
  title: string;
  fields: Record<string, unknown>;
  sections?: RecordSection[];
  teamName?: string;
};
export type RecordFile = { name: string; object_key: string };
const escape = (v: unknown) =>
  String(v === "" || v == null ? "—" : v).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export const personName = (id: string) =>
  directory().find((p) => p.id === id)?.name || "已离开成员";
export const historyRows = (history: any[]) =>
  history.map((h) => ({
    时间: h.created_at,
    操作人: h.actor_name || personName(h.actor_id),
    操作: h.action,
    说明: h.note || "—",
  }));
export function printRecord(
  doc: RecordDocument,
  meta: { team: string; actor: string; at: string },
  files: string[],
) {
  const table = (rows: Record<string, unknown>[]) => {
    const columns = Object.keys(rows[0] || {});
    return rows.length
      ? `<table><thead><tr>${columns.map((c) => `<th>${escape(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${columns.map((c) => `<td>${escape(r[c])}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      : "<p>暂无记录</p>";
  };
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(doc.title)}</title><style>body{font:14px/1.65 Arial,"PingFang SC",sans-serif;color:#172b4d;max-width:1050px;margin:40px auto;padding:0 24px}h1{font-size:26px}h2{font-size:18px;margin-top:28px}.meta,.help{color:#526277}dl{display:grid;grid-template-columns:180px 1fr;border-top:1px solid #dfe5ed}dt,dd{margin:0;padding:10px;border-bottom:1px solid #dfe5ed;white-space:pre-wrap;overflow-wrap:anywhere}dt{font-weight:bold}table{border-collapse:collapse;width:100%}th,td{text-align:left;border:1px solid #dfe5ed;padding:8px;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#f5f7fb}tr{break-inside:avoid}@media print{body{max-width:none;margin:0;padding:0}.help{display:none}thead{display:table-header-group}h2{break-after:avoid}}@page{size:A4;margin:16mm}</style><p class="help">使用浏览器“打印”可打印或保存为 PDF。附件原件包含在导出资料包中。</p><h1>${escape(doc.title)}</h1><p class="meta">团队：${escape(meta.team)} · 导出人：${escape(meta.actor)} · ${escape(meta.at)}</p><dl>${Object.entries(
    doc.fields,
  )
    .map(
      ([label, value]) => `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`,
    )
    .join(
      "",
    )}</dl>${(doc.sections || []).map((s) => `<h2>${escape(s.title)}</h2>${table(s.rows)}`).join("")}<h2>附件清单</h2>${files.length ? `<ol>${files.map((f) => `<li>${escape(f)}</li>`).join("")}</ol>` : "<p>无附件</p>"}</html>`;
}
/** Called only after the module has authorized and assembled the record. */
export async function sendRecord(
  req: Request,
  res: Response,
  doc: RecordDocument,
  files: RecordFile[],
) {
  const format = z.enum(["print", "zip"]).parse(req.query.format);
  const meta = {
    team: doc.teamName || identityTeam()?.name || "当前团队",
    actor: identity().name,
    at: new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }),
  };
  const html = printRecord(
    doc,
    meta,
    files.map((f) => f.name),
  );
  res.setHeader("Cache-Control", "no-store");
  if (format === "print") {
    res.type("html").send(html);
    return;
  }
  const zip = archiver("zip", { zlib: { level: 6 } });
  zip.on("error", (error) => res.destroy(error));
  res.on("close", () => zip.abort());
  res.attachment(doc.title + ".zip");
  zip.pipe(res);
  zip.append(html, { name: "单据.html" });
  zip.append(
    JSON.stringify(
      { meta, ...doc, attachments: files.map((f) => f.name) },
      null,
      2,
    ),
    { name: "记录.json" },
  );
  try {
    for (const [index, file] of files.entries())
      zip.append(await getObject(file.object_key), {
        name: `附件/${String(index + 1).padStart(3, "0")}-${file.name.replace(/[\\/\x00-\x1f]/g, "_")}`,
      });
    await zip.finalize();
  } catch (error) {
    zip.abort();
    res.destroy(error as Error);
  }
}
