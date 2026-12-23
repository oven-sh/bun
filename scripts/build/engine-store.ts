/**
 * Where engine archives are published (ENGINE.md): a GitHub release for each key. The store is not trusted:
 * `<key>.json` is a signed record of which archive a key stands for, and the archive is `<sha256>.tar.gz`.
 */

import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface EngineStore {
  url: string;
  /** Ed25519, SPKI in base64. More than one while a key is being replaced. */
  publicKeys: string[];
}

export interface EngineRecord {
  sha256: string;
  signature: string;
}

export const defaultStoreFile: string = join(import.meta.dirname, "engine-store.json");

/** `undefined` without a public key: nothing in the store could be taken. */
export function readStore(file: string): EngineStore | undefined {
  const { url, publicKeys } = JSON.parse(readFileSync(file, "utf8")) as EngineStore;
  return publicKeys.length === 0 ? undefined : { url: url.replace(/\/$/, ""), publicKeys };
}

// GitHub refuses a tag of 40 hex digits.
export const releaseTag = (key: string): string => `engine-${key}`;

export const assetUrl = (store: EngineStore, key: string, name: string): string =>
  `${store.url}/${releaseTag(key)}/${name}`;

const signed = (key: string, sha256: string) => Buffer.from(`bun engine archive 1\n${key}\n${sha256}\n`);

/** `privateKey`: PKCS #8 in base64. */
export function signRecord(key: string, sha256: string, privateKey: string): EngineRecord {
  const signer = createPrivateKey({ key: Buffer.from(privateKey, "base64"), format: "der", type: "pkcs8" });
  return { sha256, signature: sign(null, signed(key, sha256), signer).toString("base64") };
}

/** The record in `text`, if one of the store's keys signed it for `key`. */
export function verifiedRecord(store: EngineStore, key: string, text: string): EngineRecord | undefined {
  let sha256: unknown, signature: unknown;
  try {
    ({ sha256, signature } = JSON.parse(text));
  } catch {
    return undefined;
  }
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256) || typeof signature !== "string") return undefined;
  for (const publicKey of store.publicKeys) {
    const verifier = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
    if (verify(null, signed(key, sha256), verifier, Buffer.from(signature, "base64"))) return { sha256, signature };
  }
  return undefined;
}

/** Unverified. `undefined` if the store has none. */
export async function fetchRecord(store: EngineStore, key: string): Promise<string | undefined> {
  const response = await fetch(assetUrl(store, key, `${key}.json`), { signal: AbortSignal.timeout(5000) });
  const text = await response.text();
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return text;
}

export const engineCacheDir = (cacheDir: string): string => join(cacheDir, "engine");

/** Verified each time, so that taking a public key out of the list also ends what a machine already has. */
export function cachedRecord(store: EngineStore, cacheDir: string, key: string): EngineRecord | undefined {
  const file = join(engineCacheDir(cacheDir), `${key}.json`);
  return existsSync(file) ? verifiedRecord(store, key, readFileSync(file, "utf8")) : undefined;
}

/** In a build directory: the key whose archive could not be downloaded or unpacked, so that it is compiled instead. */
export const unusableFile = "engine-unusable";

export function unusableKey(buildDir: string): string | undefined {
  const file = join(buildDir, unusableFile);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
