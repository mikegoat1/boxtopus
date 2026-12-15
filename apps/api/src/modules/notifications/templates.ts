const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
/** Headers are line-based: a CR or LF in a subject could inject another header, so every control character goes. */
const plain = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();

export interface ShippedEmailInput {
  storeName: string;
  orderNumber: string;
  customerName: string | null;
}

/** Store, order and customer text all come from a third-party shop, so everything is escaped (HTML) or flattened (subject). */
export function shippedEmail(input: ShippedEmailInput): { subject: string; html: string; text: string } {
  const store = plain(input.storeName);
  const order = plain(input.orderNumber);
  const name = input.customerName ? plain(input.customerName) : "";
  const greetingText = name ? `Hi ${name},` : "Hi,";
  const greetingHtml = name ? `Hi ${escapeHtml(name)},` : "Hi,";
  return {
    subject: `Your order #${order} from ${store} has shipped`,
    text: `${greetingText}\n\nGood news: your order #${order} from ${store} has shipped.\n\nThank you for shopping with ${store}.\n`,
    html:
      `<p>${greetingHtml}</p>` +
      `<p>Good news: your order <strong>#${escapeHtml(order)}</strong> from ${escapeHtml(store)} has shipped.</p>` +
      `<p>Thank you for shopping with ${escapeHtml(store)}.</p>`,
  };
}
