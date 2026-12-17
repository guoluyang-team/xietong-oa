import http from "node:http";
import type { IncomingHttpHeaders } from "node:http";
export function brokerRequest(
  method: string,
  route: string,
  body?: Buffer,
  headers: Record<string, string> = {},
): Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        socketPath: process.env.OA_APP_BROKER_SOCKET!,
        path: route,
        method,
        headers: {
          "X-OA-Runtime-Key": process.env.OA_APP_RUNTIME_KEY!,
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () =>
          resolve({
            status: res.statusCode || 500,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    request.setTimeout(65000, () =>
      request.destroy(new Error("应用资源请求超时")),
    );
    request.on("error", reject);
    request.end(body);
  });
}
