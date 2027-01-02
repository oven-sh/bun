// Nine tenths of an executable are pages of Bun, so dist/ only has the rest, behind a line that lists the pieces.

import { closeSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { TARGET } from "./home";

const PAGE = 4096;
/** The kernel caches a new file in pieces as large as the writes, and a process that touches one gets all of it. */
const MOST_PER_WRITE = 1 << 15;
/** Without an offset in Bun, it is what comes next in the stored file. */
type Piece = { size: number; offset?: number };

function segmentsOf(elf: Buffer) {
  const headers = Array.from({ length: elf.readUInt16LE(56) }, (_, n) => elf.subarray(elf.readUIntLE(32, 6) + 56 * n));
  return headers
    .filter(header => header.readUInt32LE(0) === 1)
    .map(header => ({
      offset: header.readUIntLE(8, 6),
      address: header.readUIntLE(16, 6),
      size: header.readUIntLE(32, 6),
    }));
}

/** Replaces an executable that was made from TARGET with what `restore` needs. */
export function store(file: string) {
  const [bytes, bun] = [readFileSync(file), readFileSync(TARGET)];
  const [own, others] = [bytes, bun].map(segmentsOf);
  function offsetInBun(at: number, page: Buffer) {
    const segment = own.find(s => s.offset <= at && at < s.offset + s.size);
    const address = segment ? segment.address + at - segment.offset : -1;
    const other = others.find(s => s.address <= address && address < s.address + s.size);
    const offset = other ? other.offset + address - other.address : at;
    return page.equals(bun.subarray(offset, offset + page.length)) ? offset : undefined;
  }
  const [pieces, pages]: [Piece[], Buffer[]] = [[], []];
  for (let at = 0; at < bytes.length; at += PAGE) {
    const page = bytes.subarray(at, at + PAGE);
    const [offset, last] = [offsetInBun(at, page), pieces.at(-1)];
    if (offset === undefined) pages.push(page);
    if (last && offset === (last.offset === undefined ? undefined : last.offset + last.size)) last.size += page.length;
    else pieces.push({ size: page.length, offset });
  }
  rmSync(file);
  writeFileSync(file, Buffer.concat([Buffer.from(JSON.stringify(pieces) + "\n"), ...pages]));
}

export function restore(stored: string, file: string) {
  const [own, bun, out] = [openSync(stored, "r"), openSync(TARGET, "r"), openSync(file, "w", 0o755)];
  try {
    const buffer = Buffer.allocUnsafe(1 << 18);
    let next = buffer.subarray(0, readSync(own, buffer)).indexOf("\n") + 1;
    for (const { size, offset } of JSON.parse(buffer.toString("latin1", 0, next)) as Piece[]) {
      for (let at = offset ?? next, end = at + size; at < end;) {
        const count = readSync(offset === undefined ? own : bun, buffer, 0, Math.min(MOST_PER_WRITE, end - at), at);
        if (!count) throw new Error(`${stored} is incomplete`);
        writeFileSync(out, buffer.subarray(0, count));
        at += count;
      }
      if (offset === undefined) next += size;
    }
  } finally {
    for (const fd of [own, bun, out]) closeSync(fd);
  }
}
