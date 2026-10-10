import path from "node:path";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import multer from "multer";
import type { Response } from "express";
import { putObject, getObject } from "./storage.ts";
const execFileAsync = promisify(execFile);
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
  if (
    !process.env.LIBREOFFICE_BIN ||
    ![".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx"].includes(
      path.extname(name).toLowerCase(),
    )
  )
    return null;
  const dir = await mkdtemp(path.join(tmpdir(), "projectflow-preview-"));
  try {
    const input = path.join(dir, "input" + path.extname(name).toLowerCase());
    await writeFile(input, buffer);
    await execFileAsync(
      process.env.LIBREOFFICE_BIN,
      [
        "-env:UserInstallation=file://" + dir + "/profile",
        "--headless",
        "--convert-to",
        "pdf",
        "--outdir",
        dir,
        input,
      ],
      { timeout: 60000, maxBuffer: 1024 * 1024 },
    );
    const result = await readFile(path.join(dir, "input.pdf"));
    const previewKey = key + ".preview.pdf";
    await putObject(previewKey, result, "application/pdf");
    return previewKey;
  } catch (error) {
    console.error(
      "Office preview conversion failed:",
      (error as Error).message,
    );
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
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
