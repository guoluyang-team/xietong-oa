import { z } from "zod";

/** Shape of every service's /internal/telemetry response (see exposeTelemetry). */
const number = z.number().finite().nonnegative();
export const telemetrySchema = z
  .object({
    contract_version: z.literal(1),
    module: z.string().max(40),
    version: z.string().max(40),
    database: z.enum(["healthy", "unhealthy", "not_applicable"]),
    storage: z.enum(["healthy", "unhealthy", "not_applicable"]),
    metrics: z
      .object({
        window_seconds: number.max(300),
        requests: number.int(),
        server_errors: number.int(),
        client_errors: number.int(),
        error_rate: number.max(1).nullable(),
        mean_ms: number.nullable(),
        p95_upper_ms: number.nullable(),
        uptime_seconds: number,
        memory_mb: number,
      })
      .strict(),
  })
  .strict();
export type Telemetry = z.infer<typeof telemetrySchema>;
