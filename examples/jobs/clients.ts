import { clientFixture } from "../../app/features/clients/client.fixtures";
import { createV1Seed } from "../../app/features/jobs/testing/job.fixtures";

// Local preview only. Never forwards client lookup requests to a real API.
export function previewClients(request: Request, role?: string) {
  const headers = { "Cache-Control": "no-store", "X-Omega-Mock": "OMEGA_D3_MOCK_ONLY_V1" };
  const fail = (status: number, code: string) => Response.json({ code }, { status, headers });
  if (!role) return fail(401, "SESSION_REQUIRED");
  if (role !== "management") return fail(403, "FORBIDDEN");
  if (request.method !== "GET") return fail(405, "METHOD_NOT_ALLOWED");
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim();
  const limit = Number(params.get("limit")), offset = Number(params.get("offset"));
  if ([...params.keys()].some(key => !["q", "limit", "offset"].includes(key) || params.getAll(key).length !== 1) ||
    limit !== 20 || !Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647 ||
    (q !== undefined && (!q || q.length > 100 || /\p{Cc}/u.test(q)))) return fail(400, "VALIDATION_FAILED");
  const clients = createV1Seed().clients.map(item => ({ ...clientFixture, ...item, partyId: item.id,
    rut: item.rut.replaceAll(".", "") })).filter(item => !q ||
    `${item.legalName} ${item.rut}`.toLocaleLowerCase("es-CL").includes(q.toLocaleLowerCase("es-CL")));
  return Response.json({ items: clients.slice(offset, offset + limit), total: clients.length, limit, offset }, { headers });
}
