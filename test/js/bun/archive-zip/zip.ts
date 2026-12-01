// A writer that writes whatever it is told, and a reader that takes nothing but the simplest archive. Neither uses Bun's.
import { join } from "node:path";
import { crc32, deflateRawSync, inflateRawSync, zstdCompressSync, zstdDecompressSync } from "node:zlib";

export const u16 = (value: number) => Buffer.from(new Uint16Array([value]).buffer);
export const u32 = (value: number) => Buffer.from(new Uint32Array([value]).buffer);
export const u64 = (value: number) => Buffer.from(new BigUint64Array([BigInt(value)]).buffer);
export const field = (id: number, ...body: Buffer[]) =>
  Buffer.concat([u16(id), u16(Buffer.concat(body).length), ...body]);

export function noise(length: number, seed = 1) {
  const bytes = Buffer.alloc(length);
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    bytes[i] = seed >> 16;
  }
  return bytes;
}

/** Quick to make at any length, about a tenth of it when compressed, and nowhere the same. */
export function counting(length: number) {
  const words = new Uint32Array(Math.ceil(length / 64) * 16);
  for (let i = 0; i < words.length; i += 16) words[i] = Math.imul(i, 2654435761);
  return Buffer.from(words.buffer, 0, length);
}

interface Fields {
  name: string | Buffer;
  flags: number;
  method: number;
  crc32: number;
  size: number;
  compressedSize: number;
  extra: Buffer;
}
export interface Raw extends Partial<Fields> {
  name: string | Buffer;
  data?: string | Buffer;
  /** In the place of what `method` makes of `data`. */
  compressed?: Buffer;
  /** `st_mode`. With `host` 0, the attributes of DOS. */
  mode?: number;
  host?: number;
  time?: number;
  date?: number;
  comment?: string | Buffer;
  /** What the local header says otherwise. */
  local?: Partial<Fields>;
  offset?: number;
  /** What follows the data. */
  behind?: Buffer;
}

export function build(entries: Raw[], comment: string | Buffer = "") {
  const front: Buffer[] = [];
  const directory: Buffer[] = [];
  let position = 0;
  for (const entry of entries) {
    const { method = 0, host = 3, mode = host ? 0o100644 : 0, time = 0, date = 0x21 } = entry;
    const data = Buffer.from(entry.data ?? "");
    const compressed =
      entry.compressed ?? (method === 8 ? deflateRawSync(data) : method === 93 ? zstdCompressSync(data) : data);
    const central: Fields = {
      flags: 0x800,
      method,
      crc32: crc32(data),
      size: data.length,
      compressedSize: compressed.length,
      extra: Buffer.alloc(0),
      ...entry,
    };
    const header = (signature: number, length: number, shared: number, it: Fields) => {
      const name = Buffer.from(it.name);
      const fixed = new DataView(new ArrayBuffer(length));
      fixed.setUint32(0, signature, true);
      [20, it.flags, it.method, time, date].forEach((value, i) => fixed.setUint16(shared + i * 2, value, true));
      [it.crc32, it.compressedSize, it.size].forEach((value, i) => fixed.setUint32(shared + 10 + i * 4, value, true));
      [name.length, it.extra.length].forEach((value, i) => fixed.setUint16(shared + 22 + i * 2, value, true));
      return Buffer.concat([new Uint8Array(fixed.buffer), name, it.extra]);
    };
    const entryComment = Buffer.from(entry.comment ?? "");
    const listed = header(0x02014b50, 46, 6, central);
    listed.writeUInt16LE((host << 8) | 20, 4);
    listed.writeUInt16LE(entryComment.length, 32);
    listed.writeUInt32LE((host ? mode << 16 : mode) >>> 0, 38);
    listed.writeUInt32LE(entry.offset ?? position, 42);
    directory.push(listed, entryComment);
    for (const part of [header(0x04034b50, 30, 4, { ...central, ...entry.local }), compressed, entry.behind]) {
      if (part) front.push(part);
      position += part?.length ?? 0;
    }
  }
  return Buffer.concat([
    ...front,
    ...directory,
    u32(0x06054b50),
    ...[0, 0, entries.length, entries.length].map(u16),
    u32(Buffer.concat(directory).length),
    u32(position),
    u16(Buffer.byteLength(comment)),
    Buffer.from(comment),
  ]);
}

/** An archive that counts the `start` bytes in front of it. */
export function archiveAt(start: number) {
  const bytes = build([{ name: "inner", offset: start }]);
  bytes.writeUInt32LE(bytes.readUInt32LE(bytes.length - 6) + start, bytes.length - 6);
  return bytes;
}

export interface Parsed {
  name: string;
  data: Buffer;
  method: number;
  flags: number;
  version: number;
  /** `st_mode` */
  mode: number;
  /** The MS-DOS date and time, as if they were UTC. */
  dos: string;
  extra: Buffer;
  localExtra: Buffer;
  comment: string;
  dataOffset: number;
  compressedSize: number;
}

