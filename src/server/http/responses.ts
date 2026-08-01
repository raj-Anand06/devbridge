export function jsonResponse(
  body: unknown,
  init: {
    requestId: string;
    status?: number;
    cache?: "no-store" | "default";
    headers?: HeadersInit;
  },
) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("x-devbridge-request-id", init.requestId);

  if (init.cache === "no-store") {
    headers.set("cache-control", "no-store");
  }

  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers,
  });
}
