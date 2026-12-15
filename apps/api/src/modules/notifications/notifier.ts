/** One outbound email. `idempotencyKey` makes a retry of the SAME send harmless at the provider. */
export interface OutboundEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

/** The only seam to an email provider. Adapters throw NotifierError on failure; the message is safe to store and log. */
export interface Notifier {
  send(email: OutboundEmail): Promise<void>;
}

/** A send failure whose message is safe to persist: it never contains the recipient, the response body, or a key. */
export class NotifierError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotifierError";
  }
}

/** Development only: prints instead of sending. Never used in production (see index.ts), where a missing provider must not mark mail as sent. */
export class ConsoleNotifier implements Notifier {
  constructor(private readonly log: (line: string) => void = (line) => console.log(line)) {}
  async send(email: OutboundEmail): Promise<void> {
    this.log(`[notifier:console] to=${email.to} subject=${JSON.stringify(email.subject)} key=${email.idempotencyKey}`);
  }
}

export interface ResendOptions {
  apiKey: string;
  /** "Name <address@your-verified-domain>" */
  from: string;
  /** Injected for tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Resend's HTTP API (POST /emails) over plain fetch: no SDK dependency. The Idempotency-Key header (kept 24 hours,
 * up to 256 characters) makes a repeat of the same send return the first result instead of mailing twice, which is
 * what makes retrying after a timeout or a crash safe.
 */
export class ResendNotifier implements Notifier {
  private readonly doFetch: typeof fetch;
  constructor(private readonly options: ResendOptions) {
    this.doFetch = options.fetch ?? fetch;
  }

  async send(email: OutboundEmail): Promise<void> {
    let response: Response;
    try {
      response = await this.doFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.options.apiKey}`,
          "content-type": "application/json",
          "idempotency-key": email.idempotencyKey,
        },
        body: JSON.stringify({ from: this.options.from, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
      });
    } catch {
      throw new NotifierError("resend request failed (network or timeout)");
    }
    if (!response.ok) {
      void response.body?.cancel(); // the body can echo the recipient; it is never read or stored
      throw new NotifierError(`resend responded ${response.status}`);
    }
  }
}
