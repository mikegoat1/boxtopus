import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  authorization: string | undefined;
}

export interface FakeWooOptions {
  /** Orders to serve, in the order Woo would return them. Filtered by modified_after and paged like Woo. */
  orders?: Array<Record<string, unknown> & { date_modified_gmt: string }>;
  /** Override the response for every request: status, body, headers, or a delay. */
  respond?: (req: IncomingMessage, res: ServerResponse) => boolean | void;
}

/**
 * A tiny stand-in for a WooCommerce REST API (GET <prefix>/wp-json/wc/v3/orders), served from 127.0.0.1.
 * Behaviour follows what was verified in Woo's source: per_page max 100, X-WP-TotalPages header, modified_after with
 * dates_are_gmt, orderby=modified ascending. It is NOT a real Woo: shapes come from the hand-written fixture.
 */
export async function startFakeWoo(options: FakeWooOptions = {}) {
  const requests: RecordedRequest[] = [];
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://fake");
    requests.push({ method: req.method ?? "", path: url.pathname, query: url.searchParams, authorization: req.headers.authorization });
    if (options.respond?.(req, res) === true) return;

    if (!url.pathname.endsWith("/wp-json/wc/v3/orders")) {
      res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ code: "rest_no_route" }));
      return;
    }
    const perPage = Math.min(Number(url.searchParams.get("per_page") ?? 10), 100);
    const page = Number(url.searchParams.get("page") ?? 1);
    const after = url.searchParams.get("modified_after");
    const all = (options.orders ?? []).filter((o) => !after || new Date(`${o.date_modified_gmt}Z`) > new Date(after));
    const slice = all.slice((page - 1) * perPage, page * perPage);
    res
      .writeHead(200, { "Content-Type": "application/json", "X-WP-Total": String(all.length), "X-WP-TotalPages": String(Math.max(1, Math.ceil(all.length / perPage))) })
      .end(JSON.stringify(slice));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
