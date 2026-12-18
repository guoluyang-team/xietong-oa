import type { Response } from "express";
import multer from "multer";
import path from "node:path";
import { getObject, putObject } from "./storage.ts";
import { brokerRequest } from "./app-broker-client.ts";
export const safeName = (name: string) => {
  const value = path
    .basename(name.replaceAll("\\", "/"))
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 240);
  return ["", ".", ".."].includes(value) ? "未命名文件" : value;
};
export const contentType = (name: string) =>
  ({
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".txt": "text/plain",
    ".md": "text/plain",
    ".csv": "text/plain",
    ".docx":
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx":
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx":
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  })[path.extname(name).toLowerCase()] || "application/octet-stream";
export async function makePreview(key: string, name: string, buffer: Buffer) {
  const extension = path.extname(name).toLowerCase();
  if (![".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"].includes(extension))
    return null;
  const response = await brokerRequest(
    "POST",
    "/preview?extension=" + encodeURIComponent(extension),
    buffer,
    { "Content-Type": "application/octet-stream" },
  );
  if (response.status !== 200) {
    console.error("Office 预览暂不可用");
    return null;
  }
  const previewKey = key + ".preview.pdf";
  await putObject(previewKey, response.body, "application/pdf");
  return previewKey;
}

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 12 },
});
export function uploadName(file: Express.Multer.File) {
  let name = file.originalname;
  const decoded = Buffer.from(name, "latin1").toString("utf8");
  if (!decoded.includes("\uFFFD")) name = decoded;
  return safeName(name);
}
export async function sendObject(
  res: Response,
  key: string,
  name: string,
  mime: string,
  download = false,
) {
  const inline =
    !download &&
    /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/.test(mime);
  res.setHeader(
    "Content-Type",
    mime === "text/plain" ? "text/plain; charset=utf-8" : mime,
  );
  res.setHeader(
    "Content-Disposition",
    `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name)}`,
  );
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  );
  res.setHeader("Cache-Control", "private, no-store");
  const stream = await getObject(key);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}
