// A writer that writes whatever it is told, and a reader that takes nothing but the simplest archive. Neither uses Bun's.
import { createCipheriv, createHmac, pbkdf2Sync } from "node:crypto";
import { closeSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { crc32, deflateRawSync, deflateSync, inflateRawSync, zstdCompressSync, zstdDecompressSync } from "node:zlib";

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
  /** In the place of what `mode` and `host` make. */
  attributes?: number;
  disk?: number;
  time?: number;
  date?: number;
  /** In seconds since 1970. */
  modified?: number;
  comment?: string | Buffer;
  /** What the local header says otherwise. */
  local?: Partial<Fields>;
  offset?: number;
  /** What follows the data. */
  behind?: Buffer;
}

const compress = ({ method, compressed, data = "" }: Raw) =>
  compressed ?? (method === 8 ? deflateRawSync(data) : method === 93 ? zstdCompressSync(data) : Buffer.from(data));

/** APPNOTE.TXT 6.1. The header ends with `check`. */
export function zipCrypto(password: string | Buffer, entry: Raw, check = crc32(entry.data ?? "") >>> 24): Raw {
  const table = Array.from({ length: 256 }, (_, byte) => ~crc32(Buffer.of(byte), 0xffffffff));
  let [first, second, third] = [0x12345678, 0x23456789, 0x34567890];
  const update = (byte: number) => {
    first = table[(first ^ byte) & 0xff] ^ (first >>> 8);
    second = (Math.imul(second + (first & 0xff), 134775813) + 1) | 0;
    third = table[(third ^ (second >>> 24)) & 0xff] ^ (third >>> 8);
  };
  Buffer.from(password).forEach(update);
  const compressed = Buffer.concat([noise(11), Buffer.of(check), compress(entry)]);
  for (let i = 0; i < compressed.length; i++) {
    const low = (third & 0xffff) | 2;
    update(compressed[i]);
    compressed[i] ^= Math.imul(low, low ^ 1) >>> 8;
  }
  return { ...entry, flags: (entry.flags ?? 0x800) | 1, compressed };
}

export const aesField = (version: number, strength: number, method: number) =>
  field(0x9901, u16(version), Buffer.from("AE"), Buffer.of(strength), u16(method));

/** https://www.winzip.com/en/support/aes-encryption/ */
export function winZipAes(password: string | Buffer, entry: Raw, { version = 2, strength = 3 } = {}): Raw {
  const length = 8 + 8 * strength;
  const salt = noise(length / 2);
  const keys = pbkdf2Sync(password, salt, 1000, 2 * length + 2, "sha1");
  const plain = compress(entry);
  const counters = new Uint32Array(Math.ceil(plain.length / 16) * 4);
  for (let i = 0; i < counters.length; i += 4) counters[i] = i / 4 + 1;
  const stream = createCipheriv(`aes-${length * 8}-ecb`, keys.subarray(0, length), null).update(counters);
  const encrypted = stream.subarray(0, plain.length);
  for (let i = 0; i < plain.length; i++) encrypted[i] ^= plain[i];
  const code = createHmac("sha1", keys.subarray(length, -2)).update(encrypted).digest().subarray(0, 10);
  return {
    ...(version === 2 && { crc32: 0 }),
    ...entry,
    flags: (entry.flags ?? 0x800) | 1,
    method: 99,
    extra: Buffer.concat([entry.extra ?? Buffer.of(), aesField(version, strength, entry.method ?? 0)]),
    compressed: Buffer.concat([salt, keys.subarray(-2), encrypted, code]),
  };
}

