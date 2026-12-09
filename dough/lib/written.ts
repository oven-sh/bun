import * as C from "./calls.ts";
import { $look } from "./heap.ts";
import * as P from "./primitives.ts";

const MARK = 0x7365676150646165n;
/** Two marks, by which tools/written-pages.ts finds it in the file. Then the hashes of names, each with where its stretches of pages are. */
const written = new BigUint64Array(8192);
const FILLS_MUCH = 1n << 15n;
const RUNS_PROGRAM = 1n << 14n;
const NEEDS_TABLES = 1n << 13n;
let isFilled = false;
let brought: u64 = 0n;

export function $makeRoomForPages(isWanted: boolean): void {
  written.fill(isWanted ? 1n : 0n);
  if (isWanted) written[0] = written[1] = MARK;
  isFilled = isWanted;
  brought = 0n;
}

/** Two other marks, the place of `here` in a context, and stretches that count from its beginning */
const byCopies = new BigUint64Array(64);
const here: Inline<Uint8Array, 8> = new Uint8Array(8);

export function $makeRoomInPattern(): void {
  byCopies.fill(1n << 12n);
  byCopies[0] = byCopies[1] = MARK + 1n;
  byCopies[2] = P.$addressOf(here) & 0xfffffffffn;
}

/** A page that is read before it is written has all running threads interrupted. */
export function $bringInAsCopy(): void {
  const context = int((P.$addressOf(here) - byCopies[2]) & 0xffffffffffffn);
  for (let at = 3; at < 64; at++) for (let left = int(byCopies[at] & 4095n); left > 0; left--) P.$touch(context + (int((byCopies[at] >> 12n) & 0xffffffn) + left - 1) * 4096);
}

/** Short blocks are going to be needed by the megabyte. */
export function expectIsolates(): void {
  P.$beginLarge(true);
}

/** If it runs for a while, no more of the executable is mapped than is used. */
export function sparePages(afterMs: u8): void {
  P.$sparePages(afterMs);
}

/** What usual runs of that name go on to write is quicker to get together than page by page. */
export function bringInPages(name: string): void {
  if (!isFilled) return;
  let hash: u32 = 1;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) >>> 0;
  for (let i = 2; i < 64 && written[i] > 1n; i++) {
    if (written[i] >> 32n !== u64(hash) || ((brought >> u64(i)) & 1n) !== 0n) continue;
    brought |= wrapU64(1n << u64(i));
    if ((written[i] & FILLS_MUCH) !== 0n) P.$beginLarge(false);
    if ((written[i] & NEEDS_TABLES) !== 0n) $look();
    if ((written[i] & RUNS_PROGRAM) !== 0n) bringInPages("");
    for (let at = int((written[i] >> 16n) & 8191n); at < int(written[i] & 8191n); at++) {
      const from = int((written[at] >> 12n) & 0x7ffffffffn) * 4096, ahead = from % P.$bytesInPage();
      let left = int(written[at] & 4095n) * 4096;
      while (left > 0 && left <= 12288 && P.$touch(from + left - 4096)) left -= 4096;
      if (left > 0) C.$bringIn(from - ahead, ahead + left, 23);
    }
  }
}
