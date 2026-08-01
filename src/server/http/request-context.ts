const REQUEST_ID_PATTERN = /^req_[a-z0-9]{20,64}$/;

export type RequestContext = {
  requestId: string;
  requestIdSource: "accepted" | "generated";
};

export function makeRequestContext(request: Request): RequestContext {
  const incoming = request.headers.get("x-devbridge-request-id");
  if (incoming && incoming.length <= 68 && REQUEST_ID_PATTERN.test(incoming)) {
    return { requestId: incoming, requestIdSource: "accepted" };
  }

  return {
    requestId: generateRequestId(),
    requestIdSource: "generated",
  };
}

export function generateRequestId() {
  return `req_${crypto.randomUUID().replaceAll("-", "")}`;
}
