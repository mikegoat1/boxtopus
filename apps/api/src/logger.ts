import { pino, type DestinationStream, type Logger } from "pino";

/**
 * Fields that must never reach a log line, wherever the logs end up.
 * Request BODIES are never logged at all (pino-http does not log them), so passwords cannot leak that way;
 * these paths cover headers and any object that is logged by accident.
 */
export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-wc-webhook-signature"]',
  'req.headers["stripe-signature"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.passwordHash",
];

export type LogFormat = "json" | "gcp";

/** pino level label -> Google Cloud Logging severity. */
const GCP_SEVERITY: Record<string, string> = {
  trace: "DEBUG",
  debug: "DEBUG",
  info: "INFO",
  warn: "WARNING",
  error: "ERROR",
  fatal: "CRITICAL",
};

/**
 * "json" is pino's default shape. "gcp" renames two fields so Google Cloud Logging (Cloud Run) shows the right severity
 * and message: `level` (a number) becomes `severity` (a word), and `msg` becomes `message`. Redaction is the same.
 */
export function createLogger(level: string, destination?: DestinationStream, format: LogFormat = "json"): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
      ...(format === "gcp"
        ? {
            messageKey: "message",
            formatters: { level: (label: string) => ({ severity: GCP_SEVERITY[label] ?? "DEFAULT" }) },
          }
        : {}),
    },
    destination,
  );
}