export function build(entries: Raw[], comment: string | Buffer = "") {
  const front: Buffer[] = [];
  const directory: Buffer[] = [];
  let position = 0;
  for (const entry of entries) {
    const { method = 0, host = 3, mode = host ? 0o100644 : 0, time = 0, date = 0x21 } = entry;
    const data = Buffer.from(entry.data ?? "");
    const compressed = compress(entry);
    const central: Fields = {
      flags: 0x800,
      method,
      crc32: crc32(data),
      size: data.length,
      compressedSize: compressed.length,
      extra: entry.modified === undefined ? Buffer.alloc(0) : field(0x5455, Buffer.of(1), u32(entry.modified)),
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
    listed.writeUInt16LE(entry.disk ?? 0, 34);
    listed.writeUInt32LE(entry.attributes ?? (host ? mode << 16 : mode) >>> 0, 38);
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

/** The names, modes, times and data of `entries` in a tarball. */
export function buildTar(entries: Raw[]) {
  const member = (type: string, mode: number, modified: number, data: Buffer) => {
    const header = Buffer.alloc(512);
    header.write("in the pax header");
    header.write(mode.toString(8).padStart(7, "0"), 100);
    header.write(data.length.toString(8).padStart(11, "0"), 124);
    // Base 256, which has a sign.
    header.writeInt32BE(modified < 0 ? -1 : -(2 ** 31), 136);
    header.writeBigInt64BE(BigInt(modified), 140);
    header.write(type, 156);
    header.write("ustar\x0000", 257);
    header.fill(" ", 148, 156);
    const sum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(sum.toString(8).padStart(6, "0") + "\0", 148);
    return [header, data, Buffer.alloc(-data.length & 511)];
  };
  const record = (key: string, value: string | Buffer) => {
    const rest = Buffer.concat([Buffer.from(` ${key}=`), Buffer.from(value), Buffer.from("\n")]);
    const digits = String(rest.length + String(rest.length).length).length;
    return Buffer.concat([Buffer.from(String(rest.length + digits)), rest]);
  };
  const members = entries.flatMap(({ name, data = "", mode = 0o100644, modified = 0 }) => {
    const type = { [0o120000]: "2", [0o040000]: "5" }[mode & 0o170000] ?? (String(name).endsWith("/") ? "5" : "0");
    const records = [record("path", name), ...(type === "2" ? [record("linkpath", data)] : [])];
    return [
      ...member("x", 0o644, 0, Buffer.concat(records)),
      ...member(type, mode & 0o7777, modified, Buffer.from(type === "0" ? data : "")),
    ];
  });
  return Buffer.concat([...members, Buffer.alloc(1024)]);
}

/** An archive that counts the `start` bytes in front of it. */
export function archiveAt(start: number) {
  const bytes = build([{ name: "inner", offset: start }]);
  bytes.writeUInt32LE(bytes.readUInt32LE(bytes.length - 6) + start, bytes.length - 6);
  return bytes;
}

/** With another directory, at the same place unless something is put `between`. */
export function relisted(
  archive: Buffer,
  change: (directory: Buffer) => Buffer[],
  { count = 0, length = 0, between = Buffer.alloc(0) as Buffer } = {},
) {
  const end = Buffer.from(archive.subarray(-22));
  const start = end.readUInt32LE(16);
  const directory = Buffer.concat(change(archive.subarray(start, -22)));
  for (const at of [8, 10]) end.writeUInt16LE(end.readUInt16LE(at) + count, at);
  end.writeUInt32LE(directory.length + length, 12);
  end.writeUInt32LE(start + between.length, 16);
  return Buffer.concat([archive.subarray(0, start), between, directory, end]);
}

/** With every number cut to 32 bits, as by macOS. A string is a file that has its name in it, and a number is a hole of that length. */
export function writeWithoutZip64(
  path: string,
  files: (string | number | [name: string, start: Buffer, length: number, size: number, crc32: number])[],
) {
  const wrap = 2 ** 32;
  const fd = openSync(path, "w");
  const directory: Buffer[] = [];
  let at = 0;
  for (let file of files) {
    if (typeof file === "number") file = [`hole ${directory.length}`, Buffer.of(), file, file, 0];
    if (typeof file === "string")
      file = [file, deflateRawSync(file), deflateRawSync(file).length, file.length, crc32(file)];
    const [name, compressed, length, size, sum] = file;
    const sizes = { crc32: sum, size: size % wrap, compressedSize: length % wrap };
    const local = { crc32: 0, size: 0, compressedSize: 0 };
    const one = build([{ name, compressed, method: 8, flags: 8, ...sizes, local, offset: at % wrap }]);
    const start = 30 + name.length;
    writeSync(fd, one, 0, start + compressed.length, at);
    writeSync(fd, Buffer.concat([0x08074b50, sum, length % wrap, size % wrap].map(u32)), 0, 16, at + start + length);
    directory.push(one.subarray(start + compressed.length, -22));
    at += start + length + 16;
  }
  const listed = Buffer.concat(directory);
  const numbers = [u32(0), u16(files.length), u16(files.length), u32(listed.length), u32(at % wrap), u16(0)];
  const rest = Buffer.concat([listed, u32(0x06054b50), ...numbers]);
  writeSync(fd, rest, 0, rest.length, at);
  closeSync(fd);
}

export const unicodePath = (name: string | Buffer, path: string | Buffer) =>
  field(0x7075, Buffer.of(1), u32(crc32(name)), Buffer.from(path));

/** Who writes it, the archive, and its files. */
export function peculiarities(): [string, Buffer, Record<string, string>][] {
  const hex = (digits: string) => Buffer.from(digits, "hex");
  const data = "some text, some text, some text";
  const descriptor = Buffer.concat([u32(0x08074b50), u32(crc32(data)), u32(deflateRawSync(data).length), u32(31)]);
  const streamed = (local: Partial<Fields>): Raw => ({
    name: "a",
    data,
    method: 8,
    flags: 8,
    local: { crc32: 0, size: 0, compressedSize: 0, ...local },
    behind: descriptor,
  });
  const unknown = { size: 0xffffffff, compressedSize: 0xffffffff };
  const nothing = { method: 8, flags: 8, compressed: Buffer.alloc(0) };
  const [table, tableInShiftJIS] = ["表.txt", hex("955c2e747874")];
  const two = build([
    { name: "a", data },
    { name: "b", data: "b" },
  ]);
  const one = (entry: Raw, name = String(entry.name)) =>
    [build([entry]), { [name]: String(entry.data ?? "") }] as const;
  const respelled = (name: string, local: Partial<Fields>, rest?: Partial<Raw>) =>
    one({ name, data, local: { flags: 0, ...local }, ...rest });

  return [
    [
      "Ant, given a file twice",
      relisted(two, it => [it.subarray(0, 47), it, it.subarray(0, 47)], { count: 2 }),
      { b: "b", a: data },
    ],
    ["PKZIP, signing", relisted(two, it => [it, u32(0x05054b50), u16(100), noise(100)]), { a: data, b: "b" }],
    ["Adobe Animate", relisted(two, it => [it], { length: 63 }), { a: data, b: "b" }],
    [
      "SQLite, deleting",
      relisted(two, it => [it.subarray(47)], { count: -1, between: two.subarray(-116) }),
      { b: "b" },
    ],
    ["Adobe AIR", ...one({ name: "a", data, crc32: 0, local: { crc32: crc32(data) } })],
    ["zip, with a file that grows", ...one(streamed({ size: 5 }))],
    ["zip, with a file that is shorter than it says", ...one(streamed({ size: 4096 }))],
    ["a writer that expects to gain nothing", ...one(streamed({ size: 31, compressedSize: 31 }))],
    ["Commons Compress, compressing it again", ...one(streamed({ size: 31, compressedSize: 5 }))],
    ["SharpZipLib 1.3", ...one(streamed({ ...unknown, extra: field(1, Buffer.alloc(16, 0xff)) }))],
    ["ArchiveStream", ...one(streamed({ ...unknown, extra: Buffer.concat([u16(1), Buffer.alloc(16)]) }))],
    ["SharpZipLib 0.86", ...one({ name: "a", data, method: 8, local: { compressedSize: 0xffffffff } })],
    [
      "libzip, in the .aar of a NuGet package",
      ...one({ name: "a", data, method: 8, local: { method: 0xffff, crc32: 0, compressedSize: 0 } }),
    ],
    ["rubyzip, updating", ...one({ name: "a", data, local: { size: 0xffffffff, extra: field(1) } })],
    [
      "a writer that leaves the checksum of zlib",
      ...one({ name: "a", data, method: 8, compressed: deflateSync(data).subarray(2) }),
    ],
    [
      "a writer that flushes after every byte",
      ...one({
        name: "a",
        data: Buffer.alloc(610_000, "a"),
        method: 8,
        compressed: Buffer.concat([Buffer.alloc(7 * 610_000, hex("4a04000000ffff")), hex("0300")]),
      }),
    ],
    [
      "ArchiveStream, for an empty file",
      ...one({ name: "a", ...nothing, behind: Buffer.concat([u32(0x08074b50), Buffer.alloc(12)]) }),
    ],
    [".NET 10, updating an empty file", ...one({ name: "a", compressed: hex("0300"), local: { method: 8 } })],
    [".NET 10, adding behind one", ...one({ name: "a", compressed: hex("0300"), local: { compressedSize: 0 } })],
    ["Mono, updating an empty file", ...one({ name: "a", compressed: hex("010000ffff") })],
    [
      "SharpCompress, for an empty file",
      ...one({ name: "a", flags: 8, local: { method: 8 }, behind: Buffer.concat([u32(0x08074b50), Buffer.alloc(12)]) }),
    ],
    [
      "zip-rs 7.2",
      ...one({
        name: "a",
        data,
        ...unknown,
        extra: Buffer.concat([0xffffffff, data.length].map(size => field(1, u64(size), u64(size)))),
        local: { extra: field(1, u64(data.length), u64(data.length)) },
      }),
    ],
    [
      "zip-rs 9, copying",
      ...one({
        name: "a",
        data,
        offset: 0xffffffff,
        extra: Buffer.concat([field(1, u64(0)), field(1, u64(6))]),
        local: { extra: field(1, u64(6)) },
      }),
    ],
    [
      "Python, copying a large file",
      ...one({
        name: "a",
        data,
        local: {
          ...unknown,
          extra: Buffer.concat([field(1, u64(31), u64(31), u64(2 ** 32)), field(1, u64(31), u64(31))]),
        },
      }),
    ],
    ["python-zipstream, for a directory", build([{ name: "d/", ...nothing }, streamed({})]), { a: data }],
    ["Python 3.12, appending to CP437", ...respelled("résumé", { name: hex("728273756d82") })],
    ["Python 3.12, appending to UTF-8", ...respelled("r├⌐sum├⌐", { name: "résumé" })],
    [
      "Python 3.11, appending to CP866",
      ...respelled("∩.txt", { name: hex("ef2e747874") }, { extra: unicodePath(hex("ef2e747874"), "я.txt") }),
    ],
    [
      "fastjar, updating",
      ...one({ name: hex("ef"), data, flags: 0, local: { extra: unicodePath(hex("ef"), "я") } }, "∩"),
    ],
    [
      "7-Zip, with names that are not UTF-8",
      build([hex("e8"), hex("e9")].map(name => ({ name, flags: 0, extra: unicodePath(name, name) }))),
      { "Φ": "", "Θ": "" },
    ],
    ["zip, with the last character of ASCII", ...one({ name: "a\x7f", extra: unicodePath("a\x7f", hex("61c1bf")) })],
    [
      "Python 3.14, appending",
      ...respelled(
        table,
        { name: tableInShiftJIS, extra: unicodePath(tableInShiftJIS, table) },
        { extra: unicodePath(tableInShiftJIS, table) },
      ),
    ],
    [
      "zip-rs, appending",
      ...respelled(
        table,
        { name: tableInShiftJIS, extra: Buffer.alloc(0) },
        { extra: unicodePath(tableInShiftJIS, table) },
      ),
    ],
    [
      "zip, updating",
      ...one(
        {
          name: tableInShiftJIS,
          data,
          flags: 0,
          extra: unicodePath(tableInShiftJIS, table),
          local: { name: table, flags: 0x800 },
        },
        table,
      ),
    ],
    [
      "two code pages",
      ...one({ name: hex("689374656c"), data, flags: 0, local: { name: hex("68f474656c") } }, "hôtel"),
    ],
    ["adm-zip, updating", ...one({ name: tableInShiftJIS, data, extra: unicodePath(tableInShiftJIS, table) }, table)],
    [
      "bsdtar, with names in CP1251",
      build([hex("c0eaf2"), hex("c1e0e3")].map(name => ({ name, data }))),
      { "└Ω≥": data, "┴απ": data },
    ],
    [
      "Windows in Japanese",
      build([hex("955c2f8ea6"), hex("612f955c8ea6"), hex("612fb1955c")].map(name => ({ name, flags: 0 }))),
      { "ò＼/Äª": "", "a/ò＼Äª": "", "a/▒ò＼": "" },
    ],
    [
      "Windows, with what comes close in the code page",
      build(
        [
          ["Wait..txt", "Wait….txt"],
          ["AC/DC", "AC／DC"],
          ["1/2", "1⁄2"],
          ["./e", "é"],
          [hex("8cea5c955c61"), "語/表a"],
        ].map(([name, path]) => ({ name, flags: 0, extra: unicodePath(name, path as string) })),
      ),
      { "Wait….txt": "", "AC／DC": "", "1⁄2": "", "é": "", "語/表a": "" },
    ],
    [
      "PKZIP for Windows, with names that change places between its code pages",
      build([
        { name: hex("e0"), flags: 0, local: { name: hex("f0") } },
        { name: hex("a0"), flags: 0, local: { name: hex("e0") } },
      ]),
      { "α": "", "á": "" },
    ],
    ["zlib, flushed in part", build([{ name: "a", method: 8, compressed: hex("020c00") }]), { a: "" }],
    ["two spellings of a directory", build([{ name: "a/b/" }, { name: "a\\b/", local: { name: "a/b/" } }]), {}],
    [
      "zlib without compression, flushed after each byte",
      build([
        {
          name: "a",
          data: Buffer.alloc(400_000, "a"),
          method: 8,
          compressed: Buffer.concat([Buffer.alloc(4_400_000, hex("000100feff61000000ffff")), hex("0300")]),
        },
      ]),
      { a: Buffer.alloc(400_000, "a").toString() },
    ],
    [
      "MS-DOS, with backslashes",
      build(["4d656e81", "6369747485", "aee2a4a5ab", "81"].map(it => ({ name: hex(it + "5c61"), flags: 0 }))),
      { "Menü/a": "", "città/a": "", "«ΓñÑ½/a": "", "ü/a": "" },
    ],
    [
      "Windows in Chinese",
      build([hex("cdbcc6ac2f31"), hex("cdbcc6ac2fd5d5")].map(name => ({ name, flags: 0 }))),
      { "ͼƬ/1": "", "ͼƬ/╒╒": "" },
    ],
  ];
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
  for (let at = directory; at < end;) {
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
    const data =
      method === 8 ? inflateRawSync(compressed) : method === 93 ? zstdDecompressSync(compressed) : compressed;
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

/** Checks that who takes the last Zip64 records, wherever they are, gets to the same directory. */
export function endingOf(archive: Uint8Array) {
  const bytes = Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
  const end = bytes.lastIndexOf(u32(0x06054b50));
  const directory = bytes.readUInt32LE(end + 16);
  const [record, locator] = [0x06064b50, 0x07064b50].map(signature => bytes.lastIndexOf(u32(signature)));
  if (Math.max(record, locator) < directory) return "plain";
  const numbers = [record + 40, record + 48, locator + 8].map(at => Number(bytes.readBigUInt64LE(at)));
  if (locator !== record + 56 || `${numbers}` !== `${[record - directory, directory, record]}`) return "misleading";
  return locator === end - 20 ? "zip64" : "signposted";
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
      options: name.includes("-password") ? { password: "password" } : {},
      hasModes: !/^(fflate|jar|minizip|zip\.js)/.test(name),
      usualMode: name === "zip.js.zip" ? 0o644 : 0o666,
      hasDirectory: !/^(fflate|minizip|perl)/.test(name),
      hasLink: /^(7zip|archiver|bsdtar|cmake|go|infozip(?!-pipe|-descriptors)|node|prefix)/.test(name),
      hasPreciseTime: !/^(adm-zip|archiver|fflate|infozip-no-extras|jar|jszip|libzip|minizip|python)/.test(name),
    })),
  );
}
