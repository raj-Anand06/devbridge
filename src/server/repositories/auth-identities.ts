import "server-only";

import { AppError } from "@/lib/errors/app-error";
import { getPrisma } from "@/server/db/prisma";

export type DashboardUser = {
  id: string;
  name: string | null;
};

export async function getOrCreateDashboardUser(
  input: {
    provider: string;
    subjectHash: string;
    displayName?: string | null;
  },
  requestId: string,
): Promise<DashboardUser> {
  const prisma = getConfiguredPrisma(requestId);

  try {
    const existing = await prisma.authIdentity.findUnique({
      where: {
        provider_providerSubjectHash: {
          provider: input.provider,
          providerSubjectHash: input.subjectHash,
        },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    if (existing) {
      return existing.user;
    }

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.displayName || null,
        },
        select: {
          id: true,
          name: true,
        },
      });

      await tx.authIdentity.create({
        data: {
          userId: user.id,
          provider: input.provider,
          providerSubjectHash: input.subjectHash,
        },
      });

      return user;
    });

    return created;
  } catch (cause) {
    const recovered = await recoverConcurrentIdentityCreate(input, requestId);
    if (recovered) return recovered;

    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}

function getConfiguredPrisma(requestId: string) {
  try {
    return getPrisma();
  } catch (cause) {
    throw new AppError({
      code: "CONFIGURATION_INVALID",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}

async function recoverConcurrentIdentityCreate(
  input: {
    provider: string;
    subjectHash: string;
  },
  requestId: string,
) {
  try {
    const identity = await getPrisma().authIdentity.findUnique({
      where: {
        provider_providerSubjectHash: {
          provider: input.provider,
          providerSubjectHash: input.subjectHash,
        },
      },
      include: {
        user: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return identity?.user ?? null;
  } catch (cause) {
    throw new AppError({
      code: "DATABASE_UNAVAILABLE",
      requestId,
      stage: "authentication",
      cause,
    });
  }
}
