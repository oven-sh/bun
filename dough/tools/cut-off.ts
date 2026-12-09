// See "use tool" in LANGUAGE.md. fix-address.ts has noted where.
import { closeSync, fchmodSync, fstatSync, openSync, readSync, renameSync, rmSync, writeSync } from "node:fs";

function bytesOf(fd: number, at: number, count: number): Buffer {
  const bytes = Buffer.alloc(count);
  readSync(fd, bytes, 0, count, at);
  return bytes;
}

const number = (of: Buffer, at: number): number => Number(of.readBigUInt64LE(at)), put = (of: Buffer, at: number, to: number): number => of.writeBigUInt64LE(BigInt(to), at);
const startsOf = (table: Buffer, size: number): number[] => Array.from({ length: table.length / size }, (_, i) => size * i);

/** So many bytes before that place in the file go. It stays in step with the pieces in which files are mapped. */
type Gap = { before: number; size: number };

function* tools(rows: Buffer, sections: Buffer): Generator<Gap> {
  for (const cut of startsOf(rows, 56).filter(row => row > 0 && rows.readUInt32LE(row) === 1 && number(rows, row + 24) > number(rows, row + 16))) {
    const isShared = rows.readUInt32LE(cut + 56) === 0x6fb00010;
    const kept = number(rows, cut + 24) - number(rows, cut + 16), size = isShared ? number(rows, cut + 64) - number(rows, cut + 8) : number(rows, cut + 32);
    if (isShared) rows.writeUInt32LE(1, cut + 56);
    for (const at of [32, 40]) put(rows, cut + at, kept);
    if (rows.readUInt32LE(cut + 4) === 5) for (const row of startsOf(sections, 64)) if ((sections[row + 8] & 4) !== 0) put(sections, row + 32, kept);
    yield { before: number(rows, cut + 8) + size, size: (size - kept) & -65536 };
  }
}

/** What the executable carries begins at `at`, behind the variables that are zero at first. The row that says where the rows are makes room for one more. */
function* zeros(fd: number, head: Buffer, rows: Buffer, at: number): Generator<Gap> {
  const data = startsOf(rows, 56).findLast(row => rows.readUInt32LE(row) === 1)!, from = number(rows, data + 8), to = at & -65536;
  const before = bytesOf(fd, from, Math.max(to - from, 0)), kept = before.findLastIndex(byte => byte !== 0) + 1, size = (before.length - kept) & -65536;
  if (size === 0 || rows.readUInt32LE(0) !== 6 || head.readUInt16LE(16) !== 2) return;
  const stamp = number(rows, 24) === number(rows, 16) ? null : rows.readBigUInt64LE(24), added = Buffer.from(rows.subarray(data, data + 56));
  for (const it of [8, 16, 24]) put(added, it, number(added, it) + before.length);
  for (const it of [32, 40]) put(added, it, number(added, it) - before.length);
  put(rows, data + 32, kept), put(rows, data + 40, before.length);
  rows.copyWithin(0, 56, data + 56), added.copy(rows, data);
  if (stamp !== null) rows.writeBigUInt64LE(stamp, 24);
  yield { before: to, size };
}

/** By so much, what comes last has moved. The file is a new one: to shorten one that is being written out means to wait for the disk. */
export function cutOff(executable: string, hasNoUseForTools = true, carriesAt = 0, beforeChange = (): void => {}): number {
  const fd = openSync(executable, "r"), { size, mode, nlink } = fstatSync(fd);
  const head = bytesOf(fd, 0, 64), rows = bytesOf(fd, number(head, 32), 56 * head.readUInt16LE(56)), sections = bytesOf(fd, number(head, 40), 64 * head.readUInt16LE(60));
  const gaps = [...(hasNoUseForTools ? tools(rows, sections) : []), ...zeros(fd, head, rows, carriesAt)];
  const moved = (at: number): number => gaps.reduce((to, gap) => (at >= gap.before ? to - gap.size : to), at);
  if (gaps.length === 0 && nlink === 1) return closeSync(fd), 0;
  for (const row of startsOf(rows, 56)) put(rows, row + 8, moved(number(rows, row + 8)));
  for (const row of startsOf(sections, 64)) put(sections, row + 24, moved(number(sections, row + 24)));
  put(head, 40, moved(number(head, 40)));
  const made = executable + "." + process.pid, out = openSync(made, "wx"), piece = Buffer.alloc(2 ** 16);
  try {
    let at = 0;
    for (const gap of [...gaps, { before: size, size: 0 }]) {
      for (const end = gap.before - gap.size; at < end; ) at += writeSync(out, piece, 0, readSync(fd, piece, 0, Math.min(piece.length, end - at), at));
      at = gap.before;
    }
    for (const [bytes, place] of [[head, 0], [rows, number(head, 32)], [sections, number(head, 40)]] as const) writeSync(out, bytes, 0, bytes.length, place);
    fchmodSync(out, mode & 0o7777);
    beforeChange();
    rmSync(executable);
    renameSync(made, executable);
  } finally {
    for (const each of [fd, out]) closeSync(each);
    rmSync(made, { force: true });
  }
  return size - moved(size);
}

if (import.meta.main) console.log(cutOff(process.argv[2]));
