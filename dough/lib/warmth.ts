import * as C from "./calls.ts";
import * as P from "./primitives.ts";
import { closeSync, openSync, readFileSync, readSync } from "./node-fs.ts";

const PAGE = 4096;
const LARGE = 512;

function pageAt(address: string): int {
  const page: int = Math.trunc(parseInt(address.slice(0, -3), 16));
  return 0 + page;
}

/** The pages that can be written to and are there, or only those that no other process has. */
function survey(onlyOwn: boolean, visit: (page: int) => void): void {
  if (P.$bytesInPage() !== PAGE) return;
  const fd = openSync("/proc/self/pagemap", 0);
  const words = new Uint8Array(1 << 18);
  const lines = readFileSync("/proc/self/smaps", "utf8").split("\n");
  for (let at = 0; at < lines.length; at++) {
    if (!lines[at].includes(" rw-p ")) continue;
    const [from, to] = lines[at].slice(0, lines[at].indexOf(" ")).split("-").map<int>(pageAt);
    let left = 0;
    for (const line of lines.slice(at, at + 12)) if (line.startsWith(onlyOwn ? "Private_" : "Rss")) left += parseInt(line.split(":")[1]) / 4;
    for (let page = from, last = from; page < to && (left > 8 || (left > 0 && page - last < 1 << 18)); ) {
      const count = readSync(fd, words, 0, Math.min(words.length, (to - page) * 8), page * 8) >> 3;
      if (count === 0) break;
      for (let i = 0; i < count; i++, page++) {
        if ((words[i * 8 + 7] & (onlyOwn ? 0xa1 : 0x80)) !== (onlyOwn ? 0x81 : 0x80)) continue;
        left--;
        last = page;
        visit(page);
      }
    }
  }
  closeSync(fd);
}

/** What a copy of the process has written to: the first and the count of each run of pages. */
export function pagesWritten(): int[] {
  const runs: int[] = [];
  survey(true, page => {
    if (runs.length > 0 && runs[runs.length - 2] + runs[runs.length - 1] === page) runs[runs.length - 1]++;
    else runs.push(page, 1);
  });
  return runs;
}

/** For another copy, which is about to do the like and has the time now. */
export function prepareToWrite(first: int, count: int): void {
  C.$bringIn(first * PAGE, count * PAGE, 23);
}

/** A large page takes a tenth of the time of the small ones. */
export function prepareToBeCopied(): void {
  let start = 0, count = 0;
  survey(false, page => {
    if (page >= start + LARGE) count = 0;
    start = page - (page % LARGE);
    if (++count === LARGE / 8) C.$join(start * PAGE, LARGE * PAGE, 25);
  });
}
