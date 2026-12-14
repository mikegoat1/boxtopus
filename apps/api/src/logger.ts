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

export function createLogger(level: string, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    },
    destination,
  );
}
