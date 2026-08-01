import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient } from "@prisma/client";

const workspaceSlug = process.argv[2] ?? "devbridge";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required.");
}

const prisma = new PrismaClient({
  adapter: new PrismaNeon({
    connectionString: process.env.DATABASE_URL,
  }),
});

try {
  const workspace = await prisma.workspace.findUnique({
    where: {
      slug: workspaceSlug,
    },
    select: {
      id: true,
      slug: true,
      policyVersion: true,
    },
  });

  if (!workspace) {
    throw new Error(`Workspace not found: ${workspaceSlug}`);
  }

  const enabledProviderKinds = ["github", "vercel", "mongodb"];
  const enabledToolCategories = ["read"];
  const updated = await prisma.workspacePolicy.updateMany({
    where: {
      workspaceId: workspace.id,
      version: workspace.policyVersion,
    },
    data: {
      enabledProviderKinds,
      enabledToolCategories,
    },
  });

  console.log(
    JSON.stringify({
      workspace: workspace.slug,
      policy_version: workspace.policyVersion,
      updated: updated.count,
      enabled_provider_kinds: enabledProviderKinds,
      enabled_tool_categories: enabledToolCategories,
    }),
  );
} finally {
  await prisma.$disconnect();
}
