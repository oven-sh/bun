// What Node's own tests, test/js/node/test/parallel/test-zlib-zip*.js, leave out, and what Bun does in another way.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isLinux, isPosix, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import fs from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer as collect } from "node:stream/consumers";
import { runInNewContext } from "node:vm";
import * as zlib from "node:zlib";
import {
  archiveAt,
  build,
  contentsOf,
  counting,
  endingOf,
  field,
  madeByOthers,
  noise,
  parse,
  peculiarities,
  relisted,
  tree,
  treeModified,
  u16,
  u32,
  u64,
  unicodePath,
  writeWithoutZip64,
  type Raw,
} from "../../bun/archive-zip/zip";

const { ZipBuffer, ZipEntry, ZipFile, createZipArchive, createZipArchiveSync, zipFiles } = zlib as any;
const MiB = 1024 * 1024;
const text = Buffer.alloc(2000, "some text that repeats. ");
const code = (code: string, message?: string) => expect.objectContaining(message ? { code, message } : { code });
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => expect.unreachable(),
    error => error,
  );
const archiveOf = (...entries: unknown[]) => Buffer.concat([...createZipArchiveSync(entries)]);
async function* pieces(data: Buffer, length: number) {
  for (let at = 0; at < data.length; at += length) yield data.subarray(at, at + length);
}
const stored = { method: "store", modified: new Date(1e12) };
const ambiguous = code("ERR_ZIP_INVALID_ARCHIVE", "invalid ZIP archive: ambiguous end of central directory records");
/** End records whose comments take what is left of an archive, with Zip64 and without. */
const upToTheEnd = Buffer.concat([22 + 98, 22].flatMap(length => [build([]).subarray(0, -2), u16(length)])).toString();
const directoryOf = (bytes: Buffer) => bytes.readUInt32LE(bytes.lastIndexOf("PK\x05\x06") + 16);
/** With the end record right behind the directory, a byte away from it, and for no entries. */
function endsAt(start: number) {
  const bytes = archiveAt(start);
  const empty = build([]);
  empty.writeUInt32LE(start, 16);
  return [
    bytes,
    Buffer.concat([bytes.subarray(0, -22), Buffer.of(0), bytes.subarray(-22)]),
    Buffer.concat([Buffer.of(0), empty]),
  ];
}
// Mounting needs a private user and mount namespace. Skipped where those are turned off, as in most containers.
const canMount =
  isLinux &&
  Bun.which("unshare") !== null &&
  Bun.spawnSync({ cmd: ["unshare", "-Urm", "true"], stdout: "ignore", stderr: "ignore" }).exitCode === 0;
