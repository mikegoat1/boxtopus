import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * Minimal WooCommerce REST client: read orders, nothing else.
 *
 * The base URL is typed in by a store owner and then CALLED BY OUR SERVER, so it is a server-side request forgery
 * (SSRF) surface. Defences: public hosts only (checked here by name, by IP literal, and by what DNS resolves to), no
 * redirects, a timeout, and a response size cap. One gap remains and is documented: the host is resolved once for the
 * check and again by fetch, so a DNS-rebinding attacker could swap the answer in between. Closing it needs a pinned
 * connection (a custom undici dispatcher); worth doing before this runs for untrusted strangers at scale (Step 9).
 */
export class WooApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "WooApiError";
  }
}

const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;

const PRIVATE_RANGES = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, includes the cloud metadata address 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved (includes broadcast)
] as const) {
  PRIVATE_RANGES.addSubnet(net, bits, "ipv4");
}
PRIVATE_RANGES.addAddress("::", "ipv6");
PRIVATE_RANGES.addAddress("::1", "ipv6");
PRIVATE_RANGES.addSubnet("fe80::", 10, "ipv6"); // link-local
PRIVATE_RANGES.addSubnet("fc00::", 7, "ipv6"); // unique local
PRIVATE_RANGES.addSubnet("ff00::", 8, "ipv6"); // multicast

function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true; // not an IP at all: treat as unsafe
  // BlockList matches IPv4-mapped IPv6 (::ffff:127.0.0.1) against the IPv4 ranges itself.
  return PRIVATE_RANGES.check(address, family === 4 ? "ipv4" : "ipv6");
}

/** Names and IP literals that are never acceptable, decided without any network call. Returns the reason, or null. */
export function blockedHostReason(hostname: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return isPrivateAddress(host) ? "private or reserved address" : null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".localdomain")) {
    return "internal host name";
  }
  if (!host.includes(".")) return "single-label host name";
  return null;
}

type Lookup = (hostname: string) => Promise<Array<{ address: string; family: number }>>;
const systemLookup: Lookup = (hostname) => dnsLookup(hostname, { all: true });

/** Throws unless the host is a public address (or resolves ONLY to public addresses). */
export async function assertPublicHost(hostname: string, lookup: Lookup = systemLookup): Promise<void> {
  const reason = blockedHostReason(hostname);
  if (reason) throw new WooApiError(`host is not allowed: ${reason}`);
  if (isIP(hostname.replace(/^\[|\]$/g, ""))) return; // a public IP literal: nothing to resolve
  const addresses = await lookup(hostname).catch(() => []);
  if (addresses.length === 0) throw new WooApiError("could not resolve the shop host");
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new WooApiError("host is not allowed: it resolves to a private or reserved address");
}

export interface WooClientOptions {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  /** Development and tests only (a Woo on localhost). Production must pass false. */
  allowPrivateHosts: boolean;
  timeoutMs?: number;
  lookup?: Lookup;
}

export interface OrdersPage {
  orders: unknown[];
  totalPages: number;
}

export function createWooClient(options: WooClientOptions) {
  const base = new URL(options.baseUrl);
  const auth = `Basic ${Buffer.from(`${options.consumerKey}:${options.consumerSecret}`).toString("base64")}`;

  return {
    /**
     * Orders oldest-modified first. `dates_are_gmt` matters: without it Woo compares modified_after against the
     * site's LOCAL time. Basic auth over HTTPS is Woo's documented method.
     */
    async listOrders(params: { modifiedAfter?: Date | undefined; page: number; perPage: number }): Promise<OrdersPage> {
      if (!options.allowPrivateHosts) await assertPublicHost(base.hostname, options.lookup);

      const url = new URL(`${base.pathname.replace(/\/+$/, "")}/wp-json/wc/v3/orders`, base.origin);
      url.searchParams.set("per_page", String(params.perPage));
      url.searchParams.set("page", String(params.page));
      url.searchParams.set("orderby", "modified");
      url.searchParams.set("order", "asc");
      url.searchParams.set("dates_are_gmt", "true");
      url.searchParams.set("status", "any");
      if (params.modifiedAfter) url.searchParams.set("modified_after", params.modifiedAfter.toISOString());

      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Authorization: auth, Accept: "application/json" },
          redirect: "manual",
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        });
      } catch (error) {
        if ((error as Error).name === "TimeoutError" || (error as Error).name === "AbortError") throw new WooApiError("request to WooCommerce timed out");
        throw new WooApiError("could not reach WooCommerce"); // never echo the underlying error: it can contain the URL
      }

      if (res.status >= 300 && res.status < 400) throw new WooApiError("WooCommerce answered with a redirect; redirects are refused", res.status);
      if (!res.ok) throw new WooApiError(`WooCommerce responded with HTTP ${res.status}`, res.status);
      if (Number(res.headers.get("content-length") ?? 0) > MAX_RESPONSE_BYTES) throw new WooApiError("WooCommerce response is too large");

      const text = await readCapped(res);
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new WooApiError("WooCommerce response was not valid JSON");
      }
      if (!Array.isArray(body)) throw new WooApiError("WooCommerce response was not an array of orders");
      return { orders: body, totalPages: Math.max(1, Number(res.headers.get("x-wp-totalpages")) || 1) };
    },
  };
}

async function readCapped(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new WooApiError("WooCommerce response is too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
