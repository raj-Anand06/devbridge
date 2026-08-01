import "server-only";

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { getRuntimeEnv } from "@/lib/env";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export type EncryptedPayload = {
  keyVersion: number;
  iv: string;
  ciphertext: string;
  authTag: string;
};

export function encryptString(plaintext: string, aad: string): EncryptedPayload {
  const { key, version } = getActiveEncryptionKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(aad, "utf8"));

  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    keyVersion: version,
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: authTag.toString("base64"),
  };
}

export function decryptString(payload: EncryptedPayload, aad: string): string {
  const key = getEncryptionKey(payload.keyVersion);
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(payload.iv, "base64"), {
    authTagLength: AUTH_TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function getActiveEncryptionKey() {
  const env = getRuntimeEnv();
  const version = env.DEVBRIDGE_ACTIVE_ENCRYPTION_KEY_VERSION ?? 1;
  return { version, key: getEncryptionKey(version) };
}

function getEncryptionKey(version: number) {
  const env = getRuntimeEnv();
  const raw = version === 1 ? env.DEVBRIDGE_ENCRYPTION_KEY_V1 : undefined;
  if (!raw) {
    throw new Error(`Encryption key version ${version} is not configured.`);
  }

  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(`Encryption key version ${version} must decode to 32 bytes.`);
  }

  return key;
}
