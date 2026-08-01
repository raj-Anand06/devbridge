export const RATE_LIMIT_POLICY_VERSION = "devbridge-v1" as const;

export const RATE_LIMITS = {
  health: { limit: 60, window: "60 s" },
  mcpGeneral: { limit: 120, window: "60 s" },
  mcpWrite: { limit: 20, window: "1 h" },
  databaseRead: { limit: 30, window: "60 s" },
  providerSearch: { limit: 60, window: "60 s" },
  approval: { limit: 10, window: "1 h" },
} as const;
