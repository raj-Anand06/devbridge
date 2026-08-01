import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/lib/errors/app-error";
import type { TenantContext } from "@/server/tenant/context";

const providerConnectionMocks = vi.hoisted(() => ({
  getVercelConnectionReadinessForTenant: vi.fn(),
  loadVercelApiTokenCredentialForTenant: vi.fn(),
}));
const deploymentMocks = vi.hoisted(() => ({
  listDeploymentActivityForTenant: vi.fn(),
}));
const executionMocks = vi.hoisted(() => ({
  reconcileExecutionWithReadEvidenceForTenant: vi.fn(),
}));

vi.mock("@/server/repositories/provider-connections", () => providerConnectionMocks);
vi.mock("@/server/repositories/deployments", () => deploymentMocks);
vi.mock("@/server/repositories/executions", () => executionMocks);

import { getLocalVercelDeploymentStatus } from "./read-adapter";

const tenant: TenantContext = {
  workspaceId: "workspace_test",
  actorUserId: "user_test",
  membershipId: "membership_test",
  role: "OWNER",
  workspaceStatus: "active",
  policyVersion: 1,
  requestId: "req_testvercelread00000001",
  actorType: "user",
  authSource: "dashboard",
};

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function configureRealRead() {
  providerConnectionMocks.getVercelConnectionReadinessForTenant.mockResolvedValue({
    providerConnectionId: "connection_test",
    displayLabel: "Vercel test connection",
    status: "connected",
    credentialVersion: 1,
    credentialStorage: "encrypted",
    readAdapterEnabled: true,
    teamScopeConfigured: true,
  });
  providerConnectionMocks.loadVercelApiTokenCredentialForTenant.mockResolvedValue({
    providerConnectionId: "connection_test",
    displayLabel: "Vercel test connection",
    credentialVersion: 1,
    apiToken: "test-token-not-a-real-credential",
    teamId: "team_stored_scope",
  });
}

function configureSuccessfulFetch() {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));

    if (url.pathname === "/v9/projects/e-commerce") {
      return jsonResponse({ id: "prj_ecommerce", name: "e-commerce" });
    }

    if (url.pathname === "/v6/deployments") {
      return jsonResponse({
        deployments: [
          {
            uid: "dpl_ready",
            state: "READY",
            target: "production",
            url: "e-commerce-example.vercel.app",
            created: 1_746_392_400_000,
          },
        ],
      });
    }

    throw new Error(`Unexpected Vercel test request: ${url.pathname}`);
  });
}

function requestedUrls() {
  return fetchMock.mock.calls.map(([input]) => new URL(String(input)));
}

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  configureRealRead();
  deploymentMocks.listDeploymentActivityForTenant.mockResolvedValue([]);
  configureSuccessfulFetch();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Vercel deployment-status read adapter", () => {
  it("uses the v6 deployment-list endpoint and lets an explicit team slug override stored scope", async () => {
    const result = await getLocalVercelDeploymentStatus(tenant, {
      project: "e-commerce",
      teamSlug: "anand-rajs-projects-5c6d5e1a",
    });

    expect(result.safeResult).toMatchObject({
      readAdapterMode: "vercel_api",
      project: "e-commerce",
      vercelDeploymentId: "dpl_ready",
      vercelDeploymentState: "READY",
      providerWriteExecuted: false,
    });

    const [projectUrl, deploymentsUrl] = requestedUrls();
    expect(projectUrl.pathname).toBe("/v9/projects/e-commerce");
    expect(deploymentsUrl.pathname).toBe("/v6/deployments");
    expect(deploymentsUrl.searchParams.get("projectId")).toBe("prj_ecommerce");

    for (const url of [projectUrl, deploymentsUrl]) {
      expect(url.searchParams.get("slug")).toBe("anand-rajs-projects-5c6d5e1a");
      expect(url.searchParams.has("teamId")).toBe(false);
    }
  });

  it("rejects conflicting team ID and team slug before any provider request", async () => {
    await expect(
      getLocalVercelDeploymentStatus(tenant, {
        project: "e-commerce",
        teamId: "team_requested_scope",
        teamSlug: "anand-rajs-projects-5c6d5e1a",
      }),
    ).rejects.toMatchObject({
      code: "INVALID_REQUEST",
      stage: "validation",
    } satisfies Partial<AppError>);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("normalizes a Vercel 400 without exposing a response body", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ ignored: "provider body" }, 400));

    await expect(
      getLocalVercelDeploymentStatus(tenant, {
        project: "e-commerce",
        teamSlug: "anand-rajs-projects-5c6d5e1a",
      }),
    ).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      stage: "provider_call",
      safeDetails: { provider: "vercel", status: 400 },
    } satisfies Partial<AppError>);
  });

  it("never combines generated explicit slugs with the encrypted credential's stored team ID", async () => {
    const alphaNumeric = [..."abcdefghijklmnopqrstuvwxyz0123456789"];
    const slugCharacter = [...alphaNumeric, "-"];
    const teamSlugArbitrary = fc
      .tuple(
        fc.constantFrom(...alphaNumeric),
        fc.array(fc.constantFrom(...slugCharacter), { maxLength: 16 }),
        fc.constantFrom(...alphaNumeric),
      )
      .map(([first, middle, last]) => `${first}${middle.join("")}${last}`)
      .filter((slug) => !slug.includes("--"));

    await fc.assert(
      fc.asyncProperty(teamSlugArbitrary, async (teamSlug) => {
        fetchMock.mockReset();
        configureSuccessfulFetch();

        await getLocalVercelDeploymentStatus(tenant, {
          project: "e-commerce",
          teamSlug,
        });

        for (const url of requestedUrls()) {
          expect(url.searchParams.get("slug")).toBe(teamSlug);
          expect(url.searchParams.has("teamId")).toBe(false);
        }
      }),
      { numRuns: 30 },
    );
  });
});
