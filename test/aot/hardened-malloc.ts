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
