/**
 * Filesystem utilities used at configure time and by the build-time scripts.
 *
 * Separate from shell.ts because "quote a shell argument" and "write a
 * file idempotently" share nothing except being utility functions.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Write `content` to `path` only if different (or file doesn't exist).
 * Returns whether a write happened.
 *
 * Configure does not call it: it says `n.file()`. Preserving
 * mtimes on unchanged content is what makes idempotent re-configure
 * actually cheap: without this, every configure would rebuild everything.
 *
 * The write goes through a sibling temp file and a rename, so a reader
 * (a concurrently running edge, configure reading plan.json) never
 * sees a partial file, and creates the parent directory if needed.
 *
 * Synchronous because configure is single-threaded and the files are
 * small. Async would add await noise for no concurrency benefit.
 */
export function writeIfChanged(path: string, content: string): boolean {
  try {
    if (readFileSync(path, "utf8") === content) return false;
  } catch {
    // File doesn't exist (or unreadable) — fall through to write.
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, path);
  return true;
}

/** For a file that says whose it is by a pid. */
export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}
