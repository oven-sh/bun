import { closeSync, openSync } from "node:fs";

// Windows soon gives the id of a process that has exited to another process. A pipe is there for as long as the process
// that made it. Not TypeScript: `--check` would check it.

/** Returns what `isRunning` knows this process by. */
export function takeName() {
  if (process.platform !== "win32") return String(process.pid);
  const unix = `\\\\.\\pipe\\bun-test-${crypto.randomUUID()}`;
  Bun.listen({ unix, socket: { data() {} } }).unref();
  return unix;
}

/** @param {string} name */
export function isRunning(name) {
  try {
    if (process.platform !== "win32") process.kill(Number(name), 0);
    else closeSync(openSync(name, "r+"));
    return true;
  } catch (error) {
    if (error.code === "ESRCH" || error.code === "ENOENT") return false;
    // It has yet to accept the last look.
    if (error.code === "EBUSY") return true;
    throw error;
  }
}
