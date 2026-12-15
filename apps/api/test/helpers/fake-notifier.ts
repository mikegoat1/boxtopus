import type { Notifier, OutboundEmail } from "../../src/modules/notifications/notifier.js";

/** Records every send. `failNext(n)` makes the next n sends throw (as a provider outage would). */
export class FakeNotifier implements Notifier {
  readonly sent: OutboundEmail[] = [];
  private failures = 0;
  /** Resolves when set, so a test can hold a send open and race a second dispatcher against it. */
  gate: Promise<void> | null = null;

  failNext(count = 1): void {
    this.failures = count;
  }

  async send(email: OutboundEmail): Promise<void> {
    if (this.gate) await this.gate;
    if (this.failures > 0) {
      this.failures -= 1;
      throw new Error(`provider outage while sending to ${email.to}`); // includes the address on purpose: it must never be stored
    }
    this.sent.push(email);
  }
}
