/** Asks the store for an engine. Apart from engine-store.ts, which configure loads and so must not write. */

import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineCacheDir, fetchRecord, verifiedRecord, type EngineStore } from "./engine-store.ts";

const ASK_AGAIN_AFTER_MS = 60_000;

/** Puts the store's record for `key` in the cache. A store that fails costs a compile, never the build. */
export async function lookUpEngine(
  store: EngineStore,
  cacheDir: string,
  key: string,
  warn: (text: string) => void,
): Promise<boolean> {
  const dir = engineCacheDir(cacheDir);
  const lastMiss = join(dir, "last-miss");
  const asked = `${store.url}/${key}.json`;
  const age = Date.now() - (statSync(lastMiss, { throwIfNoEntry: false })?.mtimeMs ?? 0);
  if (age < ASK_AGAIN_AFTER_MS && readFileSync(lastMiss, "utf8") === asked) return false;

  const text = await fetchRecord(store, key).catch(error => void warn(`${asked}: ${(error as Error).message}`));
  const record = text === undefined ? undefined : verifiedRecord(store, key, text);
  mkdirSync(dir, { recursive: true });
  if (record === undefined) {
    if (text !== undefined) warn(`${asked} has no valid signature`);
    writeFileSync(lastMiss, asked);
    return false;
  }
  const file = join(dir, `${key}.json`);
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(record));
  renameSync(`${file}.${process.pid}`, file);
  return true;
}
