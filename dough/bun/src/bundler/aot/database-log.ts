"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, isSame, kept, startsWithText } from "../../../rust/bytes.ts";
import { orNull } from "../../../rust/core.ts";
import { divCeil, isPowerOfTwo } from "../../../rust/integers.ts";
import { piecesOf, swapped32 } from "../../../rust/rare.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { letters, load32 } from "dough";
import { fdCwd } from "../../bun-core/util.ts";
import { ThrownSysErrorError } from "../../sys/error.ts";
import { File } from "../../sys/file.ts";

const HEADER_LENGTH: usize = 32;
const FRAME_HEADER_LENGTH: usize = 24;

class Checksum implements Value {
  constructor(
    public sums: [u32, u32],
    public isBigEndian: boolean,
  ) {}

  add(this: Pinned<Checksum>, bytes: Bytes): void {
    const count = Math.trunc(bytes.length / 4);
    const units = piecesOf(bytes, 0, count, 4);
    const count2 = Math.trunc(count / 2);
    const sums = this.sums;
    let first: u32 = sums[0];
    let second: u32 = sums[1];
    for (let i = 0; i < count2; i++) {
      const x = [units[i * 2], units[i * 2 + 1]];
      const even = kept(x[0]);
      const odd = kept(x[1]);
      const word = kept(even);
      first = (((first + (this.isBigEndian ? swapped32(load32(word, 0)) : load32(word, 0))) >>> 0) + second) >>> 0;
      const word2 = kept(odd);
      second = (((second + (this.isBigEndian ? swapped32(load32(word2, 0)) : load32(word2, 0))) >>> 0) + first) >>> 0;
    }
    this.sums = [first, second];
  }

  isAt(this: Pinned<Checksum>, bytes: Bytes, at: usize): boolean {
    return readWord(bytes, at) === this.sums[0] && readWord(bytes, at + 4) === this.sums[1];
  }
}

function readWord(bytes: Bytes, at: usize): u32 | null {
  "use inline";
  if (at > bytes.length) return null;
  if (bytes.length - at < 4) return null;
  const word = bytes.subarray(at, at + 4);
  return swapped32(load32(word, 0));
}

/** The database `contents`, the file at `path`, with what its log has committed. Returns `null` for any other file, and where the log holds nothing. */
export function readDatabaseWithLog(path: Bytes, contents: Bytes): Pinned<Buf> | null {
  const isInWriteAheadMode = startsWithText(contents, "SQLite format 3\u0000") && 19 < contents.length && contents[19] === 2;
  if (!isInWriteAheadMode) return null;
  const log: Pinned<Buf> | null = orNull(() => File.readFromFd(fdCwd(), concat(path, letters("-wal")).bytes()), ThrownSysErrorError);
  if (log === null) return null;
  return applyLog(contents, log.bytes());
}

/** What a checkpoint would write. */
function applyLog(database: Bytes, log: Bytes): Pinned<Buf> | null {
  const magic = readWord(log, 0);
  if (magic === null) return null;
  const pageSize = readWord(log, 8);
  if (pageSize === null) return null;
  if ((magic & 0xfffffffe) >>> 0 !== 0x377f0682 || !isPowerOfTwo(pageSize) || !(pageSize >= 0x200 && pageSize <= 0x10000)) return null;
  if (!(16 <= 24 && 24 <= log.length)) return null;
  const salts = log.subarray(16, 24);
  const checksum = pinned(new Checksum([0, 0], (magic & 1) !== 0));
  checksum.add(log.subarray(0, 24));
  if (!checksum.isAt(log, 24)) return null;
  const frames = pinned(new Vec<[usize, Bytes]>());
  let committed: [usize, usize] | null = null;
  if (HEADER_LENGTH > log.length) return null;
  const written = log.subarray(HEADER_LENGTH);
  const size = FRAME_HEADER_LENGTH + pageSize;
  const count = Math.trunc(written.length / size);
  for (let i = 0; i < count; i++) {
    const frame = written.subarray(i * size, i * size + size);
    const header = frame.subarray(0, FRAME_HEADER_LENGTH);
    const page = frame.subarray(FRAME_HEADER_LENGTH);
    checksum.add(header.subarray(0, 8));
    checksum.add(page);
    // What an earlier use of the log has left.
    if (!isSame(header.subarray(8, 16), salts) || !checksum.isAt(header, 16)) break;
    const word = readWord(header, 0);
    if (word === null) return null;
    frames.push([word, page]);
    const pageCount = readWord(header, 4);
    if (pageCount === null) return null;
    if (pageCount !== 0) committed = [frames.length, pageCount];
  }
  if (committed === null) return null;
  const [frameCount, pageCount] = committed;
  // Each page was there or is in the log. A count past them is no commit of this database.
  if (pageCount > divCeil(database.length, pageSize) + frameCount) return null;
  const database2 = pinned(Buf.of(database));
  database2.resize(pageCount * pageSize, 0);
  for (let i = 0; i < frameCount; i++) {
    const [number, page] = frames.room[i];
    if (number < 1) return null;
    const start = (number - 1) * pageSize;
    // A later commit may have made the database smaller.
    const to = start + pageSize;
    if (start <= to && to <= database2.length) {
      const place = database2.room.subarray(start, to);
      place.set(page);
    }
  }
  return database2;
}
