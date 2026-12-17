import cookieParser from "cookie-parser";
import cors from "cors";
import "dotenv/config";
import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";
import multer from "multer";
import { ZodError } from "zod";
import { HttpError } from "./core.ts";
import { requestTelemetry } from "./telemetry.ts";
export function createHttpApp() {
  const app = express();
  app.locals.telemetry = requestTelemetry();
  app.use(app.locals.telemetry.middleware);
  app.disable("x-powered-by");
  const origins = [process.env.APP_ORIGIN || "http://localhost:5173"];
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "blob:", "data:"],
          connectSrc: ["'self'", ...origins],
          frameSrc: ["'self'", "blob:"],
          workerSrc: ["'self'", "blob:"],
          objectSrc: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "cross-origin" },
    }),
  );
  app.use(cors({ origin: origins, credentials: true }));
  app.use((req, res, next) => {
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin &&
      !origins.includes(req.headers.origin)
    ) {
      res.status(403).json({ error: "请求来源不被允许" });
      return;
    }
    next();
  });
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  return app;
}
export function finishHttp(app: Express) {
  app.use((_req, res) => res.status(404).json({ error: "接口不存在" }));
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      res
        .status(400)
        .json({ error: err.issues.map((i) => i.message).join("；") });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error:
          err.code === "LIMIT_FILE_SIZE"
            ? "单个附件最大 50 MB"
            : "文件上传参数不正确",
      });
      return;
    }
    if (err.code === "ER_DUP_ENTRY") {
      res.status(409).json({ error: "记录已存在，请检查后重试" });
      return;
    }
    if (err.type === "entity.parse.failed") {
      res.status(400).json({ error: "JSON 格式不正确" });
      return;
    }
    if (err.type === "entity.too.large") {
      res.status(413).json({ error: "提交内容过大" });
      return;
    }
    console.error(err);
    res.status(500).json({ error: "服务暂时无法完成操作，请稍后重试" });
  };
  app.use(errors);
}
