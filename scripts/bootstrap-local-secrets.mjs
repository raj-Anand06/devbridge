import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const envPath = resolve(process.cwd(), ".env.local");
let source = await readFile(envPath, "utf8");

const environmentMatch = source.match(/^DEVBRIDGE_ENVIRONMENT=(.*)$/m);
const environment = environmentMatch?.[1]?.trim().replace(/^['"]|['"]$/g, "");

if (environment === "production") {
  throw new Error("Refusing to generate local secrets for a Production environment.");
}

const specifications = [
  ["NEXTAUTH_SECRET", () => randomBytes(32).toString("base64url")],
  ["DEVBRIDGE_ACTIVE_ENCRYPTION_KEY_VERSION", () => "1"],
  ["DEVBRIDGE_ENCRYPTION_KEY_V1", () => randomBytes(32).toString("base64")],
  ["DEVBRIDGE_ACTIVE_TOKEN_PEPPER_VERSION", () => "1"],
  ["DEVBRIDGE_TOKEN_PEPPER_V1", () => randomBytes(32).toString("base64url")],
  ["DEVBRIDGE_ACTIVE_AUTH_IDENTITY_PEPPER_VERSION", () => "1"],
  ["DEVBRIDGE_AUTH_IDENTITY_PEPPER_V1", () => randomBytes(32).toString("base64url")],
  ["DEVBRIDGE_ACTIVE_RATELIMIT_PEPPER_VERSION", () => "1"],
  ["DEVBRIDGE_RATELIMIT_PEPPER_V1", () => randomBytes(32).toString("base64url")],
];

const generated = [];

for (const [name, createValue] of specifications) {
  const pattern = new RegExp(`^${name}=(.*)$`, "m");
  const match = source.match(pattern);
  const configuredValue = match?.[1]?.trim();

  if (configuredValue && configuredValue !== '""' && configuredValue !== "''") {
    continue;
  }

  const replacement = `${name}=${JSON.stringify(createValue())}`;
  source = match
    ? source.replace(pattern, replacement)
    : `${source.trimEnd()}\n${replacement}\n`;
  generated.push(name);
}

if (generated.length > 0) {
  await writeFile(envPath, source, { encoding: "utf8", mode: 0o600 });
}

console.log(
  generated.length > 0
    ? `Generated missing local values for: ${generated.join(", ")}`
    : "All required local cryptographic values are already configured.",
);