/** Throws unless both headers agree, and, without `gaps`, the entries lie one behind the other. */
export function parse(archive: Uint8Array, { gaps = false, base = 0 } = {}): Parsed[] {
  const bytes = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  const check = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`not a simple archive: ${what}`);
  };
  const end = bytes.lastIndexOf(u32(0x06054b50));
  check(end !== -1 && end + 22 + bytes.readUInt16LE(end + 20) === bytes.length, "end record");
  const directory = bytes.readUInt32LE(end + 16) - base;
  check(directory + bytes.readUInt32LE(end + 12) === end, "place of the directory");

  const entries: Parsed[] = [];
  let next = 0;
  for (let at = directory; at < end; ) {
    check(bytes.readUInt32LE(at) === 0x02014b50, "central header");
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map(offset => bytes.readUInt16LE(at + offset));
    const [crc, compressedSize, size] = [16, 20, 24].map(offset => bytes.readUInt32LE(at + offset));
    const [flags, method, time, date] = [8, 10, 12, 14].map(offset => bytes.readUInt16LE(at + offset));
    const name = bytes.subarray(at + 46, at + 46 + nameLength);
    const local = bytes.readUInt32LE(at + 42) - base;
    check(gaps || local === next, `place of ${name}`);
    check(bytes.readUInt32LE(local) === 0x04034b50, `local header of ${name}`);
    check(bytes.subarray(local + 4, local + 14).equals(bytes.subarray(at + 6, at + 16)), `fields of ${name}`);
    check(bytes.subarray(local + 30, local + 30 + bytes.readUInt16LE(local + 26)).equals(name), `name of ${name}`);
    const dataOffset = local + 30 + nameLength + bytes.readUInt16LE(local + 28);
    next = dataOffset + compressedSize;
    const sizes = bytes.subarray(at + 16, at + 28);
    if (flags & 8) {
      check(bytes.subarray(next, next + 16).equals(Buffer.concat([u32(0x08074b50), sizes])), `descriptor of ${name}`);
      next += 16;
    }
    const inLocal = bytes.subarray(local + 14, local + 26);
    check(inLocal.equals(sizes) || (!!(flags & 8) && inLocal.equals(Buffer.alloc(12))), `sizes of ${name}`);

    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
    const data = method === 8 ? inflateRawSync(compressed) : method === 93 ? zstdDecompressSync(compressed) : compressed;
    check(method === 9 || (data.length === size && crc32(data) === crc), `contents of ${name}`);
    const variable = at + 46 + nameLength;
    entries.push({
      name: name.toString(),
      data,
      method,
      flags,
      version: bytes.readUInt16LE(at + 6),
      mode: bytes.readUInt32LE(at + 38) >>> 16,
      dos: new Date(
        Date.UTC(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2),
      ).toISOString(),
      extra: bytes.subarray(variable, variable + extraLength),
      localExtra: bytes.subarray(local + 30 + nameLength, dataOffset),
      comment: bytes.toString("utf8", variable + extraLength, variable + extraLength + commentLength),
      dataOffset,
      compressedSize,
    });
    at = variable + extraLength + commentLength;
  }
  check(gaps || next === directory, "end of the last entry");
  check(entries.length === bytes.readUInt16LE(end + 10), "count");
  return entries;
}

export const contentsOf = (entries: Parsed[]) => Object.fromEntries(entries.map(it => [it.name, it.data.toString()]));

/** What each archive in made-by-others.tar.gz was made of, along with `dir/` (0o750) and `link` to `hello.txt` if the tool can. */
export const tree: Record<string, [data: Buffer, mode: number]> = {
  "hello.txt": [Buffer.alloc(14 * 20, "Hello, World!\n"), 0o644],
  "empty.txt": [Buffer.alloc(0), 0o600],
  "bin/run.sh": [Buffer.from("#!/bin/sh\necho hi\n"), 0o755],
  "nested/deep/data.bin": [noise(100, 1), 0o640],
  "ünï/名前.txt": [Buffer.from("こんにちは\n"), 0o644],
  // Too far apart for DEFLATE, and not for Deflate64.
  "far.bin": [Buffer.concat([noise(300, 2), Buffer.alloc(40000), noise(300, 2)]), 0o644],
};
/** 2024-03-05T10:20:31Z, with TZ=UTC. */
export const treeModified = 1709634031000;

// Info-ZIP 3.0, 7-Zip 23.01, libarchive 3.7.2, CMake 3.28, OpenJDK 21, Python 3.14, Go 1.22, Node.js 26.13, minizip,
// libzip by way of PHP, IO::Compress::Zip, and from npm adm-zip, archiver, fflate, jszip, yazl and @zip.js/zip.js.
export async function madeByOthers() {
  const files = await new Bun.Archive(await Bun.file(join(import.meta.dir, "made-by-others.tar.gz")).bytes()).files();
  return await Promise.all(
    [...files].map(async ([name, file]) => ({
      name,
      bytes: Buffer.from(await file.arrayBuffer()),
      hasModes: !/^(fflate|jar|minizip|zip\.js)/.test(name),
      hasDirectory: !/^(fflate|minizip|perl)/.test(name),
      hasLink: /^(7zip|archiver|bsdtar|cmake|go|infozip(?!-pipe|-descriptors)|node|prefix)/.test(name),
      hasPreciseTime: !/^(adm-zip|archiver|fflate|infozip-no-extras|jar|jszip|libzip|minizip|python)/.test(name),
    })),
  );
}
