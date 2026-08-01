import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Prisma CLI operations use Neon's direct endpoint. Application traffic
    // continues to use the pooled DATABASE_URL through the Neon adapter.
    url: env("DIRECT_URL"),
  },
});
