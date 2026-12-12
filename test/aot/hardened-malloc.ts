// Not in hardened.ts, which every test file imports: this reads the whole executable.
import { closeSync, openSync, readSync } from "node:fs";

// In pieces: an executable with debug info is too large to hold.
function executableIncludes(text: string) {
  const piece = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(process.execPath, "r");
  try {
    for (let at = 0; ; at += piece.length - text.length) {
      const length = readSync(fd, piece, 0, piece.length, at);
      if (piece.subarray(0, length).includes(text)) return true;
      if (length < piece.length) return false;
    }
  } finally {
    closeSync(fd);
  }
}

/** Whether it was built with `--hardened-malloc=on`. */
export const hasHardenedMalloc = process.platform === "linux" && executableIncludes("the address window of domain");

/**
 * With hardened malloc, a range that one kind of cell has filled stays with that kind, so each fill needs a process.
 * In a program's text this follows the list of its fills, and keeps the one that `runFills` asks for.
 */
export const ofThisProcess = hasHardenedMalloc ? ".filter((_, at) => at === Number(process.argv[2]))" : "";

/** The output of all `count` fills of such a program, up to the first process that fails. */
export async function runFills<Ran extends { stdout: string; stderr: string; exitCode: number | null }>(
  count: number,
  run: (args: string[]) => Promise<Ran>,
): Promise<Ran> {
  if (!hasHardenedMalloc) return run([]);
  let all = await run(["0"]);
  for (let at = 1; at < count && all.exitCode === 0; at++) {
    const next = await run([String(at)]);
    all = { ...next, stdout: all.stdout + next.stdout, stderr: all.stderr + next.stderr };
  }
  return all;
}

/** In front of the fills: gives strings blocks of their own, for what the program prints afterwards. */
export const keepsRoomForTexts = hasHardenedMalloc
  ? `(globalThis as any).textsOfThisTest = Array.from({ length: 20_000 }, (_, i) => "a text that is long enough for a rope " + i).filter((_, i) => i % 50 === 0);\n`
  : "";
