const SECRET_PATTERNS = [
  /devbridge_mcp_[A-Za-z0-9_-]+/g,
  /gh[pousr]_[A-Za-z0-9_]+/g,
  /vercel_[A-Za-z0-9_-]+/gi,
  /mongodb(?:\+srv)?:\/\/[^\s"']+/gi,
  /postgres(?:ql)?:\/\/[^\s"']+/gi,
  /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
];

export function redactText(input: string) {
  return SECRET_PATTERNS.reduce(
    (value, pattern) => value.replace(pattern, "[REDACTED]"),
    input,
  );
}

export function safeErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return redactText(error.message);
  }

  return "Unknown error";
}
