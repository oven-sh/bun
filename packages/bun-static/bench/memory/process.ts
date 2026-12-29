// For the scripts beside this one, which look at a running static executable from outside. It needs no special build.
//
// Their arguments are its pid, and the bun-profile of the Bun that it was built for. They need the right to read /proc/<pid>/mem,
// and pages of 4 KB. The heap has to be below 4 GB, and the program must not have been built with --check.

import { openSync, readSync } from "node:fs";

const [pid, bunWithSymbols] = process.argv.slice(2);
if (!(+pid > 0)) throw new Error("the first argument is the pid of a static executable");

export const [PAGE, SYSTEM_PAGE] = [8192, 4096];
export const proc = (name: string) => "/proc/" + pid + "/" + name;

let layout: string, symbols: string;
/** One of SHARED_CONSTANTS in layout.h. */
export function constant(name: string) {
  layout ??= Bun.spawnSync([bunWithSymbols, "--static-tier", "--describe"]).stdout.toString();
  const value = layout.split("constant " + name + " ")[1];
  if (!value) throw new Error("no constant " + name + " in " + bunWithSymbols);
  return parseInt(value);
}
/** The address of one of the runtime. */
export function variable(name: string) {
  symbols ??= Bun.spawnSync([
    "sh",
    "-c",
    'nm -p "$0" | grep -i " [bd] .*StaticTier4Fast"',
    bunWithSymbols,
  ]).stdout.toString();
  const found = symbols.match(new RegExp("^.*4FastL?" + name.length + name + "E", "m"));
  if (!found) throw new Error("no variable " + name + " in " + bunWithSymbols);
  return parseInt(found[0], 16);
}

const [memory, pagemap] = ["mem", "pagemap"].map(name => openSync(proc(name), "r"));
export function read(at: number, size: number, file = memory) {
  const bytes = Buffer.alloc(size);
  for (let done = 0, count; done < size; done += count)
    if (!(count = readSync(file, bytes, done, size - done, at + done))) throw new Error("the program has exited");
  return bytes;
}
/** A shared page is one of a file, or the one of zeros. */
export const [ABSENT, SHARED, PRIVATE] = [0, 1, 2];
/** One of those for each page of the system. */
export function presence(at: number, size: number) {
  const [IS_PRESENT, IS_OF_FILE, IS_EXCLUSIVE] = [128, 32, 1];
  const entries = read((at / SYSTEM_PAGE) * 8, (size / SYSTEM_PAGE) * 8, pagemap);
  return Uint8Array.from({ length: entries.length / 8 }, (_, n) => {
    const flags = entries[8 * n + 7];
    return !(flags & IS_PRESENT) ? ABSENT : flags & IS_EXCLUSIVE && !(flags & IS_OF_FILE) ? PRIVATE : SHARED;
  });
}
export function whileStopped<T>(run: () => T) {
  // The end of its input lets the program go on, even if this process is killed.
  const guard = Bun.spawn(["sh", "-c", 'read line; kill -CONT "$0"', pid], { stdin: "pipe", detached: true });
  try {
    process.kill(+pid, "SIGSTOP");
    Bun.sleepSync(5);
    return run();
  } finally {
    guard.stdin.end();
    process.kill(+pid, "SIGCONT");
  }
}