async function run(
  script: string,
  { cwd, env, through = [] }: { cwd?: string; env?: Record<string, string>; through?: string[] } = {},
) {
  await using proc = Bun.spawn({
    cmd: [...through, bunExe(), "--no-warnings", "-e", script],
    env: { ...bunEnv, ...env },
    cwd,
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}

const { plain, encrypted } = Object.groupBy(await madeByOthers(), it => (it.options.password ? "encrypted" : "plain"));

test.concurrent.each(encrypted!)("$name is not read, and copied as it is", async ({ bytes, options }) => {
  const archive = new ZipBuffer(bytes);
  expect(() => archive.get("hello.txt").contentSync()).toThrow(
    expect.objectContaining({
      code: "ERR_ZIP_UNSUPPORTED_FEATURE",
      message: 'unsupported ZIP feature: entry "hello.txt" is encrypted',
    }),
  );
  const files = await new Bun.Archive(archive.toBufferSync(), options).files();
  for (const [name, [data]] of Object.entries(tree)) expect(data.equals(await files.get(name)!.bytes())).toBe(true);
});

describe.each(plain!)("$name", ({ name, bytes, hasModes, hasDirectory, hasLink, hasPreciseTime }) => {
  const check = async (entries: any[]) => {
    const byName = Object.fromEntries(entries.map(entry => [entry.name, entry]));
    for (const [name, [data, mode]] of Object.entries(tree)) {
      const entry = byName[name];
      expect([entry.isFile, entry.size, entry.crc32]).toEqual([true, data.length, zlib.crc32(data)]);
      expect(entry.contentSync().equals(data)).toBe(true);
      expect((await entry.content()).equals(data)).toBe(true);
      expect((await collect(entry.contentIterator())).equals(data)).toBe(true);
      if (hasModes) expect(entry.mode).toBe(mode);
      expect(Math.abs(entry.modified - treeModified)).toBe(hasPreciseTime ? 0 : 1000);
    }
    expect(byName["dir/"]?.isDirectory).toBe(hasDirectory || undefined);
    expect(byName.link?.isSymlink).toBe(hasLink || undefined);
    if (hasLink) expect(byName.link.contentSync().toString()).toBe("hello.txt");
    return Object.keys(byName);
  };

  test.concurrent("is read and copied in memory", async () => {
    const names = await check([...ZipEntry.read(bytes)]);
    const archive = new ZipBuffer(bytes);
    expect(await check([...archive.values()])).toEqual(names);
    const copy = archive.toBufferSync();
    expect((await archive.toBuffer()).equals(copy)).toBe(true);
    expect(parse(copy).map(it => [it.name, it.flags & 8])).toEqual(names.map(name => [name, 0]));
    expect(await check([...ZipEntry.read(copy)])).toEqual(names);
    expect(new ZipBuffer(copy).comment).toBe(name === "infozip-comment.zip" ? "a comment" : "");
  });

  test.concurrent("is read, added to and compacted on disk", async () => {
    using dir = tempDir("zlib-zip-others", { "in.zip": bytes });
    const path = join(String(dir), "in.zip");
    await using archive = await ZipFile.open(path, { writable: true });
    const names = await check([...archive.valuesSync()]);
    expect(archive.compactSync().equals(new ZipBuffer(bytes).toBufferSync())).toBe(true);
    expect((await collect(archive.compact())).equals(archive.compactSync())).toBe(true);

    await archive.add("new.txt", text);
    using reopened = ZipFile.openSync(path);
    expect(await check([...reopened.valuesSync()])).toEqual([...names, "new.txt"]);
    expect((await collect(await reopened.stream("new.txt"))).equals(text)).toBe(true);
    expect((await new Bun.Archive(Bun.file(path)).files()).size).toBe(7);
  });
});

test("the exports are loaded when they are asked for", async () => {
  const script = `
    const zlib = require("node:zlib");
    const kind = () => Object.keys(Object.getOwnPropertyDescriptor(zlib, "ZipFile")).join();
    const { defineProperty } = Reflect;
    Reflect.defineProperty = null;
    console.log(kind(), zlib.ZipFile === zlib.ZipFile, kind());
    Reflect.defineProperty = defineProperty;
    require("node:test").mock.method(zlib, "zipFiles", () => "mocked");
    Object.freeze(zlib);
    console.log(typeof zlib.ZipEntry, zlib.zipFiles());`;
  expect(await run(script)).toEqual({
    stdout: "get,set,enumerable,configurable true value,writable,enumerable,configurable\nfunction mocked\n",
    stderr: "",
    exitCode: 0,
  });
});

test("only ZipBuffer has a constructor", () => {
  expect(() => new ZipEntry()).toThrow(code("ERR_ILLEGAL_CONSTRUCTOR"));
  expect(() => new ZipFile()).toThrow(code("ERR_ILLEGAL_CONSTRUCTOR"));
  expect(ZipEntry.createSync("a", text).constructor).toBe(ZipEntry);
  class Derived extends ZipBuffer {}
  expect(new Derived(build([{ name: "a" }])).has("a")).toBe(true);
});

describe.concurrent("reading", () => {
  test.each(peculiarities())("what is written by %s, and to write it again", async (_, bytes, files) => {
    const filesOf = (entries: Iterable<any>) =>
      [...entries].filter(it => it.isFile).map(it => [it.name.replaceAll("\\", "/"), it.contentSync().toString()]);
    expect(filesOf(ZipEntry.read(bytes))).toEqual(Object.entries(files));
    expect(filesOf(ZipEntry.read(new ZipBuffer(bytes).toBufferSync()))).toEqual(Object.entries(files));

    using dir = tempDir("zlib-zip-peculiar", { "in.zip": bytes });
    using archive = ZipFile.openSync(join(String(dir), "in.zip"), { writable: true });
    archive.addSync("added", Buffer.from("added"));
    const all = [...Object.entries(files), ["added", "added"]];
    expect(filesOf(archive.valuesSync())).toEqual(all);
    expect(filesOf(ZipEntry.read(fs.readFileSync(join(String(dir), "in.zip"))))).toEqual(all);
  });

  test("a symlink of PKZIP for Unix, and bits that only some take for one", async () => {
    const link = { name: "a", host: 0, attributes: 0o120777 * 65536 };
    const inHeader = { ...link, extra: field(0x000d, Buffer.alloc(12), Buffer.from("target")) };
    const seen = (entry: Raw) => {
      const archive = new ZipBuffer(build([entry]));
      return [archive.get("a").isSymlink, parse(archive.toBufferSync())[0].mode];
    };
    expect([seen(inHeader), seen({ ...link, data: "target" })]).toEqual([
      [true, 0o120777],
      [false, 0o777],
    ]);
    for (const [entry, target] of [
      [inHeader, "target"],
      [{ name: "a", mode: 0o120777, local: { extra: inHeader.extra } }, "target"],
      [{ name: "a", mode: 0o120777, extra: inHeader.extra, data: "data" }, "data"],
      [{ name: "a", extra: inHeader.extra }, ""],
    ] as [Raw, string][]) {
      const read = new ZipBuffer(build([entry])).get("a");
      const all = [read.contentSync(), await read.content(), await collect(read.contentIterator())];
      expect([read.size, ...all.map(String)]).toEqual([target.length, target, target, target]);
    }
    const [copy] = parse(new ZipBuffer(build([inHeader])).toBufferSync());
    expect([copy.extra, copy.localExtra]).toEqual([inHeader.extra, inHeader.extra]);
  });

  test("an archive that has another one stored in it", async () => {
    const inner = build([{ name: "inner", data: "x" }]);
    for (const entries of [["a.zip"], ["a.zip", "b"], ["b", "a.zip"], ["a.zip", "b.zip"]]) {
      const outer = build(entries.map(name => ({ name, data: name.endsWith(".zip") ? inner : "b" })));
      expect([...new ZipBuffer(outer).keys()]).toEqual(entries);
    }
  });

  test("an archive that has others of all sizes stored in it", async () => {
    const names = Array.from({ length: 100 }, (_, i) => `${i}.zip`);
    const outer = build(names.map((name, i) => ({ name, data: build([{ name: "inner", data: Buffer.alloc(i) }]) })));
    expect([...new ZipBuffer(outer).keys()]).toEqual(names);
  });

  test("a compressed entry that is empty, with a maxSize of 0", async () => {
    const entry = new ZipBuffer(build([{ name: "a", method: 8 }])).get("a");
    expect(entry.contentSync({ maxSize: 0 })).toHaveLength(0);
    expect(await entry.content({ maxSize: 0 })).toHaveLength(0);
  });

  test.each(["odd.md", "ba/d.js", "ba/../b.js", "ba\0.js", "."])("an entry that is %p in its local header", name => {
    const extra = unicodePath(name, "badé.js");
    for (const entry of [
      { name: "badé.js", local: { name, flags: 0, extra } },
      { name: "badé.js", extra, local: { name, flags: 0, extra: Buffer.of() } },
    ]) {
      expect(() => new ZipBuffer(build([entry]))).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    }
  });

  test("an entry whose size was cut to 32 bits is not copied", () => {
    const cut = (length: number) =>
      new ZipBuffer(build([{ name: "a", method: 8, size: 1000, compressed: Buffer.alloc(length) }]));
    expect(new ZipBuffer(cut(4_100_000).toBufferSync()).get("a").size).toBe(1000);
    expect(() => cut(4_200_000).toBufferSync()).toThrow(
      code("ERR_ZIP_UNSUPPORTED_FEATURE", 'unsupported ZIP feature: entry "a" has a size that was cut to 32 bits'),
    );
  });

  test.each([
    ["central", "local..", 'local and central file names disagree for entry "central"'],
    ["goodü", "goodé", 'entry "goodü" has the path of an entry with another name or type'],
  ])("an entry whose headers have different names: %p, %p", async (name, local, message) => {
    const bytes = build([{ name: "goodé" }, { name, flags: 0, local: { name: local } }]);
    const expected = code("ERR_ZIP_INVALID_ARCHIVE", `invalid ZIP archive: ${message}`);
    expect(() => new ZipBuffer(bytes)).toThrow(expected);
    expect(() => [...ZipEntry.read(bytes)]).toThrow(expected);

    using dir = tempDir("zlib-zip-names", { "in.zip": bytes });
    using archive = ZipFile.openSync(join(String(dir), "in.zip"));
    expect(archive.getSync("goodé").contentSync()).toHaveLength(0);
    const entry = archive.getSync(name);
    expect(() => entry.contentSync()).toThrow(expected);
    expect(await rejection(entry.content())).toEqual(expected);
    expect(await rejection(collect(entry.contentIterator()))).toEqual(expected);
    expect(() => archive.compactSync()).toThrow(expected);
    expect(await rejection(collect(archive.compact()))).toEqual(expected);
  });

  test.each([0, 8])("an entry that only claims to be empty is copied as it is, with method %p", method => {
    const bytes = build([{ name: "a", data: "hi", method, size: 0, crc32: 0 }]);
    const archive = new ZipBuffer(bytes);
    expect(() => archive.get("a").contentSync()).toThrow(code("ERR_ZIP_ENTRY_CORRUPT"));
    expect(archive.toBufferSync()).toEqual(bytes);
  });

  test("a name can be added that an entry has in its local header", () => {
    using dir = tempDir("zlib-zip-names", { "in.zip": build([{ name: "├⌐", local: { name: "é", flags: 0 } }]) });
    {
      using archive = ZipFile.openSync(join(String(dir), "in.zip"), { writable: true });
      archive.addSync("é", Buffer.from("new"));
    }
    expect([...new ZipBuffer(fs.readFileSync(join(String(dir), "in.zip"))).keys()]).toEqual(["├⌐", "é"]);
  });

  test.each([2, 0xffff])("more than 65535 entries without Zip64, counted as %p", noted => {
    const one = build([{ name: "" }]);
    const count = 65536 + 2;
    const locals = Buffer.alloc(30 * count, one.subarray(0, 30));
    const directory = Buffer.alloc(46 * count, one.subarray(30, 76));
    const view = new DataView(directory.buffer, directory.byteOffset);
    for (let i = 0; i < count; i++) view.setUint32(46 * i + 42, 30 * i, true);
    const end = [u32(0x06054b50), u32(0), u16(noted), u16(noted), u32(directory.length), u32(locals.length), u16(0)];
    expect(new ZipBuffer(Buffer.concat([locals, directory, ...end])).size).toBe(1);
  });

  test.each([NaN, -1, "x", {}])("a maxSize of %p lets nothing through", async maxSize => {
    const entry = ZipEntry.createSync("a", text);
    expect(() => entry.contentSync({ maxSize })).toThrow(code("ERR_ZIP_ENTRY_TOO_LARGE"));
    expect(await rejection(entry.content({ maxSize }))).toEqual(code("ERR_ZIP_ENTRY_TOO_LARGE"));
    expect(await rejection(collect(entry.contentIterator({ maxSize })))).toEqual(code("ERR_ZIP_ENTRY_TOO_LARGE"));
  });

  test.each([0, 8, 93])("the last chunk of method %d is held back if the CRC-32 is wrong", async method => {
    const data = counting(MiB + 1000);
    const entry = new ZipBuffer(build([{ name: "a", data, method, crc32: 1 }])).get("a");
    let received = 0;
    const read = async () => {
      for await (const chunk of entry.contentIterator()) received += chunk.length;
    };
    expect(await rejection(read())).toEqual(code("ERR_ZIP_ENTRY_CORRUPT"));
    expect(received).toBe(MiB);
    expect((await collect(entry.contentIterator({ verify: false }))).equals(data)).toBe(true);
  });

  test("several iterators over one entry, one of which stops early", async () => {
    const data = counting(2 * MiB + 1);
    using dir = tempDir("zlib-zip-iterators", { "in.zip": build([{ name: "a", data, method: 8 }]) });
    await using archive = await ZipFile.open(join(String(dir), "in.zip"));
    const entry = await archive.get("a");
    const early = entry.contentIterator();
    expect((await early.next()).value.equals(data.subarray(0, MiB))).toBe(true);
    const all = await Promise.all([collect(entry.contentIterator()), entry.content(), early.return()]);
    expect([all[0].equals(data), all[1].equals(data), all[2].done]).toEqual([true, true, true]);
  });

  test("a file that is cut short after it has been opened", async () => {
    using dir = tempDir("zlib-zip-cut", { "in.zip": build([{ name: "a", data: noise(20_000), method: 8 }]) });
    using archive = ZipFile.openSync(join(String(dir), "in.zip"));
    fs.truncateSync(join(String(dir), "in.zip"), 1000);
    const entry = archive.getSync("a");
    expect(() => entry.contentSync()).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(await rejection(entry.content())).toEqual(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(await rejection(collect(entry.contentIterator()))).toEqual(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(() => archive.compactSync()).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(await rejection(collect(archive.compact()))).toEqual(code("ERR_ZIP_INVALID_ARCHIVE"));
  });

  test("close() waits for what is being read", async () => {
    const data = counting(MiB);
    using dir = tempDir("zlib-zip-close", { "in.zip": build([{ name: "a", data, method: 8 }]) });
    const archive = ZipFile.openSync(join(String(dir), "in.zip"));
    const entry = archive.getSync("a");
    const contents = [entry.content(), entry.content()];
    const iterator = entry.contentIterator();
    expect(() => archive.closeSync()).toThrow(code("ERR_INVALID_STATE"));
    await archive.close();
    expect((await Promise.all(contents)).map(it => it.equals(data))).toEqual([true, true]);
    expect(await rejection(iterator.next())).toEqual(code("ERR_INVALID_STATE"));
  });

  test("close() does not wait for a synchronous read that was cut off", () => {
    using dir = tempDir("zlib-zip-close", { "in.zip": build([{ name: "a", data: counting(MiB), method: 8 }]) });
    const archive = ZipFile.openSync(join(String(dir), "in.zip"));
    const context = { archive, entry: archive.getSync("a") };
    for (const read of ["entry.contentSync()", "archive.compactSync()"]) {
      expect(() => runInNewContext(`for (;;) ${read}`, context, { timeout: 10 })).toThrow(
        code("ERR_SCRIPT_EXECUTION_TIMEOUT"),
      );
    }
    archive.closeSync();
  });

  test.skipIf(!isLinux)("a file that has no size, and no end", async () => {
    expect(await rejection(ZipFile.open("/proc/self/pagemap"))).toEqual(code("EFBIG"));
  });

  test("only a regular file is opened", async () => {
    using dir = tempDir("zlib-zip-irregular", {});
    expect(() => ZipFile.openSync(String(dir))).toThrow(code("EISDIR"));
    expect(await rejection(ZipFile.open(String(dir)))).toEqual(code("EISDIR"));
    if (isWindows) return;
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo);
    expect(() => ZipFile.openSync(fifo)).toThrow(code("ENODEV"));
    expect(await rejection(ZipFile.open(fifo))).toEqual(code("ENODEV"));
  });

  test("modified is a new Date each time", () => {
    const given = new Date(1_700_000_001_234);
    const entry = ZipEntry.createSync("a", text, { modified: given });
    given.setTime(0);
    entry.modified.setTime(0);
    expect(+entry.modified).toBe(1_700_000_001_234);
    expect(+new ZipBuffer(archiveOf(entry)).get("a").modified).toBe(1_700_000_001_000);
  });
});

describe.concurrent("memory that is not left alone", () => {
  const bytes = build([
    { name: "small", data: text, method: 8 },
    { name: "large", data: counting(MiB), method: 8 },
  ]);

  test("shared and resizable buffers are copied", async () => {
    const shared = new Uint8Array(new SharedArrayBuffer(bytes.length));
    const resizable = new Uint8Array(new ArrayBuffer(bytes.length, { maxByteLength: bytes.length }));
    for (const memory of [shared, resizable]) {
      memory.set(bytes);
      const archive = new ZipBuffer(memory);
      const stored = ZipEntry.createSync("stored", memory, { method: "store" });
      memory.fill(0);
      if (memory === resizable) resizable.buffer.resize(0);
      expect(archive.get("small").contentSync().equals(text)).toBe(true);
      expect((await archive.get("large").content()).equals(counting(MiB))).toBe(true);
      expect(stored.contentSync().equals(bytes)).toBe(true);
    }
  });

  test("a detached buffer", async () => {
    const memory = new Uint8Array(bytes);
    const archive = new ZipBuffer(memory);
    const seen = archive.get("small");
    seen.contentSync();
    memory.buffer.transfer();
    expect(() => seen.contentSync()).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(() => archiveOf(seen)).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(() => archive.get("large").contentSync()).toThrow(TypeError);
  });

  test("a buffer that is transferred while it is read", async () => {
    const memory = new Uint8Array(bytes);
    const content = new ZipBuffer(memory).get("large").content();
    structuredClone(memory.buffer, { transfer: [memory.buffer] });
    Bun.gc(true);
    expect((await content).equals(counting(MiB))).toBe(true);
  });

  test("a copy that is transferred while it is read", async () => {
    const data = Buffer.alloc(60_000, "a");
    const resizable = new Uint8Array(new ArrayBuffer(data.length, { maxByteLength: data.length })).fill(0x61);
    for (const entry of [
      ZipEntry.createSync("a", resizable, { method: "store" }),
      ZipEntry.createSymlink("a", data.toString()),
    ]) {
      const content = entry.content();
      entry.rawContent.buffer.transfer(0);
      expect(entry.rawContent).toHaveLength(data.length);
      expect((await content).equals(data)).toBe(true);
    }
  });

  test("a large entry whose bytes are gone by the time they are written", async () => {
    const memory = new Uint8Array(noise(100_000));
    const entry = ZipEntry.createSync("a", memory, { method: "store" });
    memory.buffer.transfer();
    expect(() => archiveOf(entry)).toThrow(code("ERR_ZIP_INVALID_ARCHIVE"));
    expect(await rejection(collect(createZipArchive([entry])))).toEqual(code("ERR_ZIP_INVALID_ARCHIVE"));
  });
});

describe.concurrent("a streamed entry", () => {
  describe.each(["deflate", "store", "zstd"])("with %s", method => {
    test.concurrent.each([
      [0, 1],
      [1, 1],
      [MiB - 1, 300_000],
      [MiB, MiB],
      [MiB + 1, 300_000],
      [3 * MiB, 3 * MiB],
      [10 * MiB + 7, 700_001],
    ])("of %d bytes in chunks of %d", async (length, chunkLength) => {
      const data = counting(length);
      const entry = ZipEntry.createStream("a", pieces(data, chunkLength), { method });
      const { flags } = entry;
      const [written, behind] = parse(await collect(createZipArchive([entry, ZipEntry.createSync("b", text)])));
      expect([written.data.equals(data), behind.data.equals(text)]).toEqual([true, true]);
      expect(written).toMatchObject({ flags: 0x808, version: method === "zstd" ? 63 : 20, localExtra: Buffer.of() });
      expect([entry.size, entry.compressedSize, entry.flags]).toEqual([length, written.compressedSize, flags]);
    });
  });

  test.each(["deflate", "store", "zstd"])("from a source that fills the same buffer again, with %s", async method => {
    function* source() {
      const buffer = Buffer.alloc(1000);
      for (let i = 0; i < 10; i++) yield buffer.fill(i);
    }
    const expected = Buffer.concat(Array.from({ length: 10 }, (_, i) => Buffer.alloc(1000, i)));
    const [{ data }] = parse(await collect(createZipArchive([ZipEntry.createStream("a", source(), { method })])));
    expect(data.equals(expected)).toBe(true);
  });

  test("that is stored comes in pieces that fs.write() takes", async () => {
    const entry = ZipEntry.createStream("a", [counting(2 * MiB + 1)], { method: "store" });
    const chunks = await Array.fromAsync(createZipArchive([entry]));
    expect(Math.max(...chunks.map((it: Buffer) => it.length))).toBe(MiB);
  });

  test.each(["deflate", "zstd"])("from a source that is slow, with %s", async method => {
    const script = `
      import { setSystemTime } from "bun:test";
      import { createZipArchive, ZipEntry } from "node:zlib";
      let now = 1e12;
      /** How much of the source it takes until the first of it comes out, and all that does. */
      async function write(lengths, pause) {
        let [sent, first, chunks] = [0, 0, []];
        function* source() {
          for (const length of lengths) {
            setSystemTime((now += pause));
            sent += length;
            yield Buffer.alloc(length, "one line of a log\\n");
          }
        }
        const options = { method: "${method}", modified: new Date(1e12) };
        for await (const chunk of createZipArchive([ZipEntry.createStream("a", source(), options)])) {
          if (chunks.push(chunk) === 2) first = sent;
        }
        const archive = Buffer.concat(chunks);
        const [entry] = ZipEntry.read(archive);
        return { first, archive, isIntact: entry.contentSync().length === sent };
      }
      const [lines, file] = [Array(4000).fill(90), [${MiB}, ${MiB}, 100_000]];
      const [slow, fast] = [await write(lines, 2000), await write(lines, 0)];
      console.log(slow.isIntact, slow.first < 200_000, fast.first, slow.archive.length < 4000);
      console.log((await write(file, 2000)).archive.equals((await write(file, 0)).archive));`;
    expect(await run(script)).toEqual({ stdout: "true true 360000 true\ntrue\n", stderr: "", exitCode: 0 });
  });

  test.each([undefined, null, 1, {}])("from %p", source => {
    expect(() => ZipEntry.createStream("a", source)).toThrow(code("ERR_INVALID_ARG_TYPE"));
  });

  test("is written once", async () => {
    const used = ZipEntry.createStream("a", pieces(text, 100));
    await collect(createZipArchive([used]));
    const disposed = ZipEntry.createStream("a", pieces(text, 100));
    disposed[Symbol.dispose]();
    const busy = ZipEntry.createStream("a", pieces(text, 100));
    await busy[Symbol.asyncIterator]().next();
    for (const entry of [used, disposed, busy]) {
      expect(await rejection(collect(createZipArchive([entry])))).toEqual(code("ERR_INVALID_STATE"));
      expect(() => archiveOf(entry)).toThrow(code("ERR_INVALID_STATE"));
    }
  });

  test("is not finished if it was disposed of on the way", async () => {
    const entry = ZipEntry.createStream("a", pieces(text, 100), { method: "store" });
    const iterator = entry[Symbol.asyncIterator]();
    await iterator.next();
    await iterator.next();
    entry[Symbol.dispose]();
    expect(await rejection(collect(iterator))).toEqual(code("ERR_INVALID_STATE"));
    expect(() => entry.size).toThrow(code("ERR_INVALID_STATE"));
  });

  const sources = () => Array.from({ length: 3 }, () => new Readable({ read() {} }));
  const entriesOf = (sources: Readable[]) => sources.map((source, i) => ZipEntry.createStream(`${i}`, source));

  test("lets go of its source if the archive is destroyed before it is read", async () => {
    const all = sources();
    const archive = createZipArchive(entriesOf(all));
    archive.destroy();
    await once(archive, "close");
    expect(all.map(source => source.destroyed)).toEqual([true, true, true]);
  });

  test("lets go of its source if the archive is destroyed while it waits for it", async () => {
    const all = sources();
    const archive = createZipArchive(entriesOf(all));
    await once(archive, "data");
    const closed = all.map(source => new Promise(resolve => source.once("close", resolve)));
    archive.destroy();
    await Promise.all(closed);
  });

  test.each<[string, (entries: any[]) => unknown]>([
    ["a Set", entries => new Set(entries)],
    ["an iterator helper", entries => entries.values().filter(() => true)],
    [
      "a generator",
      function* (entries) {
        yield ZipEntry.createSync("first", text);
        yield* entries;
      },
    ],
    [
      "a ZipBuffer",
      entries => {
        const archive = new ZipBuffer(build(Array.from({ length: 50 }, (_, i) => ({ name: `old${i}` }))));
        for (const entry of entries) archive.addEntry(entry);
        return archive.values();
      },
    ],
  ])("lets go of its source if it comes from %s", async (_, iterable) => {
    const all = Array.from({ length: 50 }, () => new Readable({ read() {} }));
    const archive = createZipArchive(iterable(entriesOf(all)));
    archive.destroy();
    await once(archive, "close");
    expect(all.filter(source => !source.destroyed)).toEqual([]);
  });

  test("lets go of its source if a ZipBuffer fails in front of it", async () => {
    const [source] = sources();
    const archive = new ZipBuffer(build([]));
    archive.addEntry(ZipEntry.createStream("bad", [1]));
    archive.addEntry(ZipEntry.createStream("behind", source));
    expect(await rejection(archive.toBuffer())).toEqual(code("ERR_INVALID_ARG_TYPE"));
    expect(source.destroyed).toBe(true);
  });

  test.each([
    ["ERR_INVALID_ARG_TYPE", { comment: 1 }],
    ["ERR_OUT_OF_RANGE", { baseOffset: -1 }],
    ["ERR_ZIP_ARCHIVE_TOO_LARGE", { comment: Buffer.alloc(65536) }],
  ])("lets go of its source if the options are refused with %s", async (expected, options) => {
    const [all, allSync] = [sources(), sources()];
    expect(await rejection(collect(createZipArchive(entriesOf(all), options)))).toEqual(code(expected));
    expect(() => [...createZipArchiveSync(entriesOf(allSync), options)]).toThrow(code(expected));
    expect([...all, ...allSync].map(source => source.destroyed)).toEqual(Array(6).fill(true));
  });
});

describe.concurrent("writing", () => {
  const endInComment = code(
    "ERR_ZIP_INVALID_ARCHIVE",
    "invalid ZIP archive: the archive comment must not contain an end of central directory record or locator",
  );
  const filled = (archive: any, entries: unknown[]) => {
    for (const entry of entries) archive.addEntry(entry);
    return archive;
  };

  test.each([undefined, null, "a", {}, Object.create(ZipEntry.prototype)])("%p is not an entry", async value => {
    expect(() => archiveOf(value)).toThrow(code("ERR_INVALID_ARG_TYPE"));
    expect(await rejection(collect(createZipArchive([value])))).toEqual(code("ERR_INVALID_ARG_TYPE"));
    expect(() => new ZipBuffer(build([])).addEntry(value)).toThrow(code("ERR_INVALID_ARG_TYPE"));
  });

  test("a comment that would pass for the end of the archive", () => {
    const entry = ZipEntry.createSync("a", text);
    expect(() => [...createZipArchiveSync([entry], build([]).toString("latin1"))]).toThrow(endInComment);
    expect(() => [...createZipArchiveSync([entry], "\x06\x07" + Buffer.alloc(0x4b50 - 2, "c"))]).toThrow(endInComment);
    const harmless = "PK\x05\x06 followed by what is no record";
    expect(new ZipBuffer(Buffer.concat([...createZipArchiveSync([entry], harmless)])).comment).toBe(harmless);
  });

  test.skipIf(isDebug || isASAN)("contents come in pieces that fs.write() takes", () => {
    const entry = ZipEntry.createSync("a", Buffer.alloc(2 ** 30 + 1), stored);
    expect([...entry].slice(1).map(chunk => chunk.length)).toEqual([2 ** 30, 1]);
  });

  test("a name with the signature of the end", () => {
    const name = "PK\x05\x06abcd";
    expect([...new ZipBuffer(archiveOf(ZipEntry.createSync(name, text))).keys()]).toEqual([name]);
  });

  describe.each<[string, (entries: any[]) => Buffer | Promise<Buffer>]>([
    ["createZipArchive()", entries => collect(createZipArchive(entries))],
    ["createZipArchiveSync()", entries => archiveOf(...entries)],
    ["toBuffer()", entries => filled(new ZipBuffer(build([])), entries).toBuffer()],
    ["toBufferSync()", entries => filled(new ZipBuffer(build([])), entries).toBufferSync()],
    [
      "addEntry()",
      async entries => {
        using dir = tempDir("zlib-zip-end", { "in.zip": build([]) });
        await using archive = await ZipFile.open(join(String(dir), "in.zip"), { writable: true });
        for (const entry of entries) await archive.addEntry(entry);
        return fs.readFileSync(join(String(dir), "in.zip"));
      },
    ],
    [
      "addEntrySync()",
      entries => {
        using dir = tempDir("zlib-zip-end", { "in.zip": build([]) });
        using archive = ZipFile.openSync(join(String(dir), "in.zip"), { writable: true });
        for (const entry of entries) archive.addEntrySync(entry);
        return fs.readFileSync(join(String(dir), "in.zip"));
      },
    ],
  ])("%s", (name, write) => {
    const entryOf = (data: Buffer, i = 0) => ZipEntry.createSync("abcdef"[i], data, stored);

    test("contents that could be taken for Zip64 records", async () => {
      const endOf = async (...all: Buffer[]) => {
        const bytes = await write(all.map(entryOf));
        expect([...new ZipBuffer(bytes).values()].map(entry => entry.size)).toEqual(all.map(data => data.length));
        return endingOf(bytes);
      };
      const start = (await write([entryOf(Buffer.of(1))])).indexOf("PK\x01\x02") - 1;
      const records = Buffer.concat([u32(0x06064b50), u32(0x07064b50), u32(0), u64(start), u32(1)]);
      const [near, far] = [Buffer.alloc(60_000), Buffer.alloc(70_000)];
      expect(await endOf(records)).toBe("signposted");
      expect(await endOf(records, near)).toBe("signposted");
      expect(await endOf(Buffer.concat([far, records]))).toBe("signposted");
      expect(await endOf(far, far, far, records, near)).toBe("signposted");
      expect(await endOf(records, far)).toBe("plain");
      expect(await endOf(records, near, near)).toBe("plain");
      expect(await endOf(Buffer.concat([records, far]))).toBe("plain");
      expect(await endOf(build([{ name: "inner" }]))).toBe("plain");
    });

    test("a comment of an entry that could be taken for Zip64 records", async () => {
      const commented = ZipEntry.createSync("a", text, { comment: "-PK\x06\x07-" });
      expect(endingOf(await write([commented]))).toBe("zip64");
      expect(endingOf(await write([commented, entryOf(text, 1)]))).toBe("signposted");
    });

    test("contents that are the end of another archive", async () => {
      const start = (await write([entryOf(Buffer.of(1))])).indexOf("PK\x01\x02") - 1;
      const longDirectory = Buffer.concat([u32(0x02014b50), Buffer.alloc(200_000), build([])]);
      longDirectory.writeUInt32LE(200_004, longDirectory.length - 10);
      longDirectory.writeUInt32LE(start, longDirectory.length - 6);
      const longRecord = [u32(0x06064b50), u64(80_000), Buffer.alloc(80_000)];
      const locator = [u32(0x07064b50), u32(0), u64(start), u32(1)];
      for (const data of [archiveAt(start), longDirectory, Buffer.concat([...longRecord, ...locator, build([])])]) {
        for (const [commentLength, padding] of [
          [0, name.startsWith("add") ? 69_729 : 0],
          [1, 69_729],
        ]) {
          data.writeUInt16LE(commentLength, data.length - 2);
          const bytes = await write([entryOf(data)]);
          expect(new ZipBuffer(bytes).get("a").contentSync().equals(data)).toBe(true);
          expect(directoryOf(bytes) - start - data.length).toBe(padding);
        }
      }
    });

    test.each([
      [34, name.startsWith("add") ? 69_729 : 0],
      [35, 69_729],
    ])("the same, with a name of %p bytes that has a Unicode Path", async (length, padding) => {
      const legacy = Buffer.alloc(length, 0x82);
      const copyOf = (data: Buffer) => [
        ...ZipEntry.read(build([{ name: legacy, data, flags: 0, extra: unicodePath(legacy, "é") }])),
      ];
      const start = (await write(copyOf(Buffer.of(1)))).indexOf("PK\x01\x02") - 1;
      for (const data of endsAt(start)) {
        const bytes = await write(copyOf(data));
        expect(new ZipBuffer(bytes).get("é").contentSync().equals(data)).toBe(true);
        expect(directoryOf(bytes) - start - data.length).toBe(padding);
      }
    });

    test("a comment of an entry that is the end of another archive", async () => {
      const entry = ZipEntry.createSync("a", text, { comment: upToTheEnd });
      expect(await rejection((async () => write([entry]))())).toEqual(ambiguous);
    });
  });

  test.each([
    ["", 0],
    ["a comment", 69_729],
  ])("the end of another archive in front of %p", (comment, padding) => {
    const write = (data: Buffer) =>
      Buffer.concat([...createZipArchiveSync([ZipEntry.createSync("a", data, stored)], { comment })]);
    const start = write(Buffer.of(1)).indexOf("PK\x01\x02") - 1;
    for (const data of endsAt(start)) expect(directoryOf(write(data)) - start - data.length).toBe(padding);
  });

  test("a signature that comes in two pieces", async () => {
    const data = Buffer.concat([Buffer.alloc(89_998), u32(0x07064b50), Buffer.alloc(60_000)]);
    const bytes = await collect(createZipArchive([ZipEntry.createStream("a", pieces(data, 1000), stored)]));
    expect(endingOf(bytes)).toBe("signposted");
  });

  test.each([
    ["a long archive", 1500, `long.next(), long.next();`],
    ["createZipArchiveSync() that is dropped", 1500, `const it = createZipArchiveSync([large]); it.next(), it.next();`],
    ["createZipArchiveSync() that fails", 50, `try { [...keep(createZipArchiveSync(failing))]; } catch {}`],
    ["createZipArchive() that fails", 50, `await keep(createZipArchive(failing)).toArray().catch(() => {});`],
  ])("%s does not hold on to memory", async (_, count, step) => {
    const script = `
      const { ZipEntry, createZipArchive, createZipArchiveSync } = require("node:zlib");
      const large = ZipEntry.createSync("a", Buffer.alloc(69_000), { method: "store" });
      const commented = ZipEntry.createSync("a", Buffer.alloc(0), { comment: Buffer.alloc(65_000, "c").toString() });
      const long = createZipArchiveSync(Array(${count} + 5).fill(large));
      const [failing, kept] = [[...Array(30).fill(commented), null], []];
      const keep = archive => (kept.push(archive), archive);
      let before;
      for (let i = -5; i < ${count}; i++) {
        if (i === 0) before = process.memoryUsage.rss();
        ${step}
      }
      console.log(process.memoryUsage.rss() - before < ${isASAN || isDebug ? 60 : 50} * 2 ** 20);`;
    const ASAN_OPTIONS = [bunEnv.ASAN_OPTIONS, "quarantine_size_mb=0"].filter(Boolean).join(":");
    expect(await run(script, { env: { ASAN_OPTIONS } })).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
  });

  test("the end of another archive counts from where the file starts", () => {
    const start = archiveOf(ZipEntry.createSync("a", Buffer.of(1), stored)).indexOf("PK\x01\x02") - 1;
    const archive = filled(new ZipBuffer(build([])), [ZipEntry.createSync("a", archiveAt(start + 100), stored)]);
    const [alone, behind] = [archive.toBufferSync(), archive.toBufferSync({ baseOffset: 100 })];
    expect(behind.length - alone.length).toBe(69_729);
    expect([...new ZipBuffer(Buffer.concat([Buffer.alloc(100), behind])).keys()]).toEqual(["a"]);
  });

  test("numbers that spell a signature", () => {
    for (const baseOffset of [0x06054b50, 0x07064b50]) {
      const options = { comment: "long enough for the rest of a record", baseOffset };
      expect(Buffer.concat([...createZipArchiveSync([], options)]).toString()).toEndWith(options.comment);
    }
  });

  test("a signature that the directory puts out of reach", () => {
    const entry = ZipEntry.createSync("a", u32(0x07064b50), {
      ...stored,
      comment: Buffer.alloc(40_000, "c").toString(),
    });
    expect([archiveOf(entry), archiveOf(entry, entry)].map(endingOf)).toEqual(["signposted", "plain"]);
  });

  // NTFS would write out all that is in front of it.
  test.skipIf(isWindows)("a comment with the signature of the end, far into a file", () => {
    using dir = tempDir("zlib-zip-far", {});
    const [comment, baseOffset] = ["PK\x05\x06 followed by what is no record", 3e9];
    const write = (comment: string) =>
      Buffer.concat([...createZipArchiveSync([ZipEntry.createSync("a", text)], { comment, baseOffset })]);
    const bytes = write(comment.toLowerCase());
    bytes.write(comment, bytes.length - comment.length);
    const path = join(String(dir), "far.zip");
    const fd = fs.openSync(path, "w");
    fs.writeSync(fd, bytes, 0, bytes.length, baseOffset);
    fs.closeSync(fd);
    using archive = ZipFile.openSync(path);
    expect([archive.comment, archive.getSync("a").contentSync().equals(text)]).toEqual([comment, true]);
    expect(() => write(comment)).toThrow(endInComment);
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(endInComment);
  });

  test("entries around the length from which on they are not gathered", async () => {
    const lengths = [0, 1, 65_000, 65_535, 65_536, 65_537, 10, 200_000, 8192, 8193, 5];
    const entries = await Promise.all(lengths.map((length, i) => ZipEntry.create(`${i}`, noise(length, i))));
    const bytes = archiveOf(...entries);
    expect(parse(bytes).map((it, i) => it.data.equals(noise(lengths[i], i)))).toEqual(lengths.map(() => true));
    async function* oneByOne() {
      yield* entries;
    }
    for (const given of [entries, oneByOne()])
      expect((await collect(createZipArchive(given))).equals(bytes)).toBe(true);
    expect(parse(Buffer.concat([...createZipArchiveSync(entries, { baseOffset: 77 })]), { base: 77 })).toHaveLength(11);
  });

  test("an entry is out before the next one is waited for", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    async function* entries() {
      yield ZipEntry.createSync("first", text);
      await promise;
      yield ZipEntry.createSync("second", text);
    }
    const archive = createZipArchive(entries()).once("data", resolve);
    expect(Object.keys(contentsOf(parse(await collect(archive))))).toEqual(["first", "second"]);
  });

  test.each([
    ["entries", () => ZipEntry.createSync("a", noise(70_000))],
    ["entries of archives", () => ZipEntry.read(build([{ name: "a", data: noise(70_000) }, { name: "b" }]))],
    [
      "the same entry again",
      (
        entry => () =>
          entry
      )(ZipEntry.createSync("a", noise(70_000))),
    ],
    ["what is no entry", () => 1],
  ])("a generator that makes %s is stopped when the archive is given up", async (_, make) => {
    const stopped = Promise.withResolvers<number>();
    function* entries(stop = stopped.resolve) {
      let rounds = 0;
      try {
        for (; rounds < 1000; rounds++) yield* [make()].flatMap(made => (made.next ? [...made] : [made]));
      } finally {
        stop(rounds);
      }
    }
    const archive = createZipArchive(entries());
    archive.once("error", () => {}).once("data", () => archive.destroy());
    expect(await stopped.promise).toBeLessThan(50);

    let rounds = 0;
    expect(() => {
      for (const _ of createZipArchiveSync(entries(it => (rounds = it as number)))) throw new Error("given up");
    }).toThrow();
    expect(rounds).toBeLessThan(50);
  });

  test.each([100, 100_000])("%d bytes that do not shrink are copied, unless they were to be stored", async length => {
    const data = noise(length);
    const made = [ZipEntry.createSync("a", data), await ZipEntry.create("b", data, { method: "zstd" })];
    const stored = ZipEntry.createSync("c", data, { method: "store" });
    data.fill(0);
    expect(made.map(entry => [entry.method, entry.contentSync().equals(noise(length))])).toEqual([
      [0, true],
      [0, true],
    ]);
    expect(stored.rawContent.equals(data)).toBe(true);
  });

  test("what cannot be read can be copied", () => {
    const sizes = [zlib.crc32("secret"), 6, 6].map(u32);
    const unknown = field(0x7777, Buffer.from("kept"));
    const entries: Raw[] = [
      { name: "encrypted", data: "secret", flags: 9, behind: Buffer.concat([u32(0x08074b50), ...sizes]) },
      { name: "bzip2", data: "as is", method: 12, extra: unknown, comment: "a comment" },
    ];
    expect(new ZipBuffer(build(entries)).toBufferSync()).toEqual(build(entries));
  });

  test("what zip encrypts on its way to a pipe can be copied", () => {
    const behind = Buffer.concat([0x08074b50, 1, 18, 6].map(u32));
    const entry = { name: "a", compressed: noise(18), flags: 9, crc32: 1, size: 6, behind };
    expect(new ZipBuffer(build([{ ...entry, local: { compressedSize: 6 } }])).toBufferSync()).toEqual(build([entry]));
  });

  test("a copy says once what type it is", () => {
    const symlink = u16(0o120777);
    const extra = Buffer.concat([field(0x6c78, Buffer.of(4), u16(0), symlink), field(0x756e, u32(0), symlink)]);
    const entries: Raw[] = [
      { name: "both", extra },
      { name: "local", local: { extra } },
      { name: "dos", host: 0, mode: ((0o120777 << 16) | 1) >>> 0 },
      { name: "same", host: 0, extra: field(0x756e, u32(0), u16(0o100755)) },
    ];
    const archive = new ZipBuffer(build(entries));
    expect([...archive.values()].map(entry => entry.isFile)).toEqual([true, true, true, true]);
    expect(archive.toBufferSync()).toEqual(
      build([{ name: "both" }, { name: "local" }, { name: "dos", host: 0, mode: (0o777 << 16) | 1 }, entries[3]]),
    );
  });

  test.each([
    [0x000d, 6],
    [0x756e, 0x3fff],
  ])("a copy of entries with as many extra fields as fit: %p", (id, keptInFront) => {
    const extra = Buffer.alloc(4 * 0x3fff, field(id));
    const entries = Array.from({ length: isDebug || isASAN ? 1 : 100 }, (_, i) => ({ name: `${i}`, extra }));
    const copies = entries.map(entry => ({ ...entry, local: { extra: extra.subarray(0, 4 * keptInFront) } }));
    expect(new ZipBuffer(build(entries)).toBufferSync().equals(build(copies))).toBe(true);
  });

  test("a lone surrogate in a name", () => {
    const entry = ZipEntry.createSync("a\ud800", text);
    expect([entry.name, ...new ZipBuffer(archiveOf(entry)).keys()]).toEqual(["a\ufffd", "a\ufffd"]);
  });

  test.each([
    [-1000, 0x000a],
    [1000, 0x5455],
    [2 ** 31 * 1000 - 1000, 0x5455],
    [2 ** 31 * 1000 + 1000, 0x000a],
  ])("an odd second is in a field that holds it: %p", (time, id) => {
    const bytes = archiveOf(ZipEntry.createSync("a", text, { modified: new Date(time) }));
    expect([bytes.readUInt16LE(31), new ZipBuffer(bytes).get("a").modified.getTime()]).toEqual([id, time]);
  });

  test("the MS-DOS time has the offset that the time zone had then", async () => {
    using dir = tempDir("zlib-zip-zone", {});
    const script = `
      const { ZipEntry, ZipBuffer, createZipArchiveSync } = require("node:zlib");
      const times = ["2024-01-01T12:00:00Z", "2024-07-01T12:00:00Z", "1970-01-01T00:00:00Z", "2200-01-01T00:00:00Z"];
      const entries = times.map(time => ZipEntry.createSync(time, Buffer.of(), { modified: new Date(time) }));
      const bytes = Buffer.concat([...createZipArchiveSync(entries)]);
      require("node:fs").writeFileSync("out.zip", bytes);
      for (const entry of new ZipBuffer(bytes).values()) console.log(entry.modified.toISOString());`;
    expect(await run(script, { cwd: String(dir), env: { TZ: "America/New_York" } })).toEqual({
      stdout:
        "2024-01-01T12:00:00.000Z\n2024-07-01T12:00:00.000Z\n1980-01-01T05:00:00.000Z\n2108-01-01T04:59:58.000Z\n",
      stderr: "",
      exitCode: 0,
    });
    expect(parse(fs.readFileSync(join(String(dir), "out.zip"))).map(it => it.dos)).toEqual([
      "2024-01-01T07:00:00.000Z",
      "2024-07-01T08:00:00.000Z",
      "1980-01-01T00:00:00.000Z",
      "2107-12-31T23:59:58.000Z",
    ]);
  });
});

describe.concurrent("a writable ZipFile", () => {
  const original = build(
    [
      { name: "a", data: "a" },
      { name: "b", data: "b" },
    ],
    "comment",
  );
  const onDisk = (path: string) => contentsOf(parse(fs.readFileSync(path), { gaps: true }));

  test("hands out the same entry until it is replaced", async () => {
    using dir = tempDir("zlib-zip-identity", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    await using archive = await ZipFile.open(path, { writable: true });
    const [a, b] = archive.valuesSync();
    await archive.add("c", Buffer.from("c"));
    archive.addSync("b", Buffer.from("new"));
    await archive.delete("c");
    expect([archive.getSync("a") === a, archive.getSync("b") === b]).toEqual([true, false]);
    expect([a, b, archive.getSync("b")].map(it => it.contentSync().toString())).toEqual(["a", "b", "new"]);
    expect(onDisk(path)).toEqual({ a: "a", b: "new" });
    expect(archive.comment).toBe("comment");
  });

  test("takes operations in the order of the calls", async () => {
    using dir = tempDir("zlib-zip-order", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    const archive = await ZipFile.open(path, { writable: true });
    const results = await Promise.allSettled([
      archive.add("c", counting(100_000)),
      archive.addEntry(ZipEntry.createStream("bad", [1])),
      archive.delete("c"),
      archive.addEntry(ZipEntry.createStream("c", pieces(text, 100))),
      archive.addEntry(archive.values().next().value),
      archive.delete("a"),
      archive.close(),
    ]);
    expect(results.map(it => it.status[0]).join("")).toBe("frffrff");
    expect(onDisk(path)).toEqual({ b: "b", c: text.toString() });
  });

  test("reads from itself for what was asked before close()", async () => {
    using dir = tempDir("zlib-zip-close", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    const archive = await ZipFile.open(path, { writable: true });
    const [a, b] = archive.valuesSync();
    const pending = [archive.addEntry(a), archive.addEntry(ZipEntry.createStream("c", b.contentIterator()))];
    const closed = archive.close();
    expect(() => archive.has("a")).toThrow(code("ERR_INVALID_STATE"));
    expect([archive.close() === closed, archive.closeSync()]).toEqual([true, undefined]);
    await Promise.all([...pending, closed]);
    expect(() => a.contentSync()).toThrow(code("ERR_INVALID_STATE"));
    expect(onDisk(path)).toEqual({ a: "a", b: "b", c: "b" });
  });

  test("copies an entry of its own and one of another file", async () => {
    const data = counting(MiB + 1);
    using dir = tempDir("zlib-zip-copy", { "in.zip": original, "other.zip": build([{ name: "big", data }]) });
    const path = join(String(dir), "in.zip");
    using archive = ZipFile.openSync(path, { writable: true });
    using other = ZipFile.openSync(join(String(dir), "other.zip"));
    await archive.addEntry(archive.getSync("a"));
    archive.addEntrySync(archive.getSync("b"));
    await archive.addEntry(other.getSync("big"));
    archive.addEntrySync(other.getSync("big"));
    expect(archive.getSync("big").contentSync().equals(data)).toBe(true);
    expect(parse(fs.readFileSync(path), { gaps: true }).map(it => it.data.length)).toEqual([1, 1, data.length]);
  });

  test.skipIf(isDebug || isASAN)("finds the data of a streamed entry that has turned out to need Zip64", async () => {
    using dir = tempDir("zlib-zip-grown", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    await using archive = await ZipFile.open(path, { writable: true });
    const zeros = Buffer.alloc(16 * MiB);
    await archive.addEntry(ZipEntry.createStream("big", Array(256).fill(zeros), { method: "zstd" }));
    using reopened = ZipFile.openSync(path);
    expect(reopened.getSync("big").size).toBe(2 ** 32);
    expect(archive.compactSync().equals(reopened.compactSync())).toBe(true);
  });

  test("is not written to if there is nothing to write", async () => {
    const padded = Buffer.concat([original, Buffer.alloc(100)]);
    using dir = tempDir("zlib-zip-untouched", { "in.zip": padded });
    const path = join(String(dir), "in.zip");
    using archive = ZipFile.openSync(path, { writable: true });
    const invalid = ZipEntry.createSync("c", text, { modified: new Date(NaN) });
    expect(() => archive.addEntrySync(invalid)).toThrow(code("ERR_INVALID_ARG_VALUE"));
    expect(await rejection(archive.addEntry(invalid))).toEqual(code("ERR_INVALID_ARG_VALUE"));
    expect(() => archive.addEntrySync(ZipEntry.createStream("c", []))).toThrow(code("ERR_INVALID_STATE"));
    expect([archive.deleteSync("c"), await archive.delete("c")]).toEqual([false, false]);
    expect(fs.readFileSync(path).equals(padded)).toBe(true);
  });

  test("is as before after a write that failed", async () => {
    using dir = tempDir("zlib-zip-restore", { "in.zip": original });
    const script = `
      const fs = require("node:fs");
      const { ZipFile } = require("node:zlib");
      const before = fs.readFileSync("in.zip");
      const archive = ZipFile.openSync("in.zip", { writable: true });
      const { write, writeSync } = fs;
      let left;
      fs.writeSync = (fd, buffer, offset, length, position) => {
        if (left-- !== 0) return writeSync(fd, buffer, offset, length, position);
        writeSync(fd, Buffer.alloc(10), 0, 10, position);
        throw new Error("failed");
      };
      fs.write = (fd, buffer, offset, length, position, callback) => {
        if (left-- !== 0) return write(fd, buffer, offset, length, position, callback);
        write(fd, Buffer.alloc(10), 0, 10, position, () => callback(new Error("failed")));
      };
      for (const [name, writes] of [["delete", 1], ["deleteSync", 1], ["add", 3], ["addSync", 3]]) {
        for (let i = 0; i < writes; i++) {
          left = i;
          const error = await (async () => archive[name]("a", Buffer.from("new")))().catch(error => error);
          console.log(name, error.message, fs.readFileSync("in.zip").equals(before), [...archive.keys()].join());
        }
      }`;
    const line = (name: string) => `${name} failed true a,b\n`;
    expect(await run(script, { cwd: String(dir) })).toEqual({
      stdout: ["delete", "deleteSync", "add", "add", "add", "addSync", "addSync", "addSync"].map(line).join(""),
      stderr: "",
      exitCode: 0,
    });
  });

  test.each([
    ["add", "close"],
    ["addSync", "closeSync"],
    ["delete", "closeSync"],
    ["deleteSync", "close"],
  ])("is put back when it is closed, if %s() could not, or %s() says so", async (change, close) => {
    using dir = tempDir("zlib-zip-restore", { "in.zip": original });
    const script = `
      const fs = require("node:fs");
      const { ZipFile } = require("node:zlib");
      const before = fs.readFileSync("in.zip");
      const { writeSync } = fs;
      let failures, used;
      fs.writeSync = (fd, buffer, offset, length, position) => {
        used = fd;
        if (failures-- <= 0) return writeSync(fd, buffer, offset, length, position);
        writeSync(fd, Buffer.alloc(10), 0, 10, position);
        throw new Error("failed with " + failures + " to go");
      };
      fs.write = (fd, ...rest) => {
        const callback = rest.pop();
        try {
          process.nextTick(callback, null, fs.writeSync(fd, ...rest));
        } catch (error) {
          process.nextTick(callback, error);
        }
      };
      const outcome = run => (async () => run())().then(() => "done", error => error.code ?? error.message);
      for (failures of [2, 3]) {
        const archive = ZipFile.openSync("in.zip", { writable: true });
        console.log(await outcome(() => archive.${change}("a", Buffer.from("new"))));
        console.log(await outcome(() => archive.${close}()), await outcome(() => fs.fstatSync(used)));
        console.log(fs.readFileSync("in.zip").equals(before));
      }`;
    expect(await run(script, { cwd: String(dir) })).toEqual({
      stdout: "failed with 1 to go\ndone EBADF\ntrue\nfailed with 2 to go\nfailed with 0 to go EBADF\nfalse\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test("rejects once if fs.write() throws and calls back as well", async () => {
    using dir = tempDir("zlib-zip-throws", { "in.zip": original });
    const script = `
      const fs = require("node:fs");
      const archive = require("node:zlib").ZipFile.openSync("in.zip", { writable: true });
      const { write } = fs;
      fs.write = (...args) => {
        fs.write = write;
        process.nextTick(args.at(-1), new Error("called back"));
        throw new Error("thrown");
      };
      console.log(await archive.add("c", Buffer.from("new")).catch(error => error.message));`;
    expect(await run(script, { cwd: String(dir) })).toEqual({ stdout: "thrown\n", stderr: "", exitCode: 0 });
  });

  test("is intact if a buffer is detached while it is written", async () => {
    using dir = tempDir("zlib-zip-detached", { "in.zip": original });
    const script = `
      const fs = require("node:fs");
      const { ZipFile } = require("node:zlib");
      const archive = ZipFile.openSync("in.zip", { writable: true });
      const { write } = fs;
      for (const [name, most] of [["whole", Infinity], ["half", 50_000]]) {
        const data = new Uint8Array(100_000);
        fs.write = (fd, buffer, offset, length, position, callback) =>
          write(fd, buffer, offset, Math.min(length, most), position, (...result) => {
            if (buffer.length === 100_000) data.buffer.transfer();
            callback(...result);
          });
        console.log(await archive.add(name, data, { method: "store" }).then(it => it.size, error => error.name));
      }`;
    expect(await run(script, { cwd: String(dir) })).toEqual({
      stdout: "100000\nRangeError\n",
      stderr: "",
      exitCode: 0,
    });
    expect(Object.keys(onDisk(join(String(dir), "in.zip")))).toEqual(["a", "b", "whole"]);
  });

  test.each([
    ["delete", false],
    ["deleteSync", false],
    ["delete", true],
    ["deleteSync", true],
  ])("%s() keeps the end of another archive out of reach (opened again: %p)", async (method, isOpenedAgain) => {
    using dir = tempDir("zlib-zip-another", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    await using archive = await ZipFile.open(path, { writable: true });
    archive.addSync("long", Buffer.alloc(0), { comment: Buffer.alloc(60_000, "c").toString() });
    const headerLength = directoryOf(archiveOf(ZipEntry.createSync("c", Buffer.alloc(0), stored)));
    const start = directoryOf(fs.readFileSync(path)) + headerLength;
    archive.addSync("c", Buffer.concat([archiveAt(start), Buffer.alloc(20_000)]), stored);
    const before = directoryOf(fs.readFileSync(path));
    await using again = await ZipFile[method === "delete" ? "open" : "openSync"](path, { writable: true });
    const used = isOpenedAgain ? again : archive;
    expect(await used[method]("long")).toBe(true);
    expect(directoryOf(fs.readFileSync(path)) - before).toBe(69_729);
    expect([...new ZipBuffer(fs.readFileSync(path)).keys()]).toEqual(["a", "b", "c"]);
    used.addSync("d", Buffer.alloc(70_000), stored);
    expect(directoryOf(fs.readFileSync(path)) - before).toBe(headerLength + 70_000);
  });

  test("does not become something that cannot be opened", async () => {
    const comment = Buffer.from(upToTheEnd);
    for (const countAt of [8, 10, 30, 32]) comment[countAt] = 1;
    const original = build([{ name: "a" }, { name: "b", flags: 0, comment }, { name: "last" }]);
    using dir = tempDir("zlib-zip-another", { "in.zip": original });
    const path = join(String(dir), "in.zip");
    using archive = ZipFile.openSync(path, { writable: true });
    expect(() => archive.addSync("c", text, { comment: upToTheEnd })).toThrow(ambiguous);
    expect(fs.readFileSync(path)).toEqual(original);
    expect(await rejection(archive.add("c", text, { comment: upToTheEnd }))).toEqual(ambiguous);
    expect(fs.readFileSync(path)).toEqual(original);

    fs.appendFileSync(path, "behind");
    const before = fs.readFileSync(path);
    expect(() => archive.deleteSync("last")).toThrow(ambiguous);
    expect(await rejection(archive.delete("last"))).toEqual(ambiguous);
    expect([fs.readFileSync(path).equals(before), [...archive.keys()]]).toEqual([true, ["a", "b", "last"]]);
  });

  test("needs an end that it can write behind entries that stay where they are", () => {
    using dir = tempDir("zlib-zip-kept", {
      "in.zip": build([{ name: "a", flags: 0, comment: upToTheEnd }, { name: "last" }]),
    });
    const path = join(String(dir), "in.zip");
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(ambiguous);
    using archive = ZipFile.openSync(path);
    expect([...new ZipBuffer(archive.compactSync()).keys()]).toEqual(["a", "last"]);
  });

  test("needs an end that it can write again", async () => {
    const signed = relisted(build([{ name: "a", comment: upToTheEnd }]), it => [it, u32(0x05054b50), u16(0)]);
    using dir = tempDir("zlib-zip-again", { "in.zip": signed });
    const path = join(String(dir), "in.zip");
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(ambiguous);
    expect(await rejection(ZipFile.open(path, { writable: true }))).toEqual(ambiguous);
    using archive = ZipFile.openSync(path);
    expect([...archive.keys()]).toEqual(["a"]);
    expect(() => archive.compactSync()).toThrow(ambiguous);
    expect(await rejection(collect(archive.compact()))).toEqual(ambiguous);
  });

  test.each(["add", "addSync"])("is put back if %s() cannot read what it has written", async add => {
    using dir = tempDir("zlib-zip-unreadable", { "in.zip": original });
    const script = `
      const fs = require("node:fs");
      const { ZipFile } = require("node:zlib");
      const before = fs.readFileSync("in.zip");
      const fd = fs.openSync("in.zip");
      fs.closeSync(fd);
      const archive = ZipFile.openSync("in.zip", { writable: true });
      fs.closeSync(fd);
      console.log(fs.openSync("in.zip", fs.constants.O_WRONLY) === fd);
      const error = await (async () => archive.${add}("c", Buffer.from("new")))().catch(error => error);
      console.log(error.syscall, fs.readFileSync("in.zip").equals(before));
      await archive.close();`;
    expect(await run(script, { cwd: String(dir) })).toEqual({ stdout: "true\nread true\n", stderr: "", exitCode: 0 });
  });

  test("needs a directory that it can write again", async () => {
    const bytes = build([{ name: "a", method: 8, size: 0xffffffff, extra: field(0x7777, Buffer.alloc(0xffff - 4)) }]);
    using dir = tempDir("zlib-zip-again", { "in.zip": bytes });
    const path = join(String(dir), "in.zip");
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(code("ERR_ZIP_ENTRY_TOO_LARGE"));
    expect(await rejection(ZipFile.open(path, { writable: true }))).toEqual(code("ERR_ZIP_ENTRY_TOO_LARGE"));
    using archive = ZipFile.openSync(path);
    expect([...archive.keys()]).toEqual(["a"]);
  });

  test("needs the directory behind the entries", async () => {
    const usual = build([{ name: "a", data: "a", offset: 4 + 47 }]);
    const end = Buffer.from(usual.subarray(-22));
    end.writeUInt32LE(4, 16);
    const bytes = Buffer.concat([u32(0), usual.subarray(32, -22), usual.subarray(0, 32), end]);
    using dir = tempDir("zlib-zip-front", { "in.zip": bytes });
    const path = join(String(dir), "in.zip");
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(code("ERR_ZIP_UNSUPPORTED_FEATURE"));
    expect(await rejection(ZipFile.open(path, { writable: true }))).toEqual(code("ERR_ZIP_UNSUPPORTED_FEATURE"));
    using archive = ZipFile.openSync(path);
    expect(contentsOf(parse(archive.compactSync()))).toEqual({ a: "a" });
  });

  // NTFS fills in what is not written.
  test.skipIf(isWindows)("gets Zip64 if its offsets were cut to 32 bits, and is left alone if its sizes were", () => {
    using dir = tempDir("zlib-zip-wrapped", {});
    const path = join(String(dir), "in.zip");
    const seen = () => {
      using archive = ZipFile.openSync(path);
      return [...archive.valuesSync()].map(it => (it.size < 100 ? it.contentSync().toString() : it.compressedSize));
    };
    writeWithoutZip64(path, ["first", 3e9, 3e9, "last"]);
    {
      using archive = ZipFile.openSync(path, { writable: true });
      archive.addSync("added", Buffer.from("added"));
    }
    expect(seen()).toEqual(["first", 3e9, 3e9, "last", "added"]);

    writeWithoutZip64(path, ["first", 2 ** 32 + 70_000, "last"]);
    expect(seen()).toEqual(["first", 2 ** 32 + 70_000, "last"]);
    expect(() => ZipFile.openSync(path, { writable: true })).toThrow(code("ERR_ZIP_UNSUPPORTED_FEATURE"));
  });
});

describe.concurrent("zipFiles()", () => {
  test("keeps the order, whatever the sizes", async () => {
    const lengths = Array.from({ length: 40 }, (_, i) => [0, 10, 9000, 70_000][i % 4]);
    lengths[5] = MiB;
    lengths[6] = MiB + 1;
    using dir = tempDir("zlib-zip-files", Object.fromEntries(lengths.map((length, i) => [`${i}`, counting(length)])));
    const pairs = lengths.map((_, i) => [join(String(dir), `${i}`), `f${i}`] as const);
    const [first, ...others] = await Promise.all(
      [pairs, new Map(pairs), pairs.values()].map(files => collect(zipFiles(files))),
    );
    expect(others.map(it => it.equals(first))).toEqual([true, true]);
    const entries = parse(first);
    expect(entries.map(it => [it.name, it.data.equals(counting(it.data.length)), it.data.length])).toEqual(
      lengths.map((length, i) => [`f${i}`, true, length]),
    );
    expect(entries.filter(it => it.flags & 8).map(it => it.name)).toEqual(["f6"]);
  });

  test("is done with a file when it asks a generator for the next", async () => {
    using dir = tempDir("zlib-zip-files", {});
    const path = join(String(dir), "reused");
    function* files() {
      for (const length of [5, MiB + 1, 6]) {
        fs.writeFileSync(path, Buffer.alloc(length, "x"));
        yield [path, `${length}`];
      }
    }
    expect(parse(await collect(zipFiles(files()))).map(it => it.data.length)).toEqual([5, MiB + 1, 6]);
  });

  test("reports the first file that fails", async () => {
    using dir = tempDir("zlib-zip-files", { a: "a" });
    const pairs = ["a", "missing", "a", "also missing"].map(name => [join(String(dir), name), name]);
    expect(await rejection(collect(zipFiles(pairs)))).toMatchObject({ code: "ENOENT", path: pairs[1][0] });
  });

  test("takes a large file as long as it was when it was opened", async () => {
    using dir = tempDir("zlib-zip-files", { a: counting(2 * MiB) });
    const path = join(String(dir), "a");
    const archive = zipFiles([[path, "a"]]).once("data", () => fs.appendFileSync(path, "more"));
    expect(parse(await collect(archive))[0].data).toHaveLength(2 * MiB);
  });

  test.skipIf(!isPosix).each([
    [2 ** 32 - 2 * MiB, 20],
    [2 ** 32 - MiB / 2, 45],
  ])("a file of %p bytes needs version %p", async (size, version) => {
    using dir = tempDir("zlib-zip-files", { a: "" });
    fs.truncateSync(join(String(dir), "a"), size);
    const archive = zipFiles([[join(String(dir), "a"), "a"]]);
    const [header] = await once(archive, "data");
    archive.destroy();
    expect(header.readUInt16LE(4)).toBe(version);
  });

  test("a file that does not shrink grows by less than half a MiB in 4 GiB", async () => {
    // It repeats itself further back than Deflate looks.
    using dir = tempDir("zlib-zip-files", { a: Buffer.alloc(2 * MiB, noise(50_000)) });
    const [{ compressedSize }] = parse(await collect(zipFiles([[join(String(dir), "a"), "a"]])));
    expect(compressedSize).toBeWithin(2 * MiB, 2 * MiB + (2 * MiB) / 8192);
  });

  test("does not round the time up", async () => {
    using dir = tempDir("zlib-zip-files", { a: "a" });
    fs.utimesSync(join(String(dir), "a"), 1_700_000_001.9999, 1_700_000_001.9999);
    const bytes = await collect(zipFiles([[join(String(dir), "a"), "a"]]));
    expect(+new ZipBuffer(bytes).get("a").modified).toBe(1_700_000_001_000);
  });

  test.skipIf(!isPosix)("keeps the bytes of the target of a symlink", async () => {
    using dir = tempDir("zlib-zip-files", {});
    const target = isLinux ? Buffer.of(0x61, 0xff) : Buffer.from("é");
    fs.symlinkSync(target, join(String(dir), "link"));
    const bytes = await collect(zipFiles([[join(String(dir), "link"), "link"]], { followSymlinks: false }));
    expect(parse(bytes)).toMatchObject([{ data: target, mode: expect.any(Number), method: 0 }]);
  });

  test.skipIf(!isPosix)("does not open what is not a regular file", async () => {
    using dir = tempDir("zlib-zip-files", {});
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo);
    const { O_WRONLY, O_NONBLOCK } = fs.constants;
    expect(await rejection(collect(zipFiles([[fifo, "a"]])))).toEqual(code("ERR_ZIP_UNSUPPORTED_FEATURE"));
    expect(() => fs.openSync(fifo, O_WRONLY | O_NONBLOCK)).toThrow(code("ENXIO"));
  });

  test.skipIf(!isLinux)("reads a file that has no size until it is read", async () => {
    const [{ data }] = parse(await collect(zipFiles([["/proc/version", "version"]])));
    expect(data.toString()).toBe(fs.readFileSync("/proc/version", "utf8"));
    // All of it is more than there is memory.
    const endless = zipFiles([["/proc/self/pagemap", "pagemap"]]);
    const [header] = await once(endless, "data");
    endless.destroy();
    expect(header.readUInt16LE(6) & 8).toBe(8);
  });
});

test.concurrent.skipIf(!canMount)("a file that is longer than a number can tell", async () => {
  using dir = tempDir("zlib-zip-huge", { tmpfs: {} });
  const script = `
    const { ZipFile, zipFiles } = require("node:zlib");
    for await (const header of zipFiles([["tmpfs/huge", "huge"]])) {
      console.log(header.readUInt32LE(22) === 0xffffffff);
      break;
    }
    console.log(await ZipFile.open("tmpfs/huge").catch(error => error.message));`;
  const mount = `mount -t tmpfs tmpfs tmpfs && truncate -s ${2 ** 53} tmpfs/huge && exec "$0" "$@"`;
  expect(await run(script, { cwd: String(dir), through: ["unshare", "-Urm", "/bin/sh", "-c", mount] })).toEqual({
    stdout: "true\ninvalid ZIP archive: 64-bit field exceeds the safe integer range\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("options that nobody has passed are not looked up in Object.prototype", async () => {
  using dir = tempDir("zlib-zip-prototype", { "a": "a", "in.zip": build([{ name: "a" }]) });
  const script = `
    const { ZipBuffer, ZipFile, zipFiles } = require("node:zlib");
    const archive = ZipFile.openSync("in.zip");
    const before = archive.compactSync();
    Object.prototype.comment = "inherited";
    Object.prototype.baseOffset = 5;
    console.log(archive.compactSync().equals(before), Buffer.concat(await archive.compact().toArray()).equals(before));
    console.log(new ZipBuffer(Buffer.concat(await zipFiles([["a", "a"]]).toArray())).get("a").comment === "");`;
  expect(await run(script, { cwd: String(dir) })).toEqual({ stdout: "true true\ntrue\n", stderr: "", exitCode: 0 });
});

test.concurrent.skipIf(!isPosix)("no file is left open", async () => {
  using dir = tempDir("zlib-zip-fds", { "large": counting(MiB + 1), "in.zip": build([{ name: "a" }]), "bad.zip": "x" });
  const script = `
    const fs = require("node:fs");
    const { once } = require("node:events");
    const { ZipFile, zipFiles } = require("node:zlib");
    const count = () => fs.readdirSync("/dev/fd").length;
    const files = Array.from({ length: 30 }, (_, i) => ["large", "f" + i]);
    const settled = async (name, slack = 0) => {
      while (count() > before + slack) {
        if (slack) Bun.gc(true);
        await new Promise(setImmediate);
      }
      console.log(name);
    };
    await fs.promises.stat(".");
    const before = count();

    let archive = zipFiles(files);
    await once(archive, "data");
    archive.destroy();
    await settled("destroyed");
    await zipFiles([files[0], ["missing", "a"], ...files]).toArray().catch(() => {});
    await settled("failed");
    await zipFiles([["large", "dir/"]]).toArray().catch(() => {});
    await settled("refused");
    await ZipFile.open("bad.zip").catch(() => {});
    try { ZipFile.openSync("bad.zip"); } catch {}
    await settled("invalid");
    for (let i = 0; i < 30; i++) ZipFile.openSync("in.zip");
    await settled("collected", 5);`;
  expect(await run(script, { cwd: String(dir) })).toEqual({
    stdout: "destroyed\nfailed\nrefused\ninvalid\ncollected\n",
    stderr: "",
    exitCode: 0,
  });
});

test.concurrent("an entry keeps the file open when nothing else refers to it", async () => {
  using dir = tempDir("zlib-zip-kept", { "in.zip": build([{ name: "a", data: "a" }]) });
  const entries = Array.from({ length: 10 }, () => ZipFile.openSync(join(String(dir), "in.zip")));
  const kept = entries.splice(0).map(archive => archive.getSync("a"));
  for (let i = 0; i < 3; i++) {
    Bun.gc(true);
    await new Promise(setImmediate);
  }
  expect(kept.map(entry => entry.contentSync().toString()).join("")).toBe("aaaaaaaaaa");
});

test.concurrent("built-in methods that the program has replaced are not called", async () => {
  using dir = tempDir("zlib-zip-tamper", { a: "a" });
  const script = `
    const { ZipBuffer, ZipEntry, ZipFile, createZipArchiveSync } = require("node:zlib");
    const { writeFileSync } = require("node:fs");
    const data = Buffer.alloc(20_000, "x");
    const replaced = [
      [Map.prototype, "get", "set", "has", "delete", "clear", "keys"],
      [Array.prototype, "push", "shift"],
      [Buffer, "from", "alloc", "allocUnsafe", "concat", "byteLength", "isBuffer"],
      [Buffer.prototype, "subarray", "slice"],
      [Date.prototype, "getTime"],
      [String.prototype, "charCodeAt", "endsWith", "toWellFormed"],
      [Function.prototype, "call", "apply"],
      [JSON, "stringify"],
      [Math, "min", "floor"],
    ];
    for (const [object, ...names] of replaced) {
      for (const name of names) object[name] = () => { throw new Error(name); };
    }
    const [end] = createZipArchiveSync([]);
    const archive = new ZipBuffer(end);
    await archive.add("a", data, { modified: new Date(), comment: "c" });
    archive.addEntry(ZipEntry.createStream("b", [data]));
    writeFileSync("out.zip", await archive.toBuffer());
    const file = await ZipFile.open("out.zip", { writable: true });
    await file.add("c", data);
    file.deleteSync("a");
    let length = 0;
    for await (const entry of file) length += (await entry.content()).length;
    for await (const chunk of file.getSync("b").contentIterator()) length += chunk.length;
    console.log(length, new ZipBuffer(file.compactSync()).size);
    await file.close();`;
  expect(await run(script, { cwd: String(dir) })).toEqual({ stdout: "60000 2\n", stderr: "", exitCode: 0 });
});

test.concurrent("a Worker that is terminated in the middle", async () => {
  using dir = tempDir("zlib-zip-worker", {
    "in.zip": build([{ name: "a", data: counting(2 * MiB), method: 8 }]),
    "worker.js": `
      const { ZipEntry, ZipFile, createZipArchive } = require("node:zlib");
      const entry = ZipFile.openSync("in.zip").getSync("a");
      const data = entry.contentSync();
      for (let i = 0; i < 4; i++) {
        entry.content();
        entry.contentIterator().next();
        ZipFile.open("in.zip");
        ZipEntry.create("b", data);
        createZipArchive([ZipEntry.createStream("c", [data])]).resume();
      }
      postMessage("started");`,
  });
  const script = `
    const worker = new Worker("./worker.js");
    await new Promise(resolve => (worker.onmessage = resolve));
    worker.terminate();
    await new Promise(resolve => worker.addEventListener("close", resolve));
    console.log("closed");`;
  expect(await run(script, { cwd: String(dir) })).toEqual({ stdout: "closed\n", stderr: "", exitCode: 0 });
});
