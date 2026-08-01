import { getReadiness } from "@/server/health/readiness";
import { makeRequestContext } from "@/server/http/request-context";
import { jsonResponse } from "@/server/http/responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const context = makeRequestContext(request);
  const readiness = getReadiness();

  return jsonResponse(readiness.body, {
    requestId: context.requestId,
    status: readiness.httpStatus,
    cache: "no-store",
  });
}
