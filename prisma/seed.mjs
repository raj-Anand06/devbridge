import { createHash, createHmac, randomBytes } from "node:crypto";

import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@prisma/client";

const environment = process.env.DEVBRIDGE_ENVIRONMENT || "development";

if (environment === "production") {
  throw new Error("Refusing to seed when DEVBRIDGE_ENVIRONMENT=production.");
}

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required for seeding.");
}

if (!process.env.DEVBRIDGE_TOKEN_PEPPER_V1) {
  throw new Error("DEVBRIDGE_TOKEN_PEPPER_V1 is required for seeding an MCP token.");
}

const workspaceSlug = process.env.DEVBRIDGE_SEED_WORKSPACE_SLUG || "demo";
const workspaceName = process.env.DEVBRIDGE_SEED_WORKSPACE_NAME || "Demo Workspace";
const ownerName = process.env.DEVBRIDGE_SEED_OWNER_NAME || "Demo Owner";
const seedSubject = process.env.DEVBRIDGE_SEED_GITHUB_PROVIDER_ACCOUNT_ID || "";
const authPepper = process.env.DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1 || "";

const adapter = new PrismaNeon({
  connectionString: process.env.DATABASE_URL,
});
const prisma = new PrismaClient({ adapter });

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hmacSha256(key, value) {
  return createHmac("sha256", key).update(value).digest("hex");
}

function generateMcpToken() {
  const secret = randomBytes(32).toString("base64url");
  return `devbridge_mcp_${secret}`;
}

async function main() {
  const owner = await prisma.user.upsert({
    where: {
      emailHash: sha256("devbridge.local/demo-owner"),
    },
    update: {
      name: ownerName,
    },
    create: {
      emailHash: sha256("devbridge.local/demo-owner"),
      name: ownerName,
    },
  });

  if (seedSubject && authPepper) {
    await prisma.authIdentity.upsert({
      where: {
        provider_providerSubjectHash: {
          provider: "github",
          providerSubjectHash: hmacSha256(authPepper, `github:${seedSubject}`),
        },
      },
      update: {
        userId: owner.id,
      },
      create: {
        userId: owner.id,
        provider: "github",
        providerSubjectHash: hmacSha256(authPepper, `github:${seedSubject}`),
      },
    });
  }

  const workspace = await prisma.workspace.upsert({
    where: {
      slug: workspaceSlug,
    },
    update: {
      name: workspaceName,
      status: "active",
    },
    create: {
      name: workspaceName,
      slug: workspaceSlug,
      status: "active",
      createdByUserId: owner.id,
      policyVersion: 1,
    },
  });

  await prisma.workspaceMember.upsert({
    where: {
      workspaceId_userId: {
        workspaceId: workspace.id,
        userId: owner.id,
      },
    },
    update: {
      role: "OWNER",
      status: "active",
    },
    create: {
      workspaceId: workspace.id,
      userId: owner.id,
      role: "OWNER",
      status: "active",
    },
  });

  await prisma.workspacePolicy.upsert({
    where: {
      workspaceId_version: {
        workspaceId: workspace.id,
        version: 1,
      },
    },
    update: {
      rolloutStage: "internal_alpha",
      enabledProviderKinds: ["github", "vercel", "mongodb"],
      enabledToolCategories: ["read"],
    },
    create: {
      workspaceId: workspace.id,
      version: 1,
      rolloutStage: "internal_alpha",
      enabledProviderKinds: ["github", "vercel", "mongodb"],
      enabledToolCategories: ["read"],
    },
  });

  const githubIdentityHash = sha256(`${workspace.id}:github:demo`);
  await prisma.providerConnection.upsert({
    where: {
      workspaceId_providerKind_externalIdentityHash: {
        workspaceId: workspace.id,
        providerKind: "github",
        externalIdentityHash: githubIdentityHash,
      },
    },
    update: {
      status: "read_only",
      displayLabel: "Demo GitHub connection",
    },
    create: {
      workspaceId: workspace.id,
      providerKind: "github",
      status: "read_only",
      displayLabel: "Demo GitHub connection",
      externalIdentityHash: githubIdentityHash,
    },
  });

  const existingToken = await prisma.mcpToken.findFirst({
    where: {
      workspaceId: workspace.id,
      issuedToUserId: owner.id,
      label: "Local development token",
      revokedAt: null,
    },
  });

  let rawToken = null;

  if (!existingToken) {
    rawToken = generateMcpToken();
    await prisma.mcpToken.create({
      data: {
        workspaceId: workspace.id,
        issuedToUserId: owner.id,
        label: "Local development token",
        prefix: rawToken.slice(0, 20),
        tokenDigest: hmacSha256(process.env.DEVBRIDGE_TOKEN_PEPPER_V1, rawToken),
        pepperVersion: 1,
        scopes: ["mcp:read"],
      },
    });
  }

  const existingAudit = await prisma.auditEvent.findFirst({
    where: {
      workspaceId: workspace.id,
      sequenceNumber: 1,
    },
  });

  if (!existingAudit) {
    const safePayload = {
      seeded: true,
      workspace_slug: workspace.slug,
      environment,
    };
    const canonical = JSON.stringify({
      workspaceId: workspace.id,
      sequenceNumber: "1",
      eventType: "workspace.seeded",
      safePayload,
    });

    await prisma.auditEvent.create({
      data: {
        workspaceId: workspace.id,
        sequenceNumber: 1,
        eventType: "workspace.seeded",
        actorType: "system",
        safePayload,
        previousHash: null,
        eventHash: sha256(canonical),
      },
    });
  }

  console.log(`Seeded workspace: ${workspace.slug}`);
  console.log(`Owner user ID: ${owner.id}`);
  if (seedSubject && authPepper) {
    console.log("Dashboard GitHub identity binding: enabled");
  } else {
    console.log("Dashboard GitHub identity binding: skipped");
  }
  if (rawToken) {
    console.log("One-time local MCP token:");
    console.log(rawToken);
  } else {
    console.log("Local MCP token already exists; raw token cannot be shown again.");
  }
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
