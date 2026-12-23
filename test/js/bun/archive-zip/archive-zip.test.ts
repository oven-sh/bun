import { describe, expect, test } from "bun:test";
import {
  bunEnv,
  bunExe,
  isAndroid,
  isASAN,
  isDebug,
  isLinux,
  isMacOS,
  isPosix,
  isRoot,
  isWindows,
  libcPathForDlopen,
  substDrive,
  tempDir,
} from "harness";
import { mkfifo } from "mkfifo";
import { once } from "node:events";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { freemem, constants as osConstants } from "node:os";
import { join } from "node:path";
import { constants, crc32, deflateRawSync, gunzipSync, zstdCompressSync } from "node:zlib";
import {
  aesField,
  archiveAt,
  build,
  buildTar,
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
  winZipAes,
  writeWithoutZip64,
  zipCrypto,
  type Raw,
} from "./zip";

const MiB = 1024 * 1024;
const zip = { format: "zip" } as const;
const text = Buffer.alloc(2000, "some text that repeats. ").toString();
const umask = process.umask();
const permissions = (path: string) => lstatSync(path).mode & 0o7777;
const listing = (dir: string) =>
  (readdirSync(dir, { recursive: true }) as string[]).map(path => path.replaceAll("\\", "/").normalize()).sort();
const texts = async (archive: Bun.Archive, glob?: string | string[]) =>
  Object.fromEntries(
    await Promise.all([...(await archive.files(glob))].map(async ([name, file]) => [name, await file.text()])),
  );
function modesIn(archive: Uint8Array) {
  if (archive[0] === 0x50) return Object.fromEntries(parse(archive).map(it => [it.name, it.mode & 0o7777]));
  const tar = Buffer.from(archive[0] === 0x1f ? gunzipSync(archive) : archive);
  const modes: Record<string, number> = {};
  const field = (at: number, length: number) => tar.toString("latin1", at, at + length).split("\0")[0];
  for (let at = 0; tar[at]; at += 512 + Math.ceil(parseInt(field(at + 124, 12), 8) / 512) * 512) {
    modes[field(at, 100)] = parseInt(field(at + 100, 8), 8);
  }
  return modes;
}
async function run(cmd: string[], cwd: string, env = bunEnv) {
  await using proc = Bun.spawn({ cmd, cwd, env, stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, exitCode };
}
// Mounting needs a private user and mount namespace. Skipped where those are turned off, as in most containers.
const canMount =
  isLinux &&
  Bun.which("unshare") !== null &&
  Bun.spawnSync({ cmd: ["unshare", "-Urm", "true"], stdout: "ignore", stderr: "ignore" }).exitCode === 0;
const failure = (promise: Promise<unknown>) =>
  promise.then(
    value => ({ resolved: value }),
    ({ code, message }) => ({ code, message }),
  );

describe.each(await madeByOthers())("$name", ({ bytes, options, usualMode, ...has }) => {
  const { hasModes, hasDirectory, hasLink, hasPreciseTime } = has;

  test.concurrent("files()", async () => {
    const files = await new Bun.Archive(bytes, options).files();
    expect([...files.keys()].sort()).toEqual(Object.keys(tree).sort());
    for (const [name, file] of files) {
      expect(file.name).toBe(name);
      expect(Buffer.from(await file.arrayBuffer()).equals(tree[name][0])).toBe(true);
      if (hasPreciseTime) expect(file.lastModified).toBe(treeModified);
      // bun test runs in UTC.
      else expect(Math.abs(file.lastModified - treeModified)).toBe(1000);
    }
  });

  test.concurrent("extract() from a file", async () => {
    using dir = tempDir("zip-others", { "in.zip": bytes });
    const out = join(String(dir), "out");
    await new Bun.Archive(Bun.file(join(String(dir), "in.zip")), options).extract(out);
    const expected = [...Object.keys(tree), "bin", "nested", "nested/deep", "ünï"];
    if (hasDirectory) expected.push("dir");
    if (hasLink && isPosix) expected.push("link");
    expect(listing(out)).toEqual(expected.sort());
    for (const [name, [data, mode]] of Object.entries(tree)) {
      expect(readFileSync(join(out, name)).equals(data)).toBe(true);
      if (isPosix) expect(permissions(join(out, name))).toBe((hasModes ? mode : usualMode) & ~umask);
    }
    if (hasLink && isPosix) expect(readlinkSync(join(out, "link"))).toBe("hello.txt");
    for (const [name, file] of await new Bun.Archive(bytes, options).files()) {
      expect(lstatSync(join(out, name)).mtimeMs).toBe(file.lastModified);
    }
  });
});

/** Changes some of the zeros that `archive` stores under one letter, so that its first block is the header of a tarball. */
function likeTarball(archive: Uint8Array, checksum: "digits" | "blank") {
  const bytes = Buffer.from(archive);
  const start = 31 + bytes.readUInt16LE(28);
  const data = bytes.subarray(start, start + bytes.readUInt32LE(22));
  const block = new Int8Array(bytes.buffer, bytes.byteOffset, 512);
  const sum = (from: number, length: number) => block.subarray(from, from + length).reduce((sum, it) => sum + it, 0);
  const [counter, ...crcs] = [80, 14, start + data.length + 16];
  for (const at of crcs) bytes.writeUInt32LE(0, at);
  if (checksum === "digits") {
    bytes.write("ustar\x0000", 257);
    bytes.write("x", 345);
  } else {
    bytes.fill(0x80, 90, 90 + Math.round((sum(0, 512) + 256) / 128));
  }
  // The checksum covers the CRC-32, which covers the checksum.
  const rest = sum(0, 512) + 256;
  for (let i = 0; i < 100_000; i++) {
    const expected = checksum === "digits" ? rest + (i % 64) : 0;
    if (checksum === "digits") bytes.write(expected.toString(8).padStart(6, "0") + "\0 ", 148);
    bytes.writeUInt32LE(i, counter);
    for (const at of crcs) bytes.writeUInt32LE(crc32(data), at);
    if ([counter, ...crcs].reduce((all, at) => all + sum(at, 4), rest) === expected) return { data, bytes };
  }
  throw new Error("no checksum fits");
}

test.concurrent.each(peculiarities())("what is written by %s", async (_, bytes, files) => {
  using dir = tempDir("zip-peculiar", { "in.zip": bytes });
  const out = join(String(dir), "out");
  expect(Object.entries(await texts(new Bun.Archive(bytes)))).toEqual(Object.entries(files));
  for (const name in files) expect(await texts(new Bun.Archive(bytes), name)).toEqual({ [name]: files[name] });
  await new Bun.Archive(Bun.file(join(String(dir), "in.zip"))).extract(out);
  const onDisk = listing(out).filter(name => lstatSync(join(out, name)).isFile());
  expect(Object.fromEntries(onDisk.map(name => [name, readFileSync(join(out, name), "utf8")]))).toEqual(files);
});

test("what is written by Erlang, which has counted disks from 1", async () => {
  expect(await texts(new Bun.Archive(build([{ name: "a", data: "a", disk: 1 }])))).toEqual({ a: "a" });
});

describe.concurrent("an archive whose numbers are cut to 32 bits, as by macOS", () => {
  const wrap = 2 ** 32;

  // NTFS fills in what is not written.
  test.skipIf(isWindows).each([
    ["files that add up to more", [3e9, 3e9]],
    ["a file that is longer", [wrap + 70_000]],
    ["a file that is several times as long", [3 * wrap + 5]],
  ])("with %s", async (_, lengths) => {
    using dir = tempDir("zip-wrapped", {});
    const path = join(String(dir), "in.zip");
    writeWithoutZip64(path, ["first.txt", ...lengths, "last.txt"]);
    expect(await texts(new Bun.Archive(Bun.file(path)), "*.txt")).toEqual({
      "first.txt": "first.txt",
      "last.txt": "last.txt",
    });
  });

  const zeros = Buffer.alloc(16 * MiB);
  const part = deflateRawSync(zeros, { finishFlush: constants.Z_FULL_FLUSH });
  const compressed = Buffer.concat([...Array(257).fill(part), deflateRawSync("")]);
  const sum = 0x44af3ba2;

  test("is taken at its word next to what compresses better than Deflate", async () => {
    const entries = [
      { name: "a", method: 8, size: zeros.length, crc32: sum, compressed },
      { name: "b", method: 93 },
    ];
    expect(await failure(new Bun.Archive(build(entries)).files())).toEqual({
      code: "ERR_ZIP_ENTRY_CORRUPT",
      message: `ZIP entry is corrupt: entry "a" inflates beyond its declared size of ${zeros.length} bytes`,
    });
  });

  describe("with maxExtractedSize, a file is not read further than its header says", () => {
    const beyond = (name: string, size = zeros.length) => ({
      code: "ERR_ARCHIVE_TOO_LARGE",
      message: `entry "${name}" inflates beyond its declared size of ${size} bytes, and maxExtractedSize allows no more than that`,
    });

    // The file is 4 GiB longer than the 16 MiB that its header has room for. No file can get longer than 64 MiB here.
    test.skipIf(!isPosix)("which is all that is written", async () => {
      using dir = tempDir("zip-wrapped", {
        "in.zip": build([{ name: "a", method: 8, size: zeros.length, crc32: sum, compressed }]),
      });
      const script = `
        const archive = new Bun.Archive(Bun.file("in.zip"), { maxExtractedSize: ${zeros.length + wrap} });
        console.log(await archive.extract("out").catch(error => error.code + ": " + error.message));`;
      // Blocks of 512 bytes. The sh of macOS counts blocks of 1024. SIGXFSZ must not end the child.
      const limited = `trap '' XFSZ; ulimit -f ${(4 * zeros.length) / (isMacOS ? 1024 : 512)} && exec "$@"`;
      const { code, message } = beyond("a");
      expect(await run(["sh", "-c", limited, "sh", bunExe(), "-e", script], String(dir))).toEqual({
        stdout: `${code}: ${message}\n`,
        stderr: "",
        exitCode: 0,
      });
      expect(listing(String(dir))).toEqual(["in.zip", "out"]);
    });

    // 20 MiB where the header says 16 MiB.
    const longer = (name: string): Raw => ({
      name,
      method: 8,
      size: zeros.length,
      compressed: deflateRawSync(Buffer.alloc(20 * MiB, "a"), { level: 0 }),
    });

    test("whichever of the files is read first", async () => {
      using dir = tempDir("zip-wrapped", {});
      const archive = new Bun.Archive(build([{ name: "first", data: "first" }, longer("a"), longer("b")]), {
        maxExtractedSize: 2 * zeros.length + wrap,
      });
      for (let round = 0; round < 8; round++) {
        expect(await failure(archive.files())).toEqual(beyond("a"));
        expect(await failure(archive.extract(String(dir)))).toEqual(beyond("a"));
      }
      expect(listing(String(dir))).toEqual(["first"]);
    });

    test("and it does not replace another one in vain", async () => {
      using dir = tempDir("zip-wrapped", { a: "as it was" });
      const archive = new Bun.Archive(build([longer("a")]), { maxExtractedSize: zeros.length + wrap });
      expect(await failure(archive.extract(String(dir)))).toEqual(beyond("a"));
      expect(readFileSync(join(String(dir), "a"), "utf8")).toBe("as it was");
    });

    // 5 MiB where the header says 2 MiB. To the reader, an encrypted file that is not right can have another password.
    test("with the same error for a file that is encrypted", async () => {
      const stored = deflateRawSync(Buffer.alloc(5 * MiB, "a"), { level: 0 });
      const bytes = build([zipCrypto("secret", { name: "a", method: 8, size: 2 * MiB, compressed: stored })]);
      using dir = tempDir("zip-wrapped", { "replaced/a": "as it was" });
      const archive = new Bun.Archive(bytes, { password: "secret", maxExtractedSize: 2 * MiB + wrap });
      expect(await failure(archive.files())).toEqual(beyond("a", 2 * MiB));
      for (const to of ["new", "replaced"]) {
        expect(await failure(archive.extract(join(String(dir), to)))).toEqual(beyond("a", 2 * MiB));
      }
      expect(listing(String(dir))).toEqual(["new", "replaced", "replaced/a"]);
      expect(readFileSync(join(String(dir), "replaced", "a"), "utf8")).toBe("as it was");

      const other = new Bun.Archive(bytes, { password: "other", maxExtractedSize: 2 * MiB + wrap });
      expect(await failure(other.files())).toMatchObject({ code: "ERR_ZIP_INVALID_PASSWORD" });
    });

    test("and without it, the file is not what its header says either", async () => {
      const archive = new Bun.Archive(build([longer("a")]), { maxExtractedSize: Number.MAX_SAFE_INTEGER });
      expect(await failure(archive.files())).toEqual({
        code: "ERR_ZIP_ENTRY_CORRUPT",
        message: `ZIP entry is corrupt: entry "a" inflates beyond its declared size of ${zeros.length} bytes`,
      });
    });
  });

  test("is taken at its word for a small file, which does not replace another one in vain", async () => {
    using dir = tempDir("zip-wrapped", { a: "as it was" });
    expect(
      await failure(new Bun.Archive(build([{ name: "a", method: 8, size: MiB, compressed }])).extract(String(dir))),
    ).toEqual({
      code: "ERR_ZIP_ENTRY_CORRUPT",
      message: `ZIP entry is corrupt: entry "a" inflates beyond its declared size of ${MiB} bytes`,
    });
    expect(readFileSync(join(String(dir), "a"), "utf8")).toBe("as it was");
  });

  const hasRoom = canMount && freemem() > 2 * wrap;
  test.skipIf(!hasRoom || isDebug || isASAN)("with a file that is shorter once it is compressed", async () => {
    using dir = tempDir("zip-wrapped", { out: {} });
    writeWithoutZip64(join(String(dir), "in.zip"), [["a", compressed, compressed.length, 257 * zeros.length, sum]]);
    const script = `console.log(await new Bun.Archive(Bun.file("in.zip")).extract("out"), Bun.file("out/a").size)`;
    const mounted = `mount -t tmpfs -o size=5g none out && exec "$@"`;
    expect(await run(["unshare", "-Urm", "sh", "-c", mounted, "sh", bunExe(), "-e", script], String(dir))).toEqual({
      stdout: `1 ${257 * zeros.length}\n`,
      stderr: "",
      exitCode: 0,
    });
  });
});

describe.concurrent("creating a zip archive", () => {
  test("from every kind of contents, in the order of the keys", async () => {
    using dir = tempDir("zip-create", { "disk.txt": "0123456789" });
    const onDisk = Bun.file(join(String(dir), "disk.txt"));
    const entries = parse(
      await new Bun.Archive(
        {
          "z.txt": text,
          "latin1.txt": "é",
          "utf16.txt": "😀",
          "empty.txt": "",
          "blob.txt": new Blob(["a ", "blob"]),
          "slice.txt": new Blob(["0123456789"]).slice(2, 5),
          "empty-blob.txt": new Blob([]),
          "view.txt": new TextEncoder().encode("--view--").subarray(2, 6),
          "wide.txt": new Uint16Array([0x6968]),
          "buffer.txt": new TextEncoder().encode("buffer").slice().buffer,
          "disk.txt": onDisk,
          "disk-slice.txt": onDisk.slice(3, 6),
          "described.txt": { data: onDisk },
          "dir/": "",
          "名前/😀.txt": "named",
        },
        zip,
      ).bytes(),
    );
    expect(Object.entries(contentsOf(entries))).toEqual([
      ["z.txt", text],
      ["latin1.txt", "é"],
      ["utf16.txt", "😀"],
      ["empty.txt", ""],
      ["blob.txt", "a blob"],
      ["slice.txt", "234"],
      ["empty-blob.txt", ""],
      ["view.txt", "view"],
      ["wide.txt", "hi"],
      ["buffer.txt", "buffer"],
      ["disk.txt", "0123456789"],
      ["disk-slice.txt", "345"],
      ["described.txt", "0123456789"],
      ["dir/", ""],
      ["名前/😀.txt", "named"],
    ]);
    expect(new Set(entries.map(it => `${it.flags} ${it.version}`))).toEqual(new Set(["2048 20"]));
  });

  test("from nothing", async () => {
    const archive = new Bun.Archive({}, zip);
    expect(Buffer.from(await archive.bytes())).toEqual(build([]));
    expect(await texts(archive)).toEqual({});
    expect(await texts(new Bun.Archive(build([])))).toEqual({});
  });

  test("not from what keeps its contents to itself", async () => {
    using dir = tempDir("zip-opaque", {});
    const opaque = [new Map([["a", "a"]]), new Response("a"), Promise.resolve({}), new Bun.Archive({ a: "a" }, zip)];
    const revoked = Proxy.revocable(new Map(), {});
    revoked.revoke();
    expect(() => new Bun.Archive(revoked.proxy as any, zip)).toThrow(TypeError);
    const proxies = [new Proxy(opaque[0], {}), new Proxy(new Proxy(opaque[0], {}), {})];
    for (const data of [...opaque, ...proxies, new Blob(["a"]).stream(), () => {}] as any[]) {
      expect(() => new Bun.Archive(data, zip)).toThrow("Expected an object, Blob, TypedArray, or ArrayBuffer");
    }
    for (const a of [...opaque, {}] as any[]) {
      expect(() => new Bun.Archive({ a }, zip)).toThrow('"a" needs a string, a Blob or a buffer for its data');
    }
    class Files {
      a = "a";
    }
    const asObject = new Proxy(opaque[0] as Map<string, string>, {
      ownKeys: map => [...map.keys()],
      getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      get: (map, key) => map.get(key as string),
    });
    for (const data of [
      new Files(),
      new Proxy({ a: "a" }, {}),
      asObject,
      Object.assign(Object.create(null), { a: "a" }),
      Object.assign([], { a: "a" }),
    ]) {
      expect(await texts(new Bun.Archive(data as any, zip))).toEqual({ a: "a" });
    }
    expect(await texts(new Bun.Archive({ a: "[object Map]", b: new URL("a:b") as any }, zip))).toEqual({
      a: "[object Map]",
      b: "a:b",
    });
    expect(readdirSync(String(dir))).toEqual([]);
  });

  // As in cc.test.ts
  test.skipIf(isWindows || isASAN)("from an object that an addon has made", async () => {
    using dir = tempDir("zip-addon", {
      "make.c": `
        extern int napi_create_object(void* env, void** result);
        void* make(void* env) { void* result; napi_create_object(env, &result); return result; }`,
    });
    const script = `
      import { cc } from "bun:ffi";
      const { make } = cc({ source: "make.c", symbols: { make: { args: ["napi_env"], returns: "napi_value" } } }).symbols;
      const archive = new Bun.Archive(Object.assign(make(), { a: "a" }), { format: "zip" });
      console.log(...(await archive.files()).keys());`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({ stdout: "a\n", stderr: "", exitCode: 0 });
  });

  test.each([
    [{}, 8, 20],
    [{ compress: "deflate" }, 8, 20],
    [{ compress: "deflate", level: 1 }, 8, 20],
    [{ level: 12 }, 8, 20],
    [{ compress: "store" }, 0, 20],
    [{ compress: "store", level: 99 }, 0, 20],
    [{ compress: "zstd" }, 93, 63],
    [{ compress: "zstd", level: 1 }, 93, 63],
    [{ compress: "zstd", level: 22 }, 93, 63],
  ] as const)("with %j", async (options, method, version) => {
    const archive = new Bun.Archive({ text, noise: noise(500), empty: "", "dir/": "" }, { ...zip, ...options });
    const entries = parse(await archive.bytes());
    expect(entries.map(it => [it.name, it.method, it.version])).toEqual([
      ["text", method, version],
      ["noise", 0, 20],
      ["empty", 0, 20],
      ["dir/", 0, 20],
    ]);
    expect(entries[0].data.toString()).toBe(text);
    expect((await texts(new Bun.Archive(await archive.blob()), "text")).text).toBe(text);
  });

  test.each(["deflate", "zstd"] as const)("the level of %s makes a difference", async compress => {
    const words = Array.from(noise(4000), byte => `word${byte} `).join("");
    const size = async (level: number) =>
      (await new Bun.Archive({ words }, { ...zip, compress, level }).bytes()).length;
    expect(await size(12)).toBeLessThan(await size(1));
  });

  describe.each(["deflate", "store", "zstd"] as const)("a file of several parts, with %s", compress => {
    test.concurrent.each([MiB, MiB + 1, 2 * MiB, 3 * MiB + 5])("%d bytes", async length => {
      const data = counting(length);
      using dir = tempDir("zip-parts", { data });
      const out = join(String(dir), "out.zip");
      const files = { before: text, memory: data, disk: Bun.file(join(String(dir), "data")), after: text };
      const archive = new Bun.Archive(files, { ...zip, compress, level: 1 });
      const [bytes, written] = await Promise.all([archive.bytes(), Bun.write(out, archive)]);
      expect(written).toBe(bytes.length);
      expect(readFileSync(out).equals(bytes)).toBe(true);
      const [before, memory, disk, after] = parse(bytes);
      expect([before.data.toString(), after.data.toString()]).toEqual([text, text]);
      expect([memory.data.equals(data), disk.data.equals(data)]).toEqual([true, true]);

      await new Bun.Archive(Bun.file(out)).extract(join(String(dir), "out"));
      expect(readFileSync(join(String(dir), "out", "disk")).equals(data)).toBe(true);
    });
  });

  test.concurrent.each(["deflate", "zstd"] as const)("several files of several parts, with %s", async compress => {
    const data = counting(3 * MiB);
    const lengths = Array.from({ length: 32 }, (_, i) => (i % 8 ? i : (3 - i / 16) * MiB));
    const files = Object.fromEntries(lengths.map((length, i) => [`f${i}`, data.subarray(0, length)]));
    const entries = parse(await new Bun.Archive(files, { ...zip, compress, level: 1 }).bytes());
    expect(entries.map(it => it.name)).toEqual(Object.keys(files));
    expect(entries.filter(it => !it.data.equals(files[it.name]))).toEqual([]);
  });

  test.concurrent("more than may wait in memory, behind files whose parts take turns", async () => {
    using dir = tempDir("zip-wait", { slow: counting(MiB + 1), long: "", noise: noise(50_000) });
    truncateSync(join(String(dir), "long"), 16 * MiB);
    const script = `
      const files = { slow: Bun.file("slow"), long: Bun.file("long"), again: Bun.file("long") };
      const quick = new Blob([Buffer.alloc(${MiB})]);
      for (let i = 0; i < 66; i++) files[i + "="] = quick;
      // Without it, the archive is too small for what it has in it.
      files.noise = Bun.file("noise");
      await Bun.write("out", new Bun.Archive(files, { format: "zip", compress: "zstd", level: 19 }));
      console.log([...(await new Bun.Archive(Bun.file("out")).files())].map(([name, file]) => name + file.size).join());`;
    const quick = Array.from({ length: 66 }, (_, i) => `${i}=${MiB}`);
    expect(await run([bunExe(), "-e", script], String(dir), { ...bunEnv, UV_THREADPOOL_SIZE: "16" })).toEqual({
      stdout: [`slow${MiB + 1}`, `long${16 * MiB}`, `again${16 * MiB}`, ...quick, "noise50000\n"].join(),
      stderr: "",
      exitCode: 0,
    });
  });

  test("zstd is told how long a file of several parts is", async () => {
    const bytes = Buffer.from(await new Bun.Archive({ a: counting(MiB + 1) }, { ...zip, compress: "zstd" }).bytes());
    const [{ dataOffset }] = parse(bytes);
    // One segment, whose length is in 4 bytes.
    expect([bytes[dataOffset + 4] & 0xe0, bytes.readUInt32LE(dataOffset + 5)]).toEqual([0xa0, MiB + 1]);
  });

  test("of many files", async () => {
    const files = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`d${i % 7}/f${i}`, `${i} ${text}`]));
    const archive = new Bun.Archive(files, zip);
    const [first, second] = await Promise.all([archive.bytes(), archive.bytes()]);
    expect(Buffer.from(first).equals(second)).toBe(true);
    expect(Object.entries(contentsOf(parse(first)))).toEqual(Object.entries(files));

    using dir = tempDir("zip-many", {});
    expect(await new Bun.Archive(first).extract(String(dir))).toBe(200);
    for (const name in files) expect(readFileSync(join(String(dir), name), "utf8")).toBe(files[name]);
    expect(Object.entries(await texts(new Bun.Archive(first)))).toEqual(Object.entries(files));
  });

  test("names are relative", async () => {
    const files = {
      "/abs": "1",
      "./dot": "2",
      ".//./both": "3",
      "./": "",
      "/": "",
      "": "",
      "..": "",
      "a/../b": "4",
      ".x": "5",
      "../../up": "6",
      "c//d/./e/../f/": "",
      "C:/drive": "7",
      "./d:relative": "8",
      "g/h:/i": "9",
      "j/..": "",
      "k/l/..": "10",
    };
    const names = parse(await new Bun.Archive(files, zip).bytes()).map(it => it.name);
    const drive = isWindows ? "drive" : "C_/drive";
    expect(names).toEqual(["abs", "dot", "both", "b", ".x", "up", "c/d/f/", drive, "d_relative", "g/h:/i", "k"]);
    for (const key of ["", "./", "..", "a/.."]) {
      expect(() => new Bun.Archive({ [key]: "x" }, zip)).toThrow(
        `Failed to create zip archive: "${key}" is a directory and cannot have contents`,
      );
    }
    for (const [name, ...keys] of [
      ["a", "b", "/a", "c", "./a"],
      ["a/b", "a/b", "a//b"],
      ["\ufffd", "\ud800", "\ud801"],
      ["a", "a/", "a.b", "a"],
      ["a/b", "a/", "a/b/c/d", "a/b-", "a/b"],
    ]) {
      expect(() => new Bun.Archive(Object.fromEntries(keys.map(key => [key, ""])), zip)).toThrow(
        `Failed to create zip archive: more than one key stands for "${name}"`,
      );
    }
  });

  test("contents that could be taken for the end of the archive", async () => {
    const endOf = async (data: Buffer) => {
      const bytes = Buffer.from(await new Bun.Archive({ a: data }, { ...zip, compress: "store" }).bytes());
      expect((await new Bun.Archive(bytes).files()).get("a")!.size).toBe(data.length);
      return endingOf(bytes);
    };
    const start = Buffer.from(await new Bun.Archive({ a: "x" }, zip).bytes()).indexOf("PK\x01\x02") - 1;
    expect(await endOf(build([{ name: "inner" }]))).toBe("plain");
    expect(await endOf(archiveAt(start))).toBe("plain");
    expect(await endOf(Buffer.from("-PK\x06\x07-"))).toBe("signposted");
    expect(await endOf(Buffer.from("-PK\x06\x06-"))).toBe("signposted");
    expect(await endOf(Buffer.concat([Buffer.from("PK\x06\x07"), Buffer.alloc(80_000)]))).toBe("plain");

    const inner = archiveAt(start);
    inner.writeUInt16LE(1, inner.length - 2);
    using dir = tempDir("zip-end", {});
    const out = join(String(dir), "out");
    const archive = new Bun.Archive({ a: inner }, { ...zip, compress: "store" });
    await Bun.write(out, archive);
    for (const written of [await archive.bytes(), readFileSync(out)]) {
      expect(parse(written, { gaps: true })).toMatchObject([{ name: "a", data: inner }]);
      expect(Buffer.from(written).lastIndexOf("PK\x01\x02") - start - inner.length).toBe(69_729);
      expect([...(await new Bun.Archive(written).files()).keys()]).toEqual(["a"]);
    }
  });

  test.each([
    [2000, "digits"],
    [2000, "blank"],
    [420, "blank"],
  ] as const)("%d bytes that could be taken for the start of a tarball (%s)", async (length, checksum) => {
    const pack = (data: Buffer) =>
      new Bun.Archive({ a: new File([data], "a", { lastModified: 1e12 }) }, { ...zip, compress: "store" });
    const { data, bytes } = likeTarball(await pack(Buffer.alloc(length)).bytes(), checksum);
    expect(Bun.inspect(new Bun.Archive(bytes, { format: "tar" }))).toEndWith("files: 1\n}");
    using dir = tempDir("zip-start", {});
    await Bun.write(join(String(dir), "out"), pack(data));
    for (const written of [await pack(data).bytes(), readFileSync(join(String(dir), "out"))]) {
      expect(parse(written)).toMatchObject([{ name: "a", flags: 0x802, data }]);
      expect([...(await new Bun.Archive(written).files()).keys()]).toEqual(["a"]);
      expect(await failure(new Bun.Archive(written, { format: "tar" }).files())).toMatchObject({
        message: "Unrecognized archive format",
      });
    }
  });

  test("contents that could be taken for the start of a tarball and for the end of the archive", async () => {
    const pack = (first: Buffer, more = {}) =>
      new Bun.Archive({ a: new File([first], "a", { lastModified: 1e12 }), ...more }, { ...zip, compress: "store" });
    const zeros = Buffer.alloc(2000);
    const { data } = likeTarball(await pack(zeros).bytes(), "digits");
    const shortest = Buffer.from(await pack(zeros, { b: zeros }).bytes());
    const inner = archiveAt(shortest.indexOf("PK\x01\x02") - zeros.length);
    expect(parse(await pack(data, { b: inner }).bytes(), { gaps: true })).toMatchObject([
      { flags: 0x802, data },
      { flags: 0x800, data: inner },
    ]);

    // The first header of the directory is the rest of the record: its flags are part of the length of the comment.
    const last = Buffer.concat([u32(0x02014b50), Buffer.alloc(0x014b5000 - 4), u32(0x06054b50), Buffer.alloc(9)]);
    const name = Buffer.alloc(1 + 0x200 - 13 - shortest.readUInt32LE(shortest.length - 10), "b").toString();
    expect(parse(await pack(zeros, { [name]: last }).bytes()).length).toBe(2);
    using dir = tempDir("zip-end", { out: "kept" });
    const archive = pack(data, { [name]: last });
    for (const failed of [archive.bytes(), Bun.write(join(String(dir), "out"), archive)].map(failure)) {
      expect(await failed).toEqual({
        code: "ERR_ZIP_INVALID_ARCHIVE",
        message: "invalid ZIP archive: ambiguous end of central directory records",
      });
    }
    expect([listing(String(dir)), readFileSync(join(String(dir), "out"), "utf8")]).toEqual([["out"], "kept"]);
  });

  test("a backslash in a name separates, as it does when the archive is read", async () => {
    const names = parse(await new Bun.Archive({ "a\\b": "", "c\\": "" }, zip).bytes()).map(it => it.name);
    expect(names).toEqual(["a/b", "c/"]);
    expect(() => new Bun.Archive({ "a\\b": "1", "a/b": "2" }, zip)).toThrow(
      'Failed to create zip archive: more than one key stands for "a/b"',
    );
  });

  test("a name of 65535 bytes, and of one more", async () => {
    const name = Buffer.alloc(65535, "n").toString();
    expect(parse(await new Bun.Archive({ [name]: "x" }, zip).bytes())[0].name).toBe(name);
    expect(() => new Bun.Archive({ [name + "n"]: "x" }, zip)).toThrow(
      expect.objectContaining({ name: "RangeError", code: "ERR_ZIP_ENTRY_TOO_LARGE" }),
    );
  });

  test("a leading mimetype is where EPUB and OpenDocument look for it", async () => {
    const mimetype = Buffer.alloc(100, "application/epub+zip").toString();
    const bytes = Buffer.from(await new Bun.Archive({ mimetype, other: text }, zip).bytes());
    expect(bytes.toString("latin1", 30, 138)).toBe("mimetype" + mimetype);
    const [, later] = parse(await new Bun.Archive({ other: text, mimetype }, zip).bytes());
    expect(later.method).toBe(8);
  });

  test("strings and buffers are taken as they are when the constructor runs", async () => {
    const buffer = Buffer.from("before");
    const files = { buffer, text: "before" };
    const archive = new Bun.Archive(files, zip);
    buffer.write("after!");
    files.text = "after";
    expect(await texts(archive)).toEqual({ buffer: "before", text: "before" });
  });

  test.each([
    [{ format: "rar" }, 'Archive: format option must be "tar" or "zip"'],
    [{ format: 1 }, "Archive: format option must be a string"],
    [
      { ...zip, compress: "gzip" },
      'Archive: compress option must be "deflate", "store" or "zstd" when format is "zip"',
    ],
    [
      { ...zip, compress: "lzma" },
      'Archive: compress option must be "deflate", "store" or "zstd" when format is "zip"',
    ],
    [{ compress: "deflate" }, 'Archive: compress option must be "gzip", unless format is "zip"'],
    [{ format: "tar", compress: "store" }, 'Archive: compress option must be "gzip", unless format is "zip"'],
    [{ ...zip, level: 13 }, "Archive: level must be between 1 and 12"],
    [{ ...zip, level: -1 }, "Archive: level must be between 1 and 12"],
    [{ ...zip, compress: "zstd", level: 23 }, "Archive: level must be between 1 and 22"],
    [{ ...zip, level: "9" }, "Archive: level must be a number"],
  ])("%j throws", (options, message) => {
    expect(() => new Bun.Archive({ a: "a" }, options as any)).toThrow(message);
    using dir = tempDir("zip-options", {});
    expect(() => Bun.Archive.write(join(String(dir), "out"), { a: "a" }, options as any)).toThrow(message);
  });

  test("a null byte in a name", () => {
    expect(() => new Bun.Archive({ "a\0b": "" }, zip)).toThrow(
      'Failed to create zip archive: "a\\u0000b" has a null byte in it',
    );
  });

  test("the entry of a File has its lastModified", async () => {
    const times = [1_600_000_001_000, 1000, 5_000_000_001_000];
    const files = Object.fromEntries(times.map(time => [`${time}.txt`, new File([], "x", { lastModified: time })]));
    const read = await new Bun.Archive(await new Bun.Archive(files, zip).bytes()).files();
    expect([...read.values()].map(file => file.lastModified)).toEqual(times);
  });
});

describe.each([
  ["tar", {}],
  ["tar.gz", { compress: "gzip" }],
  ["zip", zip],
] as const)("%s", (format, options) => {
  // https://github.com/oven-sh/bun/issues/28459
  test.concurrent("reads a Bun.file() each time", async () => {
    using dir = tempDir("archive-file", {});
    const path = join(String(dir), "late.txt");
    const archive = new Bun.Archive({ "late.txt": Bun.file(path), other: "other" }, options);
    const out = join(String(dir), "out");
    for (const attempt of [
      () => archive.bytes(),
      () => archive.blob(),
      () => archive.files(),
      () => archive.extract(out),
      () => Bun.write(out, archive),
      () => Bun.Archive.write(out, archive),
    ]) {
      expect(await attempt().catch(error => error)).toMatchObject({ code: "ENOENT", path });
      expect(readdirSync(String(dir))).toEqual([]);
    }
    for (const contents of ["first", "", text]) {
      writeFileSync(path, contents);
      expect(await texts(archive)).toEqual({ "late.txt": contents, other: "other" });
      expect(await texts(new Bun.Archive(await archive.bytes()))).toEqual({ "late.txt": contents, other: "other" });
    }
  });

  test.concurrent("reads from a file descriptor, which stays open and where it is", async () => {
    using dir = tempDir("archive-fd", { "in.txt": "contents" });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      const archive = new Bun.Archive({ fd: Bun.file(fd) }, options);
      expect([await texts(archive), await texts(archive)]).toEqual([{ fd: "contents" }, { fd: "contents" }]);
      expect(readFileSync(fd, "utf8")).toBe("contents");
    } finally {
      closeSync(fd);
    }
  });

  test.concurrent("takes only a regular file for an entry", async () => {
    using dir = tempDir("archive-irregular", { "sub/file": "" });
    const bytesOf = (path: string) => new Bun.Archive({ it: Bun.file(path) }, options).bytes().catch(error => error);
    const sub = join(String(dir), "sub");
    expect(await bytesOf(sub)).toMatchObject({ code: isWindows ? expect.any(String) : "EISDIR", path: sub });
    if (isWindows) return;
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo);
    expect(await bytesOf(fifo)).toMatchObject({ code: "ENODEV", path: fifo });
    expect(await bytesOf("/dev/zero")).toMatchObject({ code: "ENODEV", path: "/dev/zero" });
  });

  test.concurrent.skipIf(!isLinux)("reads a file that has no size until it is read", async () => {
    const [version, file] = [readFileSync("/proc/version", "utf8"), Bun.file("/proc/version")];
    const files = { version: file, part: file.slice(6, 80), none: file.slice(6, 6), behind: file.slice(1e6) };
    expect(await texts(new Bun.Archive(files, options))).toEqual({
      version,
      part: version.slice(6, 80),
      none: "",
      behind: "",
    });
    // All of it is more than there is memory.
    const endless = new Bun.Archive({ pagemap: Bun.file("/proc/self/pagemap").slice(8, 24) }, options);
    expect((await endless.files()).get("pagemap")!.size).toBe(16);
  });

  test.concurrent("takes a file of which only some parts shrink", async () => {
    // It repeats itself further back than Deflate looks.
    const dense = Buffer.alloc(MiB, noise(50_000));
    const data = Buffer.concat([dense, counting(MiB), dense]);
    using dir = tempDir("archive-dense", { data });
    const file = Bun.file(join(String(dir), "data"));
    const bytes = await new Bun.Archive({ data: file }, { ...options, level: 1 }).bytes();
    expect(data.equals(await (await new Bun.Archive(bytes).files()).get("data")!.bytes())).toBe(true);
  });

  test.concurrent("does not read the files that a glob leaves out", async () => {
    using dir = tempDir("archive-glob", {});
    // tar ends a name at a null byte.
    const a = format === "zip" ? "a" : "a\0b";
    const files = { [a]: "a", "./sub//b": "b", "missing": Bun.file(join(String(dir), "missing")) };
    const archive = new Bun.Archive(files, options);
    expect(await texts(archive, "a")).toEqual({ a: "a" });
    expect(await archive.extract(String(dir), { glob: ["a", "sub/b"] })).toBe(2);
    expect(listing(String(dir))).toEqual(["a", "sub", "sub/b"]);
  });

  // https://github.com/oven-sh/bun/issues/33212
  describe.each([
    ["in memory", () => ({})],
    ["in front of a Bun.file()", (last: string) => ({ last: Bun.file(last) })],
  ])("the mode of entries %s", (_, more) => {
    test.concurrent("is in the archive", async () => {
      using dir = tempDir("archive-modes", { last: "" });
      const files = {
        "usual": "",
        "usual-dir/": "",
        "given": { data: "", mode: 0o750 },
        "given-dir/": { data: "", mode: 0o710 },
        "not-given": { data: "", mode: undefined },
        "of-stat": { data: "", mode: 0o100600 },
        "setuid": { data: "", mode: 0o4755 },
        ...more(join(String(dir), "last")),
      };
      expect(modesIn(await new Bun.Archive(files, options).bytes())).toMatchObject({
        "usual": 0o644,
        "usual-dir/": format === "zip" ? 0o755 : 0o644,
        "given": 0o750,
        "given-dir/": 0o710,
        "not-given": 0o644,
        "of-stat": 0o600,
        "setuid": 0o755,
      });
    });
  });

  test.concurrent("a Bun.file() has the mode and the time that it has on disk", async () => {
    using dir = tempDir("archive-modes", { tool: "" });
    const tool = join(String(dir), "tool");
    utimesSync(tool, 1_000_000_001, 1_000_000_001);
    chmodSync(tool, 0o551);
    const before = Date.now();
    const files = { tool: Bun.file(tool), overridden: { data: Bun.file(tool), mode: 0o640 }, now: "" };
    const bytes = await new Bun.Archive(files, options).bytes();
    expect(modesIn(bytes)).toEqual({ tool: isWindows ? 0o444 : 0o551, overridden: 0o640, now: 0o644 });
    const read = await new Bun.Archive(bytes).files();
    expect(read.get("tool")!.lastModified).toBe(1_000_000_001_000);
    expect(read.get("now")!.lastModified).toBeWithin(before - 1000, Date.now() + 1);
  });

  test.concurrent("takes a buffer as it is when its key is reached", async () => {
    using dir = tempDir("archive-getters", { disk: "disk" });
    const reused = Buffer.alloc(3);
    const files = {
      get a() {
        return reused.fill("a");
      },
      get b() {
        return { data: reused.fill("b") };
      },
      disk: Bun.file(join(String(dir), "disk")),
      get c() {
        return reused.fill("c");
      },
      get d() {
        reused.buffer.transfer();
        Bun.gc(true);
        return {
          data: Buffer.alloc(3, "d"),
          get mode() {
            Bun.gc(true);
            return 0o644;
          },
        };
      },
    };
    expect(await texts(new Bun.Archive(files, options))).toEqual({
      a: "aaa",
      b: "bbb",
      disk: "disk",
      c: "ccc",
      d: "ddd",
    });
  });

  test("entries that cannot be", () => {
    const failed = `Failed to create ${format === "zip" ? "zip archive" : "tarball"}: `;
    for (const data of ["x", new Blob(["x"]), Bun.file(import.meta.path), { data: "x" }]) {
      expect(() => new Bun.Archive({ "dir/": data }, options)).toThrow(
        `${failed}"dir/" is a directory and cannot have contents`,
      );
    }
    for (const name of ["dir/\0x", "\0"]) {
      expect(() => new Bun.Archive({ [name]: "x" }, options)).toThrow(failed);
      expect(() => new Bun.Archive({ [name]: Bun.file(import.meta.path) }, options)).toThrow(failed);
      expect(() => new Bun.Archive({ a: Bun.file(import.meta.path), [name]: "x" }, options)).toThrow(failed);
    }
    for (const value of [{ data: undefined }, { data: null }, { data: {} }, { data: [1] }, { data: 1 }, { mode: 1 }]) {
      expect(() => new Bun.Archive({ a: value as any }, options)).toThrow(
        `${failed}"a" needs a string, a Blob or a buffer for its data`,
      );
    }
    const s3 = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c" }).file("d");
    expect(() => new Bun.Archive({ remote: s3 }, options)).toThrow(
      `${failed}"remote" is an S3 file, which has to be downloaded first`,
    );
  });

  test.each([-1, 0o200000, 1.5, NaN, Infinity, "755", null, 1n])("a mode of %p throws", mode => {
    expect(() => new Bun.Archive({ a: { data: "", mode: mode as number } }, options)).toThrow(
      "Archive: mode must be an integer between 0 and 0o177777",
    );
  });

  test.concurrent("takes what an object says that it is as a string", async () => {
    const files = { a: { mode: "dark", toString: () => "a" }, b: { data: [], toString: () => "b" } };
    expect(await texts(new Bun.Archive(files as any, options))).toEqual({ a: "a", b: "b" });
  });

  test("paths are checked like those of Bun.write()", () => {
    using dir = tempDir("archive-path", {});
    const path = join(String(dir), "out\0");
    const expected = expect.objectContaining({ code: "ERR_INVALID_ARG_VALUE" });
    expect(() => Bun.Archive.write(path, {}, options)).toThrow(expected);
    expect(() => new Bun.Archive({}, options).extract(path)).toThrow(expected);
  });

  // https://github.com/oven-sh/bun/issues/30234
  describe.each([
    ["in memory", () => ({ a: text })],
    ["on disk", (dir: string) => ({ a: Bun.file(join(dir, "a")) })],
  ])("Bun.write() writes what bytes() returns, with entries %s", (_, filesIn) => {
    test.concurrent("to a path, a Bun.file() and a descriptor", async () => {
      using dir = tempDir("archive-write", { a: text, longer: Buffer.alloc(50000, "x") });
      const archive = new Bun.Archive(filesIn(String(dir)), options);
      const bytes = await archive.bytes();
      const fd = openSync(join(String(dir), "fd"), "w");
      try {
        for (const [destination, name] of [
          [join(String(dir), "path"), "path"],
          [join(String(dir), "longer"), "longer"],
          [join(String(dir), "new/parents/path"), "new/parents/path"],
          [Bun.file(join(String(dir), "file")), "file"],
          [Bun.file(fd), "fd"],
        ] as const) {
          expect(await Bun.write(destination as string, archive)).toBe(bytes.length);
          expect(readFileSync(join(String(dir), name)).equals(bytes)).toBe(true);
        }
      } finally {
        closeSync(fd);
      }
      await Bun.Archive.write(join(String(dir), "static"), archive);
      expect(readFileSync(join(String(dir), "static")).equals(bytes)).toBe(true);
    });

    test.concurrent("with createPath and mode", async () => {
      using dir = tempDir("archive-write", { a: text });
      const archive = new Bun.Archive(filesIn(String(dir)), options);
      const missing = join(String(dir), "missing/out");
      const refused = (async () => Bun.write(missing, archive, { createPath: false }))();
      expect(await refused.catch(error => error)).toMatchObject({ code: "ENOENT", path: missing });
      expect(await Bun.Archive.write(missing, archive).catch(error => error)).toMatchObject({ code: "ENOENT" });
      for (const mode of [0o666, 0o600, 0o664]) {
        await Bun.write(join(String(dir), "out"), archive, { mode });
        if (isPosix) expect(permissions(join(String(dir), "out"))).toBe(mode);
      }
      const readOnly = join(String(dir), "read-only");
      await Bun.write(readOnly, archive, { mode: 0o444 });
      expect(readFileSync(readOnly).equals(await archive.bytes())).toBe(true);
      chmodSync(readOnly, 0o644);
      expect(listing(String(dir))).toEqual(["a", "out", "read-only"]);
    });

    test.concurrent.skipIf(!isPosix)("to a pipe", async () => {
      using dir = tempDir("archive-write", { a: text });
      const fifo = join(String(dir), "fifo");
      mkfifo(fifo);
      const archive = new Bun.Archive(filesIn(String(dir)), options);
      await using cat = Bun.spawn({ cmd: ["cat", fifo], stdout: "pipe" });
      // Bun.write() does not wait for the other end to be opened. This does.
      const held = await open(fifo, "w");
      const [received] = await Promise.all([cat.stdout.bytes(), Bun.write(fifo, archive).finally(() => held.close())]);
      expect(Buffer.from(received).equals(await archive.bytes())).toBe(true);
      expect(lstatSync(fifo).isFIFO()).toBe(true);
    });

    test.concurrent.skipIf(!isWindows)("to a named pipe, over the first connection", async () => {
      using dir = tempDir("archive-write", { a: text });
      const archive = new Bun.Archive(filesIn(String(dir)), options);
      const pipe = `\\\\.\\pipe\\archive-${crypto.randomUUID()}`;
      symlinkSync(pipe, join(String(dir), "link"), "file");
      symlinkSync("link", join(String(dir), "chain"), "file");
      let first: PromiseWithResolvers<Buffer[]>;
      await using server = createServer(socket => first.resolve(Array.fromAsync(socket)));
      await once(server.listen(pipe), "listening");
      for (const path of [pipe, join(String(dir), "link"), join(String(dir), "chain")]) {
        first = Promise.withResolvers();
        const [chunks] = await Promise.all([first.promise, Bun.write(path, archive)]);
        expect(Buffer.concat(chunks).equals(await archive.bytes())).toBe(true);
      }
    });

    test.concurrent("to S3", async () => {
      using dir = tempDir("archive-write", { a: text });
      const received: { type: string | null; acl: string | null; body: Uint8Array }[] = [];
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          const [type, acl] = ["content-type", "x-amz-acl"].map(name => request.headers.get(name));
          received.push({ type, acl, body: await request.bytes() });
          return new Response();
        },
      });
      const s3 = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c", endpoint: server.url.href });
      const archive = new Bun.Archive(filesIn(String(dir)), options);
      const bytes = new Uint8Array(await archive.bytes());
      expect(await Bun.write(s3.file("one"), archive)).toBe(bytes.length);
      const given: Bun.S3Options = { type: "application/x-test", acl: "private" };
      const written = s3.write("two", archive, given);
      given.acl = "public-read";
      expect(await written).toBe(bytes.length);
      const asked = async (data: Bun.Archive | string) => {
        const names = new Set<string | symbol>();
        const get = (_: {}, name: string | symbol) => (names.add(name), name === "acl" ? "aws-exec-read" : undefined);
        const written = Bun.write(s3.file("three"), data, new Proxy({}, { get }));
        const atOnce = [...names].sort();
        await written;
        return atOnce;
      };
      expect(await asked(archive)).toEqual(await asked("text"));
      expect(received.slice(0, 3).map(it => it.body)).toEqual([bytes, bytes, bytes]);
      expect(received.map(it => it.acl)).toEqual([null, "private", "aws-exec-read", "aws-exec-read"]);
      expect(received[1].type).toStartWith("application/x-test");
    });
  });

  test.concurrent("does not replace a file if an entry cannot be opened", async () => {
    using dir = tempDir("archive-kept", { out: "an earlier archive" });
    const out = join(String(dir), "out");
    const missing = join(String(dir), "missing");
    const archive = new Bun.Archive({ a: "a", missing: Bun.file(missing) }, options);
    expect(await Bun.write(out, archive).catch(error => error)).toMatchObject({ code: "ENOENT", path: missing });
    expect(await Bun.Archive.write(out, archive).catch(error => error)).toMatchObject({
      code: "ENOENT",
      path: missing,
    });
    expect(readFileSync(out, "utf8")).toBe("an earlier archive");
  });

  test.concurrent.skipIf(!isPosix)("does not replace a file if an entry cannot be read", async () => {
    using dir = tempDir("archive-kept", { real: "an earlier archive" });
    symlinkSync("real", join(String(dir), "link"));
    symlinkSync("nowhere", join(String(dir), "dangling"));
    const fd = openSync(join(String(dir), "write-only"), "w");
    try {
      writeFileSync(fd, "x");
      const unreadable = new Bun.Archive({ a: noise(MiB / 2), fd: Bun.file(fd) }, options);
      for (const name of ["real", "link", "dangling", "new"]) {
        for (const write of [Bun.write, Bun.Archive.write]) {
          expect(await write(join(String(dir), name), unreadable).catch(error => error)).toMatchObject({
            code: "EBADF",
          });
        }
      }
    } finally {
      closeSync(fd);
    }
    expect(readdirSync(String(dir)).sort()).toEqual(["dangling", "link", "real", "write-only"]);
    expect(readFileSync(join(String(dir), "real"), "utf8")).toBe("an earlier archive");
  });

  test.concurrent("writes to the file that is there", async () => {
    using dir = tempDir("archive-in-place", { a: text, out: "an earlier archive" });
    const [out, hard, soft, dangling] = ["out", "hard", "soft", "dangling"].map(name => join(String(dir), name));
    const archive = new Bun.Archive({ a: Bun.file(join(String(dir), "a")) }, options);
    const bytes = await archive.bytes();
    linkSync(out, hard);
    chmodSync(out, 0o640);
    await Bun.write(out, archive);
    expect(readFileSync(hard).equals(bytes)).toBe(true);
    if (isPosix) expect(permissions(out)).toBe(0o640);
    symlinkSync("out", soft);
    symlinkSync("target", dangling);
    writeFileSync(out, "");
    await Promise.all([Bun.write(soft, archive), Bun.Archive.write(dangling, archive)]);
    expect([hard, join(String(dir), "target")].map(path => readFileSync(path).equals(bytes))).toEqual([true, true]);
    expect(readdirSync(String(dir)).sort()).toEqual(["a", "dangling", "hard", "out", "soft", "target"]);
  });

  test.concurrent.skipIf(!isPosix || isRoot)("needs to be allowed to write to the file only", async () => {
    using dir = tempDir("archive-allowed", { "a": text, "closed/out": "", "read-only": "kept" });
    const archive = new Bun.Archive({ a: Bun.file(join(String(dir), "a")) }, options);
    const [closed, readOnly] = [join(String(dir), "closed"), join(String(dir), "read-only")];
    chmodSync(readOnly, 0o444);
    chmodSync(closed, 0o555);
    try {
      await Bun.write(join(closed, "out"), archive);
      expect(readFileSync(join(closed, "out")).equals(await archive.bytes())).toBe(true);
      for (const path of [join(closed, "new"), readOnly]) {
        expect(await Bun.write(path, archive).catch(error => error)).toMatchObject({ code: "EACCES", path });
      }
    } finally {
      chmodSync(closed, 0o755);
    }
    expect(listing(String(dir))).toEqual(["a", "closed", "closed/out", "read-only"]);
  });

  test.concurrent("takes paths from the working directory", async () => {
    using dir = tempDir("archive-cwd", { "in": "in", "cwd/other/x": "" });
    const script = `
      const rooted = process.cwd().slice(require("path").parse(process.cwd()).root.length - 1);
      for (const start of ["..", rooted + "/.."]) {
        for (const write of [Bun.write, Bun.Archive.write]) {
          await write(start + "/out", new Bun.Archive({ in: Bun.file(start + "/in") }, ${JSON.stringify(options)}));
          console.log([...(await new Bun.Archive(Bun.file(start + "/out")).files()).keys()].join());
        }
        require("fs").rmSync(start + "/out");
      }`;
    expect(await run([bunExe(), "-e", script], join(String(dir), "cwd"))).toEqual({
      stdout: "in\nin\nin\nin\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent("takes a path for what Bun.file() takes it for", async () => {
    using dir = tempDir("archive-path", { "near/x": "", "far/cwd/x": "" });
    symlinkSync(join(String(dir), "far", "cwd"), join(String(dir), "near", "cwd"), "junction");
    const script = `
      const { parse, resolve } = require("path");
      const rooted = process.cwd().slice(parse(process.cwd()).root.length - 1);
      for (const path of ["dot.", "space ", "../up", "//" + rooted + "/slashes", resolve("nul"), "./a:x.y"]) {
        await Bun.write(path, "entry");
        const archive = new Bun.Archive({ in: Bun.file(path) }, ${JSON.stringify(options)});
        const length = await Bun.write(path, archive);
        const files = await new Bun.Archive(Bun.file(path)).files();
        console.log(length === (await Bun.file(path).bytes()).length, await files.get("in").text());
      }`;
    expect(await run([bunExe(), "-e", script], join(String(dir), "near", "cwd"))).toEqual({
      stdout: Buffer.alloc(66, "true entry\n").toString(),
      stderr: "",
      exitCode: 0,
    });
  });

  const places = isWindows ? ["directory", "junction"] : ["directory"];
  test.concurrent.each(places)("is written like its bytes to a path that ends with a separator, in a %s", async cwd => {
    using dir = tempDir("archive-path", { directory: {} });
    symlinkSync(join(String(dir), "directory"), join(String(dir), "junction"), "junction");
    const archive = "archive of kept";
    const refused = [isWindows ? "rejected" : expect.stringMatching(/^E/), { x: "kept" }];
    const everywhere = { x: [true, { x: archive }], new: [true, { new: archive, x: "kept" }] };
    const onPosix = {
      "x/": refused,
      "new/": refused,
      "x/ ": refused,
      "x/...": refused,
      "x\\": [true, { "x": "kept", "x\\": archive }],
      "new\\": [true, { "new\\": archive, "x": "kept" }],
    };
    const onWindows = { ...onPosix, "x\\": refused, "new\\": refused };
    const withDrive = { ...onWindows, "x/": everywhere.x, "new/": everywhere.new };
    const script = `
      const fs = require("fs"), { join, parse, sep } = require("path");
      const rooted = process.cwd().slice(parse(process.cwd()).root.length - 1);
      let count = 0;
      const outcome = async (start, end, isPacked) => {
        const out = String(count++);
        fs.mkdirSync(out);
        fs.writeFileSync(join(out, "x"), "kept");
        const archive = new Bun.Archive({ in: Bun.file(join(out, "x")) }, ${JSON.stringify(options)});
        const bytes = await archive.bytes();
        const label = "archive of " + (await (await archive.files()).get("in").text());
        const result = await Bun.write(start + out + sep + end, isPacked ? archive : bytes).then(
          length => length === bytes.length,
          error => (${isWindows} ? "rejected" : error.code),
        );
        const files = fs.readdirSync(out).map(name => [name, fs.readFileSync(join(out, name))]);
        return [result, Object.fromEntries(files.map(([name, it]) => [name, it.equals(bytes) ? label : String(it)]))];
      };
      const all = [];
      for (const start of new Set(["", rooted + sep, process.cwd() + sep])) {
        const [packed, plain] = [{}, {}];
        for (const end of ${JSON.stringify(Object.keys({ ...everywhere, ...onPosix }))}) {
          [packed[end], plain[end]] = [await outcome(start, end, true), await outcome(start, end, false)];
        }
        all.push({ packed, plain });
      }
      console.log(JSON.stringify(all));`;
    const { stdout, stderr, exitCode } = await run([bunExe(), "-e", script], join(String(dir), cwd));
    expect(stderr).toBe("");
    const all: Record<"packed" | "plain", {}>[] = JSON.parse(stdout);
    const [packed, plain] = [all.map(it => it.packed), all.map(it => it.plain)];
    expect(packed).toEqual(plain);
    const expected = isWindows ? [onWindows, onWindows, withDrive] : [onPosix, onPosix];
    // Behind a junction, Windows overlooks the separator.
    expect(packed).toEqual(expected.map((it, i) => ({ ...(cwd === "junction" ? plain[i] : it), ...everywhere })));
    expect(exitCode).toBe(0);
  });

  test.concurrent.skipIf(!isWindows)("goes by the working directory at the time of the call", async () => {
    using dir = tempDir("archive-chdir", { "in": "in", "target": "", "other/in": "other" });
    symlinkSync("target", join(String(dir), "link"), "file");
    using drive = substDrive(join(String(dir), "other"));
    const script = `
      import { rmSync } from "node:fs";
      import { parse } from "node:path";
      const [options, cwd] = [${JSON.stringify(options)}, process.cwd()];
      const inMemory = new Bun.Archive({ in: "in" }, options);
      await Bun.write("whole", inMemory);
      await Bun.write("padded", new Blob(["-", await inMemory.bytes()]));
      const leaving = async call => {
        const promise = call();
        process.chdir(${JSON.stringify(drive.root)});
        return await promise.finally(() => process.chdir(cwd));
      };
      for (const start of ["", cwd.slice(parse(cwd).root.length - 1) + "/"]) {
        for (const archive of [
          inMemory,
          new Bun.Archive({ in: Bun.file(start + "in") }, options),
          new Bun.Archive(Bun.file(start + "whole")),
          new Bun.Archive(Bun.file(start + "padded").slice(1)),
        ]) {
          rmSync("new", { recursive: true, force: true });
          await Bun.write("target", "");
          await leaving(() => Bun.write(start + "new/out", archive, { mode: 0o644 }));
          await leaving(() => Bun.write(start + "link", archive));
          await leaving(() => Bun.Archive.write(cwd + "/new/static", archive));
          await leaving(() => archive.extract(cwd + "/new"));
          const all = [await leaving(() => archive.files()), new Map([["in", Bun.file("new/in")]])];
          for (const path of ["new/out", "new/static", "target"]) all.push(await new Bun.Archive(Bun.file(path)).files());
          console.log(...(await Promise.all(all.map(files => files.get("in").text()))));
        }
      }`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({
      stdout: Buffer.alloc(120, "in in in in in\n").toString(),
      stderr: "",
      exitCode: 0,
    });
    expect(listing(join(String(dir), "other"))).toEqual(["in"]);
  });

  test.concurrent.skipIf(!isWindows)("takes a long path only with a drive if long paths are off", async () => {
    const [folder, file] = [Buffer.alloc(100, "a").toString(), Buffer.alloc(160, "b").toString()];
    using dir = tempDir("archive-long", { in: "in" });
    await Bun.write(join(String(dir), folder, file), "kept");
    const script = `
      import { dlopen, toArrayBuffer } from "bun:ffi";
      import { resolve } from "node:path";
      const { RtlGetCurrentPeb } = dlopen("ntdll.dll", { RtlGetCurrentPeb: { returns: "ptr" } }).symbols;
      // IsLongPathAwareProcess, which is not set if LongPathsEnabled is 0.
      new Uint8Array(toArrayBuffer(RtlGetCurrentPeb(), 3, 1))[0] &= 0x7f;
      const [options, long] = [${JSON.stringify(options)}, "${folder}/${file}"];
      const show = async (path, call) =>
        console.log(await call(path).then(String, error => [error.code, error.syscall, error.path === path].join()));
      const archive = new Bun.Archive({ in: Bun.file(resolve("in")) }, options);
      const entry = async path => (await new Bun.Archive({ in: Bun.file(path) }, options).files()).get("in").text();
      await show(long, path => Bun.write(path, archive));
      await show("new/" + long, path => Bun.write(path, archive));
      await show(long, entry);
      await show(long, path => new Bun.Archive(Bun.file(path)).files());
      await show("${file}-", path => {
        process.chdir("${folder}");
        const written = Bun.write(path, archive);
        process.chdir("..");
        return written;
      });
      await show(resolve(long), entry);
      await show(resolve("made", long), async path => {
        await Bun.write(path, archive);
        return (await new Bun.Archive(Bun.file(path)).files()).get("in").text();
      });`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({
      stdout: Buffer.alloc(85, "ENOENT,open,true\n").toString() + "kept\nin\n",
      stderr: "",
      exitCode: 0,
    });
    expect(listing(String(dir))).toEqual([
      folder,
      `${folder}/${file}`,
      "in",
      "made",
      `made/${folder}`,
      `made/${folder}/${file}`,
    ]);
  });

  test.concurrent.skipIf(!isWindows)("leaves a file alone that has the name of a share or a stream", async () => {
    using dir = tempDir("archive-share", { in: "in" });
    const script = `
      const archive = new Bun.Archive({ in: Bun.file("in") }, ${JSON.stringify(options)});
      for (const write of [Bun.write, Bun.Archive.write]) {
        console.log(await write("//127.0.0.1/in", archive, { createPath: false }).then(String, () => "rejected"));
      }
      await Bun.Archive.write("q:in", archive).catch(() => {});`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({
      stdout: "rejected\nrejected\n",
      stderr: "",
      exitCode: 0,
    });
    expect(readFileSync(join(String(dir), "in"), "utf8")).toBe("in");
  });

  test.concurrent.skipIf(!isPosix)("is not written to the path of a directory", async () => {
    using dir = tempDir("archive-slash", { in: "in" });
    const archive = new Bun.Archive({ in: Bun.file(join(String(dir), "in")) }, options);
    for (const path of [`${dir}/new/`, `${dir}/in/`, `${dir}/.`, String(dir)]) {
      expect(await Bun.write(path, archive).catch(error => error)).toMatchObject({ syscall: "open" });
    }
    expect(listing(String(dir))).toEqual(["in"]);
  });

  test.concurrent("ends in the directory that it began in", async () => {
    using dir = tempDir("archive-chdir", { "in": counting(8 * MiB), "old": "old", "other/x": "" });
    const script = `
      const fs = require("fs"), { resolve } = require("path");
      const archive = new Bun.Archive({ in: Bun.file(resolve("in")) }, { ...${JSON.stringify(options)}, level: 9 });
      for (const name of ["new", "old"]) {
        const before = fs.readdirSync(".").length;
        const written = Bun.write(name, archive);
        while (fs.readdirSync(".").length === before && Bun.peek.status(written) === "pending") await Bun.sleep(0);
        process.chdir("other");
        const length = await written;
        process.chdir("..");
        console.log(length === fs.statSync(name).size);
      }`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({
      stdout: "true\ntrue\n",
      stderr: "",
      exitCode: 0,
    });
    expect(listing(String(dir))).toEqual(["in", "new", "old", "other", "other/x"]);
  });

  test.concurrent.skipIf(!canMount)("fails where there is no room for a copy", async () => {
    using dir = tempDir("archive-full", { in: noise(600_000), small: {} });
    const script = `
      import fs from "node:fs";
      const archive = new Bun.Archive({ in: Bun.file("in") }, ${JSON.stringify(options)});
      fs.writeFileSync("small/out", "");
      fs.linkSync("small/out", "small/hard");
      fs.symlinkSync("out", "small/link");
      for (const path of ["small/out", "small/link"]) {
        fs.truncateSync(path);
        const { code, path: named } = await Bun.write(path, archive).catch(error => error);
        console.log(code, named, fs.statSync(path).nlink, fs.readdirSync("small").sort().join());
      }
      const old = Buffer.alloc(600_000, "old");
      fs.writeFileSync("small/out", old);
      console.log(await Bun.write("small/out", archive).catch(error => error.code), fs.readFileSync("small/out").equals(old));`;
    const mount = 'mount -t tmpfs -o size=1m tmpfs small && exec "$0" -e "$1"';
    expect(await run(["unshare", "-Urm", "/bin/sh", "-c", mount, bunExe(), script], String(dir))).toEqual({
      stdout: "ENOSPC small/out 2 hard,link,out\nENOSPC small/link 2 hard,link,out\nENOSPC true\n",
      stderr: "",
      exitCode: 0,
    });
  });

  test.concurrent.skipIf(!canMount)("needs no room next to /dev/stdout", async () => {
    using dir = tempDir("archive-dev", { in: noise(300_000) });
    const script = `
      const archive = new Bun.Archive({ in: Bun.file("in") }, ${JSON.stringify(options)});
      for (const path of ["/dev/stdout", "//dev/../dev/./stdout"]) await Bun.write(path, archive);`;
    const mount =
      'mount -t tmpfs -o size=64k tmpfs /dev && ln -s /proc/self/fd/1 /dev/stdout && exec "$0" -e "$1" > out';
    expect(await run(["unshare", "-Urm", "/bin/sh", "-c", mount, bunExe(), script], String(dir))).toEqual({
      stdout: "",
      stderr: "",
      exitCode: 0,
    });
    expect((await new Bun.Archive(Bun.file(join(String(dir), "out"))).files()).get("in")?.size).toBe(300_000);
  });

  // It takes a file that belongs to another user.
  test.concurrent.skipIf(!isPosix || !isRoot)("does not empty a file whose mode it may not change", async () => {
    using dir = tempDir("archive-owner", { in: "in", out: "kept" });
    chmodSync(String(dir), 0o777);
    chmodSync(join(String(dir), "out"), 0o666);
    const script = `
      process.setuid(65534);
      for (const entry of ["in memory", Bun.file("in")]) {
        const archive = new Bun.Archive({ entry }, ${JSON.stringify(options)});
        console.log(await Bun.write("out", archive, { mode: 0o600 }).catch(error => error.code));
      }`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({
      stdout: "EPERM\nEPERM\n",
      stderr: "",
      exitCode: 0,
    });
    expect([listing(String(dir)), readFileSync(join(String(dir), "out"), "utf8")]).toEqual([["in", "out"], "kept"]);
  });

  test.concurrent.skipIf(!isPosix)("has few files open at a time", async () => {
    const small = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`small/${i}`, "x"]));
    using dir = tempDir("archive-fds", { first: noise(MiB), ...small });
    const script = `
      const names = ["first", ...require("fs").readdirSync("small").map(name => "small/" + name)];
      const files = Object.fromEntries(names.map(name => [name, Bun.file(name)]));
      await Bun.Archive.write("out", files, { ...${JSON.stringify(options)}, level: 9 });
      console.log((await new Bun.Archive(Bun.file("out")).files()).size);`;
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", 'ulimit -n 64 && exec "$0" -e "$1"', bunExe(), script],
      env: { ...bunEnv, UV_THREADPOOL_SIZE: "4" },
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "301\n", stderr: "", exitCode: 0 });
  });

  test.concurrent("can be written to one of its entries", async () => {
    using dir = tempDir("archive-itself", { a: "a" });
    const out = join(String(dir), "out");
    const files = { a: Bun.file(join(String(dir), "a")), out: Bun.file(out), b: "b" };
    expect(await Bun.Archive.write(out, files, options).catch(error => error)).toMatchObject({ code: "ENOENT" });
    for (const contents of ["", "what was there"]) {
      writeFileSync(out, contents);
      await Bun.Archive.write(out, files, options);
      expect(await texts(new Bun.Archive(Bun.file(out)))).toEqual({ a: "a", out: contents, b: "b" });
    }
  });

  describe("as the input", () => {
    const made = new Bun.Archive({ "a.txt": text, "sub/b.txt": "b" }, options).bytes();
    const check = async (data: Blob, dir: string) => {
      const archive = () => new Bun.Archive(typeof data === "function" ? (data as any)() : data);
      expect(await texts(archive())).toEqual({ "a.txt": text, "sub/b.txt": "b" });
      expect(await texts(archive(), "sub/*")).toEqual({ "sub/b.txt": "b" });
      expect(await archive().extract(join(dir, "out"))).toBe(2);
      expect(listing(join(dir, "out"))).toEqual(["a.txt", "sub", "sub/b.txt"]);
      expect(Buffer.from(await archive().bytes()).equals(await made)).toBe(true);
      expect(Buffer.from(await (await archive().blob()).bytes()).equals(await made)).toBe(true);
      await Bun.Archive.write(join(dir, "copy"), archive());
      expect(readFileSync(join(dir, "copy")).equals(await made)).toBe(true);
      expect(await Bun.write(join(dir, "written"), archive())).toBe((await made).length);
      expect(readFileSync(join(dir, "written")).equals(await made)).toBe(true);
    };

    test.concurrent("a file descriptor, wherever it is", async () => {
      using dir = tempDir("archive-input", { in: Buffer.from(await made) });
      const fd = openSync(join(String(dir), "in"), "r");
      try {
        readSync(fd, Buffer.alloc(10));
        await check(Bun.file(fd), String(dir));
      } finally {
        closeSync(fd);
      }
    });

    test.concurrent("a Bun.file(), written to one whose size is known", async () => {
      using dir = tempDir("archive-input", { in: Buffer.from(await made), short: "short" });
      for (const name of ["short", "missing"]) {
        const out = Bun.file(join(String(dir), name));
        await out.exists();
        await Bun.write(out, new Bun.Archive(Bun.file(join(String(dir), "in"))));
        expect(readFileSync(join(String(dir), name)).equals(await made)).toBe(true);
      }
    });

    test.concurrent("a Bun.file(), which goes to S3 in parts", async () => {
      using dir = tempDir("archive-input", { in: Buffer.concat([await made, Buffer.alloc(6 * MiB)]) });
      const parts: number[] = [];
      using server = Bun.serve({
        port: 0,
        async fetch(request) {
          const { length } = await request.bytes();
          if (request.method === "PUT") parts.push(length);
          const result = request.url.includes("uploadId")
            ? "<CompleteMultipartUploadResult><ETag>e</ETag></CompleteMultipartUploadResult>"
            : "<InitiateMultipartUploadResult><UploadId>u</UploadId></InitiateMultipartUploadResult>";
          return new Response(result, { headers: { etag: '"e"' } });
        },
      });
      const s3 = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c", endpoint: server.url.href });
      await s3.write("out", new Bun.Archive(Bun.file(join(String(dir), "in"))));
      expect(parts.sort()).toEqual([MiB + (await made).length, 5 * MiB]);
    });

    test.concurrent.skipIf(!canMount)("a Bun.file(), written to where there is room for it once", async () => {
      using dir = tempDir("archive-full", { in: Buffer.concat([await made, noise(600_000)]), small: {} });
      const script = `
        for (let i = 0; i < 2; i++) await Bun.write("small/out", new Bun.Archive(Bun.file("in")));
        console.log(require("fs").readFileSync("small/out").equals(await Bun.file("in").bytes()));`;
      const mount = 'mount -t tmpfs -o size=1m tmpfs small && exec "$0" -e "$1"';
      expect(await run(["unshare", "-Urm", "/bin/sh", "-c", mount, bunExe(), script], String(dir))).toEqual({
        stdout: "true\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent.skipIf(!isLinux)("a file that has no size, and no end", async () => {
      const endless = Bun.file("/proc/self/pagemap");
      expect(await failure(new Bun.Archive(endless).files())).toMatchObject({ code: "EFBIG" });
      expect(await failure(new Bun.Archive({ endless }, options).bytes())).toMatchObject({ code: "EFBIG" });
    });

    test.concurrent("a directory, which leaves the destination alone", async () => {
      using dir = tempDir("archive-input", { out: "kept" });
      for (const write of [Bun.write, Bun.Archive.write]) {
        const archive = new Bun.Archive(Bun.file(String(dir)));
        const codes = await Promise.all([write(join(String(dir), "out"), archive), archive.files()].map(failure));
        expect(codes).toMatchObject([{ code: "EISDIR" }, { code: "EISDIR" }]);
      }
      expect(readFileSync(join(String(dir), "out"), "utf8")).toBe("kept");
    });

    test.concurrent("a Bun.file() that it is written to", async () => {
      using dir = tempDir("archive-input", { in: Buffer.from(await made) });
      const path = join(String(dir), "in");
      for (const write of [Bun.write, Bun.Archive.write]) {
        await write(path, new Bun.Archive(Bun.file(path)));
        expect(readFileSync(path).equals(await made)).toBe(true);
      }
      linkSync(path, join(String(dir), "link"));
      await Bun.write(join(String(dir), "link"), new Bun.Archive(Bun.file(path)));
      expect(readFileSync(path).equals(await made)).toBe(true);
    });

    test.concurrent("a Bun.file()", async () => {
      using dir = tempDir("archive-input", { in: Buffer.from(await made) });
      await check(Bun.file(join(String(dir), "in")), String(dir));
    });

    test.concurrent("a Bun.file() whose path has more than 260 characters", async () => {
      using dir = tempDir("archive-input", { short: Buffer.from(await made) });
      const name = Buffer.alloc(200, "a").toString();
      mkdirSync(join(String(dir), name));
      for (let i = 0; i < 2; i++) {
        await Bun.Archive.write(join(String(dir), name, name), new Bun.Archive(Bun.file(join(String(dir), "short"))));
      }
      await check(Bun.file(join(String(dir), name, name)), String(dir));
      const script = `
        import { lstatSync } from "node:fs";
        const path = "${name}/${name}";
        const names = new Bun.Archive(Bun.file(path)).files().then(files => [...files.keys()].join());
        console.log(await names.catch(error => error.code), !!lstatSync(path, { throwIfNoEntry: false }));`;
      const { stdout, stderr, exitCode } = await run([bunExe(), "-e", script], String(dir));
      expect(stderr).toBe("");
      // For a relative one, Windows goes by LongPathsEnabled.
      expect(stdout).toBeOneOf(["a.txt,sub/b.txt true\n", ...(isWindows ? ["ENOENT false\n"] : [])]);
      expect(exitCode).toBe(0);
    });

    test.concurrent.each(["in.", "in "])("a Bun.file() called %j", async name => {
      using dir = tempDir("archive-input", { in: "another file" });
      await Bun.write(join(String(dir), name), Buffer.concat([await made, noise(1000)]));
      await check(Bun.file(join(String(dir), name)).slice(0, (await made).length), String(dir));
    });

    test.concurrent("a slice of a Bun.file() and of a Blob", async () => {
      const padded = Buffer.concat([noise(1000), await made, build([{ name: "behind" }])]);
      using dir = tempDir("archive-input", { in: padded });
      const end = 1000 + (await made).length;
      await check(Bun.file(join(String(dir), "in")).slice(1000, end), String(dir));
      await check(new Blob([padded]).slice(1000, end), String(dir));
    });

    test.concurrent("a file in S3", async () => {
      using dir = tempDir("archive-input", {});
      using server = Bun.serve({
        port: 0,
        fetch: async request =>
          request.url.endsWith("/there") ? new Response(await made) : new Response("", { status: 404 }),
      });
      const s3 = new Bun.S3Client({ accessKeyId: "a", secretAccessKey: "b", bucket: "c", endpoint: server.url.href });
      await check(s3.file("there"), String(dir));
      expect(await failure(new Bun.Archive(s3.file("gone")).files())).toMatchObject({ code: "NoSuchKey" });
    });

    test.concurrent.skipIf(!isPosix)("a pipe", async () => {
      using dir = tempDir("archive-input", { in: Buffer.from(await made) });
      const script = `console.log([...(await new Bun.Archive(Bun.stdin).files()).keys()].join())`;
      expect(await run(["/bin/sh", "-c", 'cat in | "$0" -e "$1"', bunExe(), script], String(dir))).toEqual({
        stdout: "a.txt,sub/b.txt\n",
        stderr: "",
        exitCode: 0,
      });
    });

    test.concurrent.skipIf(!isPosix)("a named pipe whose writer waits for it to be opened", async () => {
      using dir = tempDir("archive-input", {});
      const fifo = join(String(dir), "fifo");
      mkfifo(fifo);
      // On macOS, Bun.file() is not told of the end of a named pipe.
      const slice = Bun.file(fifo).slice(0, (await made).length);
      const [read] = await Promise.all([texts(new Bun.Archive(slice)), writeFile(fifo, await made)]);
      expect(read).toEqual({ "a.txt": text, "sub/b.txt": "b" });
    });

    test.concurrent.skipIf(!isWindows)("a named pipe, over the first connection", async () => {
      const [pipe, replies] = [`\\\\.\\pipe\\archive-${crypto.randomUUID()}`, [await made]];
      await using server = createServer(socket => socket.on("error", () => {}).end(replies.shift() ?? ""));
      await once(server.listen(pipe), "listening");
      expect(await failure(new Bun.Archive({ it: Bun.file(pipe) }, options).bytes())).toMatchObject({ code: "ENODEV" });
      expect(await texts(new Bun.Archive(Bun.file(pipe)))).toEqual({ "a.txt": text, "sub/b.txt": "b" });
    });

    test.concurrent("standard input, once", async () => {
      using dir = tempDir("archive-input", { first: "old", second: "kept" });
      const script = `
        const archive = new Bun.Archive(Bun.stdin);
        const first = Bun.write("first", archive);
        const code = promise => promise.catch(error => error.code);
        console.log(await first, await code(archive.files()), await code(Bun.Archive.write("second", archive)));`;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: bunEnv,
        cwd: String(dir),
        stdin: "pipe",
        stderr: "pipe",
      });
      proc.stdin.write(await made);
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({
        stdout: `${(await made).length} ERR_INVALID_STATE ERR_INVALID_STATE\n`,
        stderr: "",
        exitCode: 0,
      });
      expect(readFileSync(join(String(dir), "first")).equals(await made)).toBe(true);
      expect(readFileSync(join(String(dir), "second"), "utf8")).toBe("kept");
    });
  });
});

describe.concurrent("the format of existing data", () => {
  const zipped = build([{ name: "a", data: "a" }]);
  const tar = new Bun.Archive({ a: "a" }).bytes();
  type Options = Bun.ArchiveOptions | Bun.ZipArchiveOptions;
  const everyMethod = async (data: Uint8Array | Blob, options: Options) => {
    using dir = tempDir("archive-format", {});
    const archive = new Bun.Archive(data, options);
    const results = await Promise.all(
      [
        archive.files(),
        archive.extract(join(String(dir), "out")),
        archive.bytes(),
        archive.blob(),
        Bun.write(join(String(dir), "one"), archive),
        Bun.Archive.write(join(String(dir), "two"), archive),
        Bun.Archive.write(join(String(dir), "three"), data, options),
      ].map(failure),
    );
    return [...new Set(results.map(it => ("message" in it ? it.message : "resolved")))];
  };

  test("is accepted if it is the one that was named", async () => {
    expect(await everyMethod(zipped, zip)).toEqual(["resolved"]);
    expect(await everyMethod(await tar, { format: "tar" })).toEqual(["resolved"]);
    expect(await everyMethod(Bun.gzipSync(await tar), { format: "tar" })).toEqual(["resolved"]);
  });

  test("is refused otherwise", async () => {
    expect(await everyMethod(zipped, { format: "tar" })).toEqual(["Unrecognized archive format", "ReadError"]);
    expect(await everyMethod(new Blob([]), zip)).toEqual([
      "invalid ZIP archive: no end of central directory record found",
    ]);
    expect(await everyMethod(await tar, zip)).toEqual([
      "invalid ZIP archive: no end of central directory record found",
    ]);
  });

  test("is tar for a tarball that has a zip archive in it", async () => {
    const outer = await new Bun.Archive({ "inner.zip": zipped }).bytes();
    expect([...(await new Bun.Archive(outer).files()).keys()]).toEqual(["inner.zip"]);
    for (const damaged of [outer.with(0, 1), outer.with(257, 0), outer.subarray(1)]) {
      expect(await failure(new Bun.Archive(damaged).files())).toMatchObject({ message: "Unrecognized archive format" });
    }
  });

  test("has to be named for a zip archive in the middle of something else", async () => {
    const [front, behind] = [Buffer.concat([Buffer.from("PKG"), noise(600)]), noise(100)];
    for (const parts of [
      [front, zipped],
      [zipped, behind],
    ]) {
      expect(await texts(new Bun.Archive(Buffer.concat(parts)))).toEqual({ a: "a" });
    }
    expect(await texts(new Bun.Archive(Buffer.concat([noise(16), zipped, behind])))).toEqual({ a: "a" });
    const embedded = Buffer.concat([noise(17), zipped, behind]);
    expect(await failure(new Bun.Archive(embedded).files())).toMatchObject({ message: "Unrecognized archive format" });
    expect(await texts(new Bun.Archive(embedded, zip))).toEqual({ a: "a" });
  });

  const either = { code: undefined, message: "The archive can be read as a tarball and as a zip archive" };

  test.each(["digits", "blank"] as const)("has to be named for what starts like both (%s)", async checksum => {
    const { bytes } = likeTarball(build([{ name: "a", data: Buffer.alloc(2000) }]), checksum);
    using dir = tempDir("archive-format", {});
    expect(await failure(new Bun.Archive(bytes).files())).toEqual(either);
    expect(await failure(new Bun.Archive(bytes).extract(String(dir)))).toEqual(either);
    expect((await new Bun.Archive(bytes.subarray(0, 1536), { format: "tar" }).files()).size).toBe(1);
    expect([...(await new Bun.Archive(bytes, zip).files()).keys()]).toEqual(["a"]);
  });

  test("has to be named for a zip archive behind zeros, which are an empty tarball by themselves", async () => {
    using dir = tempDir("archive-format", { in: Buffer.concat([Buffer.alloc(2048), zipped]) });
    expect(await texts(new Bun.Archive(Buffer.concat([Buffer.alloc(511), zipped])))).toEqual({ a: "a" });
    for (const length of [512, 1024]) {
      const zeros = Buffer.alloc(length);
      for (const parts of [
        [zeros, zipped],
        [zeros, zipped, zeros],
      ]) {
        expect(await failure(new Bun.Archive(Buffer.concat(parts)).files())).toEqual(either);
        expect(await texts(new Bun.Archive(Buffer.concat(parts), zip))).toEqual({ a: "a" });
      }
      expect(await failure(new Bun.Archive(Buffer.concat([zeros, zipped, zipped])).files())).toEqual(either);
    }
    expect(await failure(new Bun.Archive(Bun.file(join(String(dir), "in"))).files())).toEqual(either);
    expect(await texts(new Bun.Archive(Buffer.alloc(1024)))).toEqual({});
    const outer = await new Bun.Archive({ "inner.zip": zipped }).bytes();
    for (const length of [512, 1024, 200 * 512]) {
      const files = await new Bun.Archive(Buffer.concat([Buffer.alloc(length), outer])).files();
      expect([...files.keys()]).toEqual(["inner.zip"]);
    }
  });

  test("is tar for a damaged tarball behind zeros that has a zip archive in it", async () => {
    const outer = await new Bun.Archive({ empty: "", "inner.zip": zipped }).bytes();
    const files = await new Bun.Archive(Buffer.concat([Buffer.alloc(512), outer.with(0, 1)])).files();
    expect([...files.keys()]).toEqual(["inner.zip"]);
  });

  test("is the outer one for a zip archive that has another in it", async () => {
    const cutOff = build([{ name: "a" }], Buffer.alloc(200, "c")).subarray(0, -200);
    for (const inner of [zipped, cutOff]) {
      const outer = await new Bun.Archive({ "inner.zip": inner }, { ...zip, compress: "store" }).bytes();
      expect([...(await new Bun.Archive(outer).files()).keys()]).toEqual(["inner.zip"]);
    }
  });

  test("is not recognized for what is neither", async () => {
    expect(await failure(new Bun.Archive(noise(2000)).files())).toEqual({
      code: undefined,
      message: "Unrecognized archive format",
    });
    using dir = tempDir("archive-format", {});
    expect(await failure(new Bun.Archive(noise(2000)).extract(String(dir)))).toEqual({
      code: undefined,
      message: "ReadError",
    });
    expect(await failure(new Bun.Archive(zipped.subarray(0, -1)).files())).toEqual({
      code: "ERR_ZIP_INVALID_ARCHIVE",
      message: "invalid ZIP archive: no end of central directory record found",
    });
  });

  test("can be named when an Archive is written", async () => {
    using dir = tempDir("archive-format", {});
    const write = (options: Options) =>
      failure(Bun.Archive.write(join(String(dir), "out"), new Bun.Archive(zipped), options));
    expect(await write(zip)).toEqual({ resolved: undefined });
    expect(await write({ format: "tar" })).toMatchObject({ message: "Unrecognized archive format" });
  });

  test("is not converted", async () => {
    using dir = tempDir("archive-format", {});
    const out = join(String(dir), "out");
    const message = "Archive: format option differs from the format of the archive";
    expect(() => Bun.Archive.write(out, new Bun.Archive({ a: "" }), zip)).toThrow(message);
    expect(() => Bun.Archive.write(out, new Bun.Archive({ a: "" }, zip), { format: "tar" })).toThrow(message);
    for (const attempt of [
      () => new Bun.Archive(zipped, { ...zip, compress: "store" }),
      () => Bun.Archive.write(out, new Bun.Archive(zipped, { compress: "gzip" }), zip),
    ]) {
      expect(attempt).toThrow("Archive: compress option does not apply to an existing zip archive");
    }
  });

  test("a missing file is reported by the method", async () => {
    using dir = tempDir("archive-missing", {});
    const path = join(String(dir), "missing.zip");
    const archive = new Bun.Archive(Bun.file(path));
    for (const method of ["files", "bytes", "blob"] as const) {
      expect(await archive[method]().catch(error => error)).toMatchObject({ code: "ENOENT", path });
    }
  });

  test("blob() has what is in the file when it is called", async () => {
    using dir = tempDir("archive-blob", { in: zipped });
    const blob = await new Bun.Archive(Bun.file(join(String(dir), "in"))).blob();
    writeFileSync(join(String(dir), "in"), "");
    expect(Buffer.from(await blob.bytes())).toEqual(zipped);
  });
});

test.concurrent("Archive.write() overrides the compression of an Archive", async () => {
  using dir = tempDir("archive-override", { a: text });
  const out = join(String(dir), "out");
  const methodWith = async (made: object, written?: object) => {
    await Bun.Archive.write(out, new Bun.Archive({ text }, { ...zip, ...made }), written);
    return parse(readFileSync(out))[0].method;
  };
  expect(await methodWith({ compress: "zstd" })).toBe(93);
  expect(await methodWith({ compress: "zstd" }, { level: 20 })).toBe(93);
  expect(await methodWith({ compress: "zstd" }, { compress: "store" })).toBe(0);
  expect(await methodWith({ compress: "store" }, { ...zip, compress: "deflate" })).toBe(8);

  const tar = new Bun.Archive({ a: Bun.file(join(String(dir), "a")) });
  await Bun.Archive.write(out, tar, { compress: "gzip" });
  expect(gunzipSync(readFileSync(out)).equals(await tar.bytes())).toBe(true);
});

describe.concurrent("Archive.write() to a path that ends with .zip", () => {
  type Options = Parameters<typeof Bun.Archive.write>[2];
  async function written(name: string, data: Bun.ArchiveInput | Bun.Archive, options?: Options) {
    using dir = tempDir("archive-extension", { "in.zip": {} });
    await Bun.Archive.write(join(String(dir), name), data, options);
    return readFileSync(join(String(dir), name));
  }
  const formatOf = (bytes: Buffer) =>
    bytes[0] === 0x50 ? `zip ${parse(bytes).map(it => it.method)}` : bytes[0] === 0x1f ? "tar.gz" : "tar";

  test.each([
    ["a.zip", undefined, "zip 8"],
    ["a.ZIP", undefined, "zip 8"],
    ["a.tar.Zip", undefined, "zip 8"],
    [".zip", undefined, "zip 8"],
    ["a.zip", { format: undefined }, "zip 8"],
    ["a.zip", { compress: "deflate" }, "zip 8"],
    ["a.zip", { compress: "store" }, "zip 0"],
    ["a.zip", { compress: "zstd", level: 22 }, "zip 93"],
    ["a.zip", { format: "tar" }, "tar"],
    ["a.zip", { compress: "gzip" }, "tar.gz"],
    ["a.zip", { format: "tar", compress: "gzip" }, "tar.gz"],
    ["a.tar", zip, "zip 8"],
    ["zip", undefined, "tar"],
    ["azip", undefined, "tar"],
    ["a.zipx", undefined, "tar"],
    ["a.zip.tmp", undefined, "tar"],
    ["in.zip/a", undefined, "tar"],
    ["a.jar", undefined, "tar"],
    ["a.tar.gz", undefined, "tar"],
  ] as const)("%s with %j is %s", async (name, options, format) => {
    for (const files of [{ text }, { text: Bun.file(import.meta.path).slice(0, 2000) }]) {
      const bytes = await written(name, files, options);
      expect(formatOf(bytes)).toBe(format);
      expect(await texts(new Bun.Archive(bytes))).toEqual(await texts(new Bun.Archive(files)));
    }
  });

  test("an object without entries makes an empty zip archive", async () => {
    expect(await written("a.zip", {})).toEqual(build([]));
  });

  test("level is that of Deflate", async () => {
    const files = { data: counting(200_000) };
    const [fast, small] = [await written("a.zip", files, { level: 1 }), await written("a.zip", files, { level: 12 })];
    expect(small.length).toBeLessThan(fast.length);
  });

  test("throws for what format would throw for", () => {
    using dir = tempDir("archive-extension", {});
    const write = (data: any, options?: any) => () => Bun.Archive.write(join(String(dir), "a.zip"), data, options);
    expect(write({ a: "", "./a": "" })).toThrow('Failed to create zip archive: more than one key stands for "a"');
    expect(write(new Map([["a", "a"]]))).toThrow("Expected an object, Blob, TypedArray, ArrayBuffer, or Archive");
    expect(write({ a: "" }, { level: 13 })).toThrow("Archive: level must be between 1 and 12");
    expect(write({ a: "" }, { compress: "lzma" })).toThrow('compress option must be "deflate", "store" or "zstd"');
    expect(write({ a: "" }, { ...zip, compress: "gzip" })).toThrow('compress option must be "deflate", "store"');
    expect(write({ a: "" }, { format: "tar", compress: "store" })).toThrow('compress option must be "gzip"');
    expect(readdirSync(String(dir))).toEqual([]);
  });

  test("existing data stays as it is", async () => {
    const tar = Buffer.from(await new Bun.Archive({ text }).bytes());
    for (const bytes of [tar, Buffer.from("neither")]) {
      using dir = tempDir("archive-extension", { in: bytes });
      const { buffer } = new Uint8Array(bytes);
      for (const data of [
        bytes,
        buffer,
        new DataView(buffer),
        new Blob([bytes]),
        new File([bytes], "a.zip"),
        Bun.file(join(String(dir), "in")),
        new Bun.Archive(bytes),
      ]) {
        expect((await written("a.zip", data)).equals(bytes)).toBe(true);
      }
    }
    expect(await written("a.zip", new Uint8Array())).toHaveLength(0);
    expect(await written("a.zip", new Blob([]))).toEqual(await written("a.tar", new Blob([])));
  });

  test("an Archive keeps its format", async () => {
    using dir = tempDir("archive-extension", { in: text });
    const out = join(String(dir), "a.zip");
    for (const files of [{ text }, { text: Bun.file(join(String(dir), "in")) }]) {
      for (const write of [Bun.write, Bun.Archive.write]) {
        await write(out, new Bun.Archive(files));
        expect(formatOf(readFileSync(out))).toBe("tar");
      }
    }
  });
});

test.concurrent.each([
  ["Asia/Kolkata", "2024-01-01T05:30:00.000Z", "2024-07-01T05:30:00.000Z", Date.UTC(1979, 11, 31, 18, 30)],
  ["America/New_York", "2023-12-31T19:00:00.000Z", "2024-06-30T20:00:00.000Z", Date.UTC(1980, 0, 1, 5)],
])("the MS-DOS time is that of %s", async (TZ, january, july, read) => {
  using dir = tempDir("zip-zone", { "in.zip": build([{ name: "a" }]), "january": "", "july": "" });
  utimesSync(join(String(dir), "january"), 0, Date.UTC(2024, 0) / 1000);
  utimesSync(join(String(dir), "july"), 0, Date.UTC(2024, 6) / 1000);
  const script = `
    const inMemory = month => new File([], "", { lastModified: Date.UTC(2024, month) });
    const files = { a: inMemory(0), b: inMemory(6), c: Bun.file("january"), d: Bun.file("july") };
    await Bun.write("out.zip", new Bun.Archive(files, { format: "zip" }));
    console.log((await new Bun.Archive(Bun.file("in.zip")).files()).get("a").lastModified);`;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, TZ },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${read}\n`, stderr: "", exitCode: 0 });
  expect(parse(readFileSync(join(String(dir), "out.zip"))).map(it => it.dos)).toEqual([january, july, january, july]);
});

test.concurrent.each(["America/New_York", "Europe/London", "Australia/Lord_Howe", "Pacific/Apia"])(
  "extract() and files() agree on the times around which clocks change in %s",
  async TZ => {
    const days = [
      "2024-3-10",
      "2024-11-3",
      "2024-3-31",
      "2024-10-27",
      "2024-4-7",
      "2024-10-6",
      "2011-12-30",
      "2107-15-31",
    ];
    const entries = days.flatMap(day => {
      const [year, month, date] = day.split("-").map(Number);
      return Array.from({ length: 10 }, (_, i) => ({
        name: `${day}-${i}`,
        date: ((year - 1980) << 9) | (month << 5) | date,
        time: ((i >> 1) << 11) | ((i & 1) * (30 << 5)),
      }));
    });
    using dir = tempDir("zip-zone", { "in.zip": build(entries) });
    const script = `
      const archive = new Bun.Archive(Bun.file("in.zip"));
      await archive.extract("out");
      for (const [name, file] of await archive.files()) {
        const local = new Date(Bun.file("out/" + name).lastModified);
        if (+local !== file.lastModified) console.log(name, local, new Date(file.lastModified));
      }
      process.env.TZ = "Asia/Kolkata";
      await archive.extract("later", { glob: "2024-4-7-9" });
      console.log(new Date(Bun.file("later/2024-4-7-9").lastModified).toISOString());
      process.env.TZ = "${TZ}";
      console.log(new Date(Bun.file("out/2024-4-7-9").lastModified).toString().slice(0, 21));`;
    expect(await run([bunExe(), "-e", script], String(dir), { ...bunEnv, TZ })).toEqual({
      stdout: "2024-04-06T23:00:00.000Z\nSun Apr 07 2024 04:30\n",
      stderr: "",
      exitCode: 0,
    });
  },
);

test.concurrent.each([
  ["lib/**", ["lib/a", "lib/b", "lib/c", "lib/d"], 4],
  ["lib/a", ["lib/a"], 1],
  ["./lib/a", ["lib/a"], 1],
  ["!./lib/**", ["e", "f/g"], 2],
  ["../**", [], 0],
  ["!lib/**", ["e", "f/g"], 2],
  ["..", [], 0],
])("files() and extract() select the same entries with the glob %p", async (glob, names, count) => {
  using dir = tempDir("zip-glob", {});
  const long = `../f/${Buffer.alloc(40_000, "./")}g`;
  const archive = new Bun.Archive(
    build(["./lib/a", "lib//b", "lib\\c", "../lib/d", "..", "e", long].map(name => ({ name }))),
  );
  expect([...(await archive.files(glob)).keys()]).toEqual(names);
  expect(await archive.extract(String(dir), { glob })).toBe(count);
});

test.concurrent("extra fields that have as many Unicode paths as fit", async () => {
  const filled = (crc: number, path: string) => {
    const one = field(0x7075, Buffer.of(1), u32(crc), Buffer.from(path));
    return Buffer.alloc(0xffff - (0xffff % one.length), one);
  };
  const [stale, current, long] = [filled(0, ""), filled(crc32("a"), "a"), Buffer.alloc(0xffff, "b")];
  const entries = Array.from({ length: 30 }, () => [
    { name: "a", extra: stale, local: { extra: current } },
    { name: long, extra: stale },
  ]);
  expect((await new Bun.Archive(build(entries.flat())).files()).size).toBe(2);
});

test.concurrent("Bun.inspect()", async () => {
  const files = { a: "a", "dir/": "", b: "b" };
  expect(Bun.inspect(new Bun.Archive(files, zip))).toBe("Archive {\n  files: 2\n}");
  const bytes = build([{ name: "a" }, { name: "dir/" }, { name: "link", mode: 0o120777, data: "a" }]);
  expect(Bun.inspect(new Bun.Archive(bytes))).toBe(`Archive (${bytes.length} bytes) {\n  files: 1\n}`);
  expect(Bun.inspect(new Bun.Archive(bytes.subarray(0, 50)))).toBe("Archive (50 bytes) {\n  files: 0\n}");
  expect(Bun.inspect(new Bun.Archive(Bun.file("not read")))).toBe("Archive {}");
});

describe.concurrent("an entry that cannot be read", () => {
  const deflated = deflateRawSync(text);
  const invalid = ["ERR_ZIP_INVALID_ARCHIVE", "invalid ZIP archive: "];
  const unsupported = ["ERR_ZIP_UNSUPPORTED_FEATURE", "unsupported ZIP feature: "];
  const corrupt = ["ERR_ZIP_ENTRY_CORRUPT", "ZIP entry is corrupt: "];

  describe.each<[string[], string, Partial<Raw>]>([
    [["ERR_ZIP_MISSING_PASSWORD", "missing ZIP password: "], 'entry "bad" is encrypted', { flags: 1 }],
    [unsupported, 'entry "bad" uses another encryption method than ZipCrypto or that of WinZip', { flags: 0x41 }],
    [unsupported, 'entry "bad" is patch data', { flags: 0x20 }],
    [unsupported, 'entry "bad" uses compression method 12', { method: 12 }],
    [invalid, 'local and central file names disagree for entry "bad"', { local: { name: "odd" } }],
    [invalid, 'entry "bad" has more than one name', { local: { extra: unicodePath("bad", "odd") } }],
    [
      invalid,
      'local and central file names disagree for entry "badé"',
      { name: "badé", local: { name: "bade/", flags: 0, extra: unicodePath("bade/", "badé") } },
    ],
    [
      invalid,
      'local and central file names disagree for entry "bad"',
      { flags: 0, local: { extra: unicodePath("bad", "é") } },
    ],
    [
      invalid,
      'entry "bad" overlaps the next entry or the central directory (possible zip bomb)',
      { compressedSize: 2001 },
    ],
    [invalid, 'local and central compression methods disagree for entry "bad"', { local: { method: 8 } }],
    [invalid, 'local and central encryption flags disagree for entry "bad"', { local: { flags: 1 } }],
    [invalid, 'local and central header crc-32 or sizes disagree for entry "bad"', { local: { crc32: 1 } }],
    [invalid, 'local and central header crc-32 or sizes disagree for entry "bad"', { local: { size: 1 } }],
    [invalid, 'local and central header crc-32 or sizes disagree for entry "bad"', { local: { compressedSize: 1 } }],
    [invalid, 'local and central header crc-32 or sizes disagree for entry "bad"', { flags: 8, local: { size: 1 } }],
    [
      invalid,
      'local and central header crc-32 or sizes disagree for entry "bad"',
      { flags: 8, method: 8, crc32: 0, size: 0, compressedSize: 0 },
    ],
    [
      invalid,
      'local and central header crc-32 or sizes disagree for entry "bad"',
      { flags: 8, method: 8, local: { compressedSize: deflated.length + 1 } },
    ],
    [
      invalid,
      'local and central compression methods disagree for entry "bad"',
      {
        data: "",
        compressed: Buffer.of(3, 0),
        compressedSize: 0xffffffff,
        extra: field(1, u64(2)),
        local: { method: 8, extra: field(1, u64(30)) },
      },
    ],
    [invalid, 'local and central file names disagree for entry "bad"', { local: { name: "Bad" } }],
    [invalid, 'local and central file names disagree for entry "badé"', { name: "badé", local: { name: "badè" } }],
    [
      invalid,
      'local and central file names disagree for entry "bad∩"',
      {
        name: Buffer.from("626164ef", "hex"),
        local: { extra: unicodePath(Buffer.from("626164ef", "hex"), "badé\0é") },
      },
    ],
    [
      invalid,
      'local and central file names disagree for entry "badé.js"',
      { name: "badé.js", extra: unicodePath("odd.md", "badé.js"), local: { name: "odd.md", extra: Buffer.of() } },
    ],
    [
      invalid,
      'local and central file names disagree for entry "bad"',
      { extra: unicodePath("odd", "bad"), local: { name: "odd", extra: Buffer.of() } },
    ],
    ...["odd.md", "..", "ba/../b.js", "ba\0.js"].map((name): [string[], string, Partial<Raw>] => [
      invalid,
      'local and central file names disagree for entry "badé.js"',
      { name: "badé.js", local: { name, flags: 0, extra: unicodePath(name, "badé.js") } },
    ]),
    [invalid, 'entry "bad/.." has ".." behind another part of its name', { name: "bad/..", data: "" }],
    [invalid, 'entry "bad/../bad" has ".." behind another part of its name', { name: "bad/../bad" }],
    [invalid, 'entry "../bad\\\\..\\\\bad/" has ".." behind another part of its name', { name: "../bad\\..\\bad/" }],
    [invalid, 'entry "bad/." has contents, and does not name a file', { name: "bad/.", size: 0 }],
    [
      invalid,
      'entry "bad/ò＼../a" has ".." behind another part of its name',
      { name: Buffer.from("bad/\x95\\../a", "latin1") },
    ],
    [invalid, 'entry "bad/" has contents, and does not name a file', { name: "bad/" }],
    [invalid, 'entry "bad/" has contents, and does not name a file', { name: "bad/", size: 0 }],
    [invalid, 'entry "bad\\\\" has contents, and does not name a file', { name: "bad\\" }],
    [invalid, 'entry "bad/." has contents, and does not name a file', { name: "bad/." }],
    [invalid, 'entry "bad" has contents, and does not name a file', { mode: 0o040755 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { data: "hi", method: 8, size: 0, mode: 0o040755 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { data: "", host: 0, mode: 0x10, size: 4096 }],
    [invalid, 'entry "badü/" has contents, and does not name a file', { name: Buffer.from("626164812f", "hex") }],
    [
      invalid,
      'local and central file names disagree for entry "badé"',
      { name: "badé", local: { name: "bad/x", flags: 0, extra: unicodePath("bad/x", "badé") } },
    ],
    [invalid, 'entry "bad" has contents, and does not name a file', { attributes: (0o040755 << 16) | 0o755 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { data: "123456", mode: 0o040755, size: 0 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { host: 0, mode: 0x10 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { host: 0, mode: 0x08 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { host: 0, mode: 0o666 }],
    [invalid, 'entry "bad" has contents, and does not name a file', { host: 0, mode: 0o040700, size: 0 }],
    [
      invalid,
      'entry "bad" has contents, and does not name a file',
      { host: 0, mode: (0o120777 << 16) >>> 0, size: 0, extra: field(0x000d, Buffer.alloc(12), Buffer.from("a")) },
    ],
    [
      invalid,
      'entry "badò\\\\" has contents, and does not name a file',
      { name: Buffer.from("bad\x95\\", "latin1"), flags: 0, size: 0 },
    ],
    [invalid, 'entry "bad" has more than one type', { data: "hi", method: 8, size: 0, crc32: 0, mode: 0o040755 }],
    ...[
      { mode: 0o040755, crc32: 0, size: 0, compressedSize: 0, local: { size: 2000, compressedSize: 2000 } },
      { method: 8, crc32: 0, size: 0, compressedSize: 0, local: { size: 0xffffffff, compressedSize: 0xffffffff } },
      { method: 8, crc32: 0, size: 0, compressedSize: 0 },
      { local: { compressedSize: 0xffffffff } },
    ].map((entry): [string[], string, Partial<Raw>] => [
      invalid,
      'local and central header crc-32 or sizes disagree for entry "bad"',
      entry,
    ]),
    [
      invalid,
      'local and central file names disagree for entry "badé"',
      { name: "badé", local: { name: "bade", flags: 0, extra: unicodePath("bade", "badé") } },
    ],
    [
      invalid,
      'local and central file names disagree for entry "bad/a"',
      { name: "bad/a", flags: 0, extra: unicodePath("bad\\a", "odd"), local: { name: "bad\\a", extra: Buffer.of() } },
    ],
    [invalid, 'entry "bad" has more than one type', { host: 0, mode: (0o120777 << 16) >>> 0 }],
    [invalid, 'entry "bad" has more than one type', { host: 0, mode: 0o040755 << 16 }],
    [invalid, 'entry "bad" has more than one type', { local: { extra: field(0x756e, u32(0), u16(0o120777)) } }],
    [
      invalid,
      'entry "bad" has more than one type',
      { local: { extra: field(0x6c78, Buffer.of(4), u16(0), u16(0o120777)) } },
    ],
  ])("%p %s", ([code, prefix], message, entry) => {
    const bytes = build([
      { name: "good", data: "good" },
      { name: "bad", data: text, ...entry },
    ]);

    test.concurrent("is found before anything is written", async () => {
      using dir = tempDir("zip-refused", {});
      const expected = { code, message: prefix + message };
      expect(await failure(new Bun.Archive(bytes).files())).toEqual(expected);
      expect(await failure(new Bun.Archive(bytes).extract(join(String(dir), "out")))).toEqual(expected);
      expect(readdirSync(String(dir))).toEqual([]);
    });

    test.concurrent("can be left out", async () => {
      using dir = tempDir("zip-refused", {});
      expect(await texts(new Bun.Archive(bytes), "good")).toEqual({ good: "good" });
      expect(await new Bun.Archive(bytes).extract(String(dir), { glob: ["!bad*", "!bad/**"] })).toBe(1);
      expect(readdirSync(String(dir))).toEqual(["good"]);
    });
  });

  const refusals = async (entries: Raw[], glob?: string) => {
    using dir = tempDir("zip-refused", {});
    const archive = new Bun.Archive(build(entries));
    const both = [
      await failure(archive.files(glob)),
      await failure(archive.extract(join(String(dir), "out"), { glob })),
    ];
    expect(readdirSync(String(dir))).toEqual([]);
    return both;
  };

  test.concurrent.each<[string, Raw]>([
    ['"a\\u0000" has a null byte in its name', { name: "a\0" }],
    ['"a\\u0000/" has a null byte in its name', { name: "a\0/" }],
    ['"a\\u0000/.." has a null byte in its name', { name: "a\0/.." }],
    ['"a\\u0000" has a null byte in its name', { name: "a\0", data: "b", mode: 0o120777 }],
    ['"é" has more than one name', { name: "e\0", flags: 0, extra: unicodePath("e\0", "é") }],
    ['"good/.." has ".." behind another part of its name', { name: "good/.." }],
    ['"a/../good" has ".." behind another part of its name', { name: "a/../good" }],
    ['"a\\\\..\\\\good/" has ".." behind another part of its name', { name: "a\\..\\good/" }],
    ['"éb" has more than one name', { name: "a/../b", flags: 0, extra: unicodePath("a/../b", "éb") }],
    ['"éb" has more than one name', { name: "a/b", flags: 0, extra: unicodePath("a/b", "éb") }],
    ['"ò＼../good" has ".." behind another part of its name', { name: Buffer.from("\x95\\../good", "latin1") }],
    ['"é/a/é" has more than one name', { name: "x/b/y", flags: 0, extra: unicodePath("x/b/y", "é/a/é") }],
    ['"good/" has contents, and does not name a file', { name: "good/", data: "x" }],
    ['"./good/." has contents, and does not name a file', { name: "./good/.", data: "x" }],
    ['"/" has contents, and does not name a file', { name: "/", data: "x" }],
    [
      '"é" has contents, and does not name a file',
      { name: "good/", data: "x", flags: 0, extra: unicodePath("good/", "é") },
    ],
    ['"." has more than one name', { name: "a", data: "x", flags: 0, extra: unicodePath("a", ".") }],
    ...["..", ".", "", ".\\", "\\"].map((name): [string, Raw] => [
      '"é" has more than one name',
      { name, data: "x", flags: 0, extra: unicodePath(name, "é") },
    ]),
    ['"" has more than one name', { name: "" }],
    ['"" has more than one name', { name: "", data: "x" }],
    [
      '"┴í" has more than one name',
      { name: Buffer.of(0xc1, 0xa1), flags: 0, extra: unicodePath(Buffer.of(0xc1, 0xa1), Buffer.of(0xc1, 0xa1)) },
    ],
    ['"b" has more than one name', { name: "a", flags: 0, extra: unicodePath("a", "b") }],
    ['"b" has more than one name', { name: "é", flags: 0, extra: unicodePath("é", "b") }],
    ['"b/" has more than one name', { name: "a", flags: 0, extra: unicodePath("a", "b/") }],
    ['"a/" has more than one name', { name: "a", flags: 0, extra: unicodePath("a", "a/") }],
    ['"é.js" has more than one name', { name: "e.md", flags: 0, extra: unicodePath("e.md", "é.js") }],
    ['"a/é" has more than one name', { name: "b/e", flags: 0, extra: unicodePath("b/e", "a/é") }],
    ['"a" has more than one name', { name: "a", flags: 0, extra: unicodePath("a", "b").fill(0, 4, 5) }],
    ['"a" has more than one name', { name: "a", flags: 0, extra: unicodePath("a", "b").fill(2, 4, 5) }],
    [
      '"é" has more than one name',
      { name: "a", flags: 0, extra: Buffer.concat([unicodePath("a", "é"), unicodePath("é", "b")]) },
    ],
  ])("entry %s, also with a glob for another one", async (message, entry) => {
    for (const glob of [undefined, "good"]) {
      expect(await refusals([{ name: "good" }, entry], glob)).toEqual(
        Array(2).fill({ code: invalid[0], message: `${invalid[1]}entry ${message}` }),
      );
    }
  });

  test.concurrent.each([
    [".", "_"],
    ["..", "__"],
    ["a/.", "a/_"],
  ])("entry %p is not left out by a glob for %p", async (name, glob) => {
    const entries = [{ name: "good" }, { name, data: "x" }];
    const message = `${invalid[1]}entry "${name}" has contents, and does not name a file`;
    for (const it of [glob, "**"]) {
      expect(await refusals(entries, it)).toEqual(Array(2).fill({ code: invalid[0], message }));
    }
    expect(await texts(new Bun.Archive(build(entries)), "good")).toEqual({ good: "" });
  });

  test.concurrent.each<[string, Raw, Raw]>([
    ["ö", { name: "ö" }, { name: "ö", flags: 0, local: { name: "é" } }],
    [
      "./?",
      { name: "é", local: { name: "%", flags: 0, extra: unicodePath("%", "é") } },
      { name: "./?", flags: 0, local: { extra: unicodePath("./?", "./é") } },
    ],
    ["a/", { name: "a/" }, { name: "a", data: "hi", size: 0, crc32: 0 }],
    ["a?", { name: "a?" }, { name: "a?", flags: 0, local: { extra: unicodePath("a?", "aé") } }],
    ["./a", { name: "a" }, { name: "./a" }],
    ["a", { name: "../a" }, { name: "a" }],
    ["a\\\\b", { name: "a/b", data: "x" }, { name: "a\\b", data: "x" }],
    ["é", { name: "b", flags: 0, extra: unicodePath("b", "é") }, { name: "é" }],
    ["é", { name: "a" }, { name: "a", flags: 0, extra: unicodePath("a", "é") }],
    ["./é", { name: "./a", flags: 0, extra: unicodePath("./a", "./é") }, { name: "a" }],
    ["é/", { name: "a" }, { name: "a", flags: 0, extra: unicodePath("a", "é/") }],
    ["a/", { name: "a/" }, { name: "a", data: "x" }],
    ["a/", { name: "a/" }, { name: "a", data: text, method: 8, size: 0 }],
    ["a/", { name: "a/" }, { name: "a", data: "hi", method: 8, size: 0 }],
    ["a/", { name: "a/" }, { name: "a", data: "hi", method: 8, size: 0, crc32: 0 }],
    ["a/", { name: "a/" }, { name: "a", local: { name: "z" } }],
    ["a/", { name: "a/" }, { name: "a", flags: 0x41 }],
    ["a", { name: "a", data: "x" }, { name: "a", mode: 0o040755 }],
    ["├⌐", { name: "é" }, { name: "├⌐", local: { name: "é", flags: 0 } }],
    [
      "∩",
      { name: "я" },
      { name: "∩", extra: unicodePath(Buffer.of(0xef), "я"), local: { name: Buffer.of(0xef), flags: 0 } },
    ],
    ["∩", { name: "я" }, { name: Buffer.of(0xef), flags: 0, local: { extra: unicodePath(Buffer.of(0xef), "я") } }],
    ["a/", { name: "a", data: "x", mode: 0o120777 }, { name: "a/" }],
    ["é", { name: "é" }, { name: Buffer.of(0x82), flags: 0 }],
    ["d/ò＼a", { name: "d/ò/a" }, { name: Buffer.from("642f955c61", "hex"), flags: 0 }],
    ["a", { name: "a" }, { name: "a", data: "x", mode: 0o120777 }],
    ["a", { name: "a", data: "x", mode: 0o120777 }, { name: "a" }],
    ["./a", { name: "a", data: "x", mode: 0o120777 }, { name: "./a", data: "x", mode: 0o120777 }],
  ])("entry %s has the path of another one (%#)", async (name, first, second) => {
    const entries = [first, { name: "good" }, first, second];
    expect(await refusals(entries)).toEqual(
      Array(2).fill({
        code: invalid[0],
        message: `${invalid[1]}entry "${name}" has the path of an entry with another name or type`,
      }),
    );
    expect(await texts(new Bun.Archive(build(entries)), "good")).toEqual({ good: "" });
  });

  test.each<[string, Partial<Raw>]>([
    ["failed CRC-32 verification", { crc32: 1 }],
    ["failed CRC-32 verification", { crc32: 1, method: 8 }],
    ["failed CRC-32 verification", { crc32: 1, method: 93 }],
    ["inflates beyond its declared size of 1999 bytes", { size: 1999, method: 8 }],
    ["decompresses beyond its declared size of 1999 bytes", { size: 1999, method: 93 }],
    ["failed to decompress: unexpected end of file", { method: 8, compressed: deflated.subarray(0, -3) }],
    ["failed to decompress: unexpected end of file", { method: 9, compressed: deflated.subarray(0, 5) }],
    [
      "failed to decompress: unexpected end of file",
      { method: 93, compressed: zstdCompressSync(text).subarray(0, -3) },
    ],
    [
      "has data behind the end of its compressed stream",
      { method: 8, compressed: Buffer.concat([deflated, Buffer.alloc(30)]) },
    ],
    ["failed to inflate: invalid block type", { method: 8, compressed: Buffer.of(7) }],
  ])("%s", async (message, entry) => {
    using dir = tempDir("zip-corrupt", { bad: "as it was" });
    const archive = new Bun.Archive(build([{ name: "bad", data: text, ...entry }]));
    const expected = { code: corrupt[0], message: `${corrupt[1]}entry "bad" ${message}` };
    expect(await failure(archive.files())).toEqual(expected);
    expect(await failure(archive.extract(String(dir)))).toEqual(expected);
    expect(readFileSync(join(String(dir), "bad"), "utf8")).toBe("as it was");
  });

  test("has no name to be extracted to", async () => {
    using dir = tempDir("zip-nameless", {});
    const archive = new Bun.Archive(build([{ name: "", data: "from standard input" }, { name: "a" }]));
    expect(await texts(archive)).toEqual({ "": "from standard input", a: "" });
    expect(await failure(archive.extract(String(dir)))).toEqual({
      code: invalid[0],
      message: `${invalid[1]}entry "" has contents, and does not name a file`,
    });
    expect(await archive.extract(String(dir), { glob: "?*" })).toBe(1);
    expect(await new Bun.Archive(build([{ name: "" }])).extract(String(dir))).toBe(0);
  });

  test("shorter than it says", async () => {
    using dir = tempDir("zip-corrupt", {});
    const archive = new Bun.Archive(build([{ name: "bad", data: text, method: 8, size: 2001 }]));
    expect(await failure(archive.files())).toEqual({
      code: corrupt[0],
      message: `${corrupt[1]}entry "bad" produced 2000 bytes, expected 2001`,
    });
    expect(await failure(archive.extract(String(dir)))).toEqual({
      code: corrupt[0],
      message: `${corrupt[1]}entry "bad" is truncated: got 2000 of 2001 bytes`,
    });
  });

  test("is removed if it had been begun", async () => {
    using dir = tempDir("zip-corrupt", {});
    const archive = new Bun.Archive(build([{ name: "bad", data: counting(MiB + 1), crc32: 1 }]));
    expect(await failure(archive.extract(String(dir)))).toMatchObject({ code: corrupt[0] });
    expect(readdirSync(String(dir))).toEqual([]);
  });

  test("is the first of them every time, and all in front of it are there", async () => {
    const entries = Array.from({ length: 100 }, (_, i): Raw => ({ name: `f${i}`, data: text }));
    entries.push({ name: "begun first", data: counting(MiB) });
    for (const entry of entries.slice(70)) entry.crc32 = 1;
    const archive = new Bun.Archive(build(entries));
    using dir = tempDir("zip-first", {});
    for (let i = 0; i < 3; i++) {
      const expected = { code: corrupt[0], message: `${corrupt[1]}entry "f70" failed CRC-32 verification` };
      expect(await failure(archive.files())).toEqual(expected);
      expect(await failure(archive.extract(join(String(dir), `${i}`)))).toEqual(expected);
      expect(readdirSync(join(String(dir), `${i}`))).toHaveLength(70);
    }
  });

  test("has its name escaped in the message", async () => {
    const archive = new Bun.Archive(build([{ name: 'a"\x1b[31m\n', flags: 0x820 }]));
    expect(await failure(archive.files())).toEqual({
      code: unsupported[0],
      message: `${unsupported[1]}entry "a\\"\\u001B[31m\\n" is patch data`,
    });
  });
});

describe.concurrent("an archive that cannot be read", () => {
  const two = (second: Partial<Raw>) =>
    build([
      { name: "a", data: text },
      { name: "b", data: text, ...second },
    ]);
  const withEnd = (change: (end: Buffer) => void) => {
    const bytes = two({});
    change(bytes.subarray(-22));
    return bytes;
  };
  test.each([
    ['entry "a" overlaps the next entry or the central directory (possible zip bomb)', two({ offset: 0 })],
    ['entry "a" overlaps the next entry or the central directory (possible zip bomb)', two({ offset: 100 })],
    ['entry "b" overlaps the next entry or the central directory (possible zip bomb)', two({ compressedSize: 2002 })],
    ['entry "b" data is out of bounds', two({ compressedSize: 1e6 })],
    ['entry "b" data is out of bounds', two({ offset: 1e6 })],
    [
      '64-bit field exceeds the safe integer range for entry "b"',
      two({ size: 0xffffffff, extra: field(1, u64(2 ** 53)) }),
    ],
    ["central directory record count is inconsistent with its size", withEnd(end => end.writeUInt32LE(0x10001, 8))],
    ["central directory does not fit inside the archive", withEnd(end => end.writeUInt32LE(1e6, 16))],
    ["ambiguous end of central directory records", build([{ name: "a" }], build([]))],
    ["ambiguous end of central directory records", Buffer.concat([two({}), archiveAt(two({}).length)])],
    [
      'entry "a" overlaps the next entry or the central directory (possible zip bomb)',
      relisted(two({}), it => [it, it.subarray(0, 47).with(38, 1) as Buffer], { count: 1 }),
    ],
    ["central directory header is out of bounds", relisted(two({}), it => [it, u32(0x05054b50), u16(1)])],
    [
      "central directory record count is inconsistent with its size",
      relisted(two({}), it => [it], { length: 46, count: 1 }),
    ],
  ])("%s", async (message, bytes) => {
    using dir = tempDir("zip-invalid", { "in.zip": bytes });
    const expected = { code: "ERR_ZIP_INVALID_ARCHIVE", message: `invalid ZIP archive: ${message}` };
    for (const data of [bytes, Bun.file(join(String(dir), "in.zip"))]) {
      expect(await failure(new Bun.Archive(data).files())).toEqual(expected);
      expect(await failure(new Bun.Archive(data).extract(join(String(dir), "out"), { glob: "none" }))).toEqual(
        expected,
      );
    }
    expect(readdirSync(String(dir))).toEqual(["in.zip"]);
  });

  test("on several disks", async () => {
    expect(await failure(new Bun.Archive(withEnd(end => end.writeUInt32LE(0x10001, 4))).files())).toEqual({
      code: "ERR_ZIP_UNSUPPORTED_FEATURE",
      message: "unsupported ZIP feature: multi-disk archives are not supported",
    });
  });

  test("cut off anywhere", async () => {
    const bytes = build([{ name: "a", data: text, method: 8 }, { name: "dir/" }], "comment");
    const codes = await Promise.all(
      Array.from(bytes, (_, length) => failure(new Bun.Archive(bytes.subarray(0, length), zip).files())),
    );
    expect(new Set(codes.map(it => "code" in it && it.code))).toEqual(new Set(["ERR_ZIP_INVALID_ARCHIVE"]));
  });

  test("with any one byte changed, unless that makes no difference to the contents", async () => {
    const bytes = build([
      { name: "a", data: text, method: 8 },
      { name: "b", data: "stored" },
    ]);
    const results = await Promise.all(
      Array.from(bytes, (byte, at) =>
        texts(new Bun.Archive(bytes.with(at, byte ^ 0x41), zip)).catch(error => error.code),
      ),
    );
    const read = results.filter(it => typeof it !== "string");
    expect(new Set(read.flatMap(Object.entries).map(String))).toEqual(new Set([`a,${text}`, "b,stored"]));
    expect(results.filter(it => typeof it === "string" && !it.startsWith("ERR_ZIP_"))).toEqual([]);
    expect(read.length).toBeWithin(20, results.length / 2);
  });

  test("that announces more than 64 MiB and than 1032 times its size", async () => {
    const announcing = (...sizes: number[]) =>
      new Bun.Archive(build(sizes.map((size, i) => ({ name: `f${i}`, method: 93, data: "x", size }))));
    const limit = 64 * MiB;
    using dir = tempDir("zip-limit", {});
    const expected = {
      code: "ERR_ZIP_ARCHIVE_TOO_LARGE",
      message: `ZIP archive structure exceeds the allowed size: the entries add up to more than ${limit} bytes, the most that is read from an archive of this size`,
    };
    expect(await failure(announcing(limit, 1).files())).toEqual(expected);
    expect(await failure(announcing(limit + 1).extract(String(dir)))).toEqual(expected);
    expect(await failure(announcing(limit - 1, 1).files())).toMatchObject({ code: "ERR_ZIP_ENTRY_CORRUPT" });
    expect(await texts(announcing(limit, 1), "f1")).toEqual({ f1: "x" });

    const inFolders = (size: number) =>
      new Bun.Archive(build([{ name: "a/b/f", method: 93, data: "x", size }, { name: "c/" }]));
    expect(await failure(inFolders(limit - 3 * 4096 + 1).extract(String(dir)))).toEqual(expected);
    expect(await failure(inFolders(limit - 3 * 4096).extract(String(dir)))).toMatchObject({
      code: "ERR_ZIP_ENTRY_CORRUPT",
    });

    const padded = (size: number) => {
      const entries = [
        { name: "pad", data: Buffer.alloc(100_000) },
        { name: "f", method: 93, data: "x", size },
      ];
      return build(entries);
    };
    const most = padded(0).length * 1032;
    expect(await failure(new Bun.Archive(padded(most)).files("f"))).toMatchObject({ code: "ERR_ZIP_ENTRY_CORRUPT" });
    expect(await failure(new Bun.Archive(padded(most + 1)).files("f"))).toMatchObject({ code: expected.code });
  });
});

describe.concurrent.each([
  ["zip", undefined],
  ["zip", "**"],
  ["tar", undefined],
  ["tar", "**"],
])("extracting a %s archive with the glob %p", (format, all) => {
  const isZip = format === "zip";
  const pack = isZip ? build : buildTar;
  const extract = (entries: Raw[], to: unknown, glob: string | string[] | undefined = all) =>
    new Bun.Archive(pack(entries)).extract(String(to), { glob });
  const extracted = async (entries: Raw[], before: Record<string, string> = {}, glob?: string | string[]) => {
    using dir = tempDir("zip-extract", { out: before });
    const out = join(String(dir), "out");
    const count = await extract(entries, out, glob);
    expect(readdirSync(String(dir))).toEqual(["out"]);
    const describe = (path: string) => {
      const stat = lstatSync(path);
      return stat.isSymbolicLink() ? `-> ${readlinkSync(path)}` : stat.isFile() ? readFileSync(path, "utf8") : "/";
    };
    return { count, ...Object.fromEntries(listing(out).map(name => [name, describe(join(out, name))])) };
  };
  const link = (name: string, data: string): Raw => ({ name, data, mode: 0o120777 });

  test("every name stays inside", async () => {
    const names = ["../up", "./../../up2", "..\\up3", "a\\b", "./c", "d//e", "f/./g"];
    expect(await extracted([...names.map(name => ({ name, data: "x" })), { name: ".." }, { name: "." }])).toEqual({
      count: 7,
      up: "x",
      up2: "x",
      up3: "x",
      a: "/",
      "a/b": "x",
      c: "x",
      d: "/",
      "d/e": "x",
      f: "/",
      "f/g": "x",
    });
    const drive = isWindows ? "C_" : "C:";
    expect(await extracted(["/abs", "\\\\host\\share", "C:/file", "../C:/also"].map(name => ({ name })))).toEqual({
      count: 4,
      abs: "",
      host: "/",
      "host/share": "",
      [drive]: "/",
      [`${drive}/file`]: "",
      [`${drive}/also`]: "",
    });
  });

  test.if(isZip)("what counts as a directory", async () => {
    expect(
      await extracted([
        { name: "slash/" },
        { name: "slash-deflated/", method: 8 },
        { name: "backslash\\" },
        { name: "unix", mode: 0o040755 },
        { name: "dos", host: 0, mode: 0x10 },
        { name: "unix-deflated", mode: 0o040755, method: 8 },
        { name: "pipe", mode: 0o010644, data: "x" },
        { name: Buffer.from("8f5c", "hex"), flags: 0, data: "x" },
        { name: Buffer.from("955c", "hex"), flags: 0 },
        { name: "go\\", mode: 0o040755, method: 8, compressed: Buffer.of(1, 0, 0, 255, 255) },
        { name: "sized/", mode: 0o040755, size: 4096 },
        { name: "unshifted", attributes: 0o775, data: "x" },
        { name: "unshifted-empty", host: 0, mode: 0o666 },
        { name: "in-both-halves", attributes: (0o040755 << 16) | 0o755 },
        { name: "unshifted-directory", attributes: 0o040755 },
        { name: "temporary", host: 0, mode: 0x110 },
        { name: "both" },
        { name: "both/" },
        { name: "both" },
      ]),
    ).toEqual({
      count: 17,
      "in-both-halves": "/",
      "unshifted-directory": "/",
      "temporary": "/",
      "ò": "/",
      "go": "/",
      "sized": "/",
      "unshifted": "x",
      "unshifted-empty": "",
      "both": "/",
      "slash": "/",
      "slash-deflated": "/",
      "backslash": "/",
      "unix": "/",
      "dos": "/",
      "unix-deflated": "/",
      "pipe": "x",
      ["Å".normalize()]: "x",
    });
  });

  test("the last of the entries with the same name wins", async () => {
    const fill = Array.from({ length: 30 }, (_, i) => ({ name: `fill/${i}`, data: text }));
    const entries = [
      { name: "same", data: counting(MiB) },
      ...fill,
      { name: "same", data: "second" },
      ...fill,
      { name: "same", data: "last" },
    ];
    for (let i = 0; i < 3; i++) expect(await extracted(entries)).toMatchObject({ count: 63, same: "last" });
    const repeated = pack([{ name: "same", data: "first" }, { name: "other" }, { name: "same", data: "last" }]);
    expect(await texts(new Bun.Archive(repeated))).toEqual({ same: "last", other: "" });
  });

  test.each([
    ["a", "A"],
    ["dir/a", "DIR/a"],
    ["\u00e9", "e\u0301"],
    ["\u00e9", "\u00c9"],
  ])("%p and %p, also if the file system takes one for the other", async (first, last) => {
    using dir = tempDir("zip-alias", { [`probe/${first}`]: "" });
    // On Windows, the names in a tarball are composed.
    const isSame = existsSync(join(String(dir), "probe", isWindows && !isZip ? last.normalize() : last));
    const fill = Array.from({ length: 30 }, (_, i) => ({ name: `fill/${i}`, data: text }));
    const entries = [{ name: first, data: counting(MiB) }, ...fill, { name: last, data: "2" }];
    const out = join(String(dir), "out");
    for (const before of [false, true]) {
      if (before) writeFileSync(join(out, first), "old");
      expect(await extract(entries, out)).toBe(32);
      expect(lstatSync(join(out, first)).size).toBe(isSame ? 1 : MiB);
    }
  });

  test("a name that macOS has for a part of a file", async () => {
    const entries = [{ name: "a/..namedfork/rsrc", data: "x" }];
    const fork = isMacOS ? "a/_.namedfork" : "a/..namedfork";
    expect(await extracted(entries)).toEqual({ count: 1, a: "/", [fork]: "/", [`${fork}/rsrc`]: "x" });
    expect(await failure(extracted(entries, { a: "old" }))).toMatchObject({ code: expect.any(String) });
    const top = fork.slice(2);
    const names = ["/", "/rsrc/", "/rsrc/sub/", "/rsrc/x", "/other", "/..namedfork", ".not", "s/rsrc"];
    expect(await extracted(names.map(rest => ({ name: `..namedfork${rest}` })))).toEqual({
      "count": 8,
      [top]: "/",
      [`${top}/rsrc`]: "/",
      [`${top}/rsrc/sub`]: "/",
      [`${top}/rsrc/x`]: "",
      [`${top}/other`]: "",
      [`${top}/${top}`]: "",
      "..namedfork.not": "",
      "..namedforks": "/",
      "..namedforks/rsrc": "",
    });
    if (isWindows) return;
    const upper = top.toUpperCase();
    expect(await extracted([{ name: "..NAMEDFORK/x" }, link("l", ".//..namedfork/x")])).toEqual({
      count: 2,
      [upper]: "/",
      [`${upper}/x`]: "",
      l: `-> .//${top}/x`,
    });
  });

  test("a path has up to 256 names", async () => {
    using dir = tempDir("zip-deep", {});
    const deep = (names: number) => Buffer.alloc(2 * names - 1, "a/").toString();
    expect(await extract([{ name: deep(256), data: "x" }], join(String(dir), "1"))).toBe(1);
    for (const name of [deep(257), deep(257) + "/"]) {
      expect(await failure(extract([{ name }], join(String(dir), "2")))).toMatchObject({ code: "ENAMETOOLONG" });
    }
    expect(readdirSync(String(dir)).sort()).toEqual(isZip ? ["1"] : ["1", "2"]);
  });

  test("a name that Windows may have given to something else", async () => {
    const names = ["LONGDI~1/a", "b~12.txt", "1234567~1", "c~", "d~1e", "f.g~1"];
    const expected = isWindows ? ["LONGDI_1/a", "b_12.txt", ...names.slice(2)] : names;
    const entries = names.map(name => ({ name }));
    expect([...(await new Bun.Archive(pack(entries)).files(all)).keys()]).toEqual(isZip ? expected : names);
    const disk = await extracted(entries, { "longdirectory/kept": "" });
    expect(Object.keys(disk).sort()).toEqual(
      ["count", "longdirectory", "longdirectory/kept", expected[0].slice(0, 8), ...expected].sort(),
    );
  });

  test("with a glob", async () => {
    const entries = [{ name: "src/" }, { name: "src/a.ts" }, { name: "src\\b.test.ts" }, { name: "./lib/c.ts" }];
    expect(await extracted(entries, {}, ["**/*.ts", "!**/*.test.ts"])).toEqual({
      count: 2,
      "lib": "/",
      "lib/c.ts": "",
      "src": "/",
      "src/a.ts": "",
    });
    expect(await extracted(entries, {}, "nothing")).toEqual({ count: 0 });
    const directories = [
      { name: "a/" },
      { name: "b\\", mode: 0o040755 },
      { name: "c", mode: 0o040755 },
      { name: "d", data: "d" },
    ];
    expect(await extracted(directories, {}, ["a/", "b/", "c/", "d"])).toEqual({
      count: 4,
      a: "/",
      b: "/",
      c: "/",
      d: "d",
    });
    for (const glob of ["*", "**/*", ["a", "b", "c", "d"]]) {
      expect(await extracted(directories, {}, glob)).toMatchObject({ count: 4 });
    }
    for (const left of ["!a/**", "!a/", "!a"]) {
      expect(await extracted(directories, {}, ["**", left])).toEqual({ count: 3, b: "/", c: "/", d: "d" });
      expect(await extracted(directories, {}, left)).toEqual({ count: 3, b: "/", c: "/", d: "d" });
    }
    using dir = tempDir("zip-glob-new", {});
    expect(
      await new Bun.Archive({ "a/": "", "b/": "" }, { format } as typeof zip).extract(String(dir), { glob: "a" }),
    ).toBe(1);
  });

  test.skipIf(!isPosix)("a directory on the way to what is selected gets its permissions", async () => {
    const entries = [
      { name: "a/b/c/file" },
      link("d/link", "../a/b/c/file"),
      link("e/out", "../.."),
      ...["a/b/c/", "a/b/", "a/", "a/bc/", "a/b.c/", "d/", "e/"].map(name => ({ name, mode: 0o040700 })),
    ];
    for (const glob of [
      ["**/file", "**/link", "**/out"],
      ["**/file", "*/link", "a/b"],
      ["**", "!*", "!*/b?*", "!**/c"],
    ]) {
      using dir = tempDir("zip-on-the-way", {});
      expect(await extract(entries, dir, glob)).toBe(glob[0] === "**" || glob[2] === "a/b" ? 3 : 2);
      expect(listing(String(dir))).toEqual(["a", "a/b", "a/b/c", "a/b/c/file", "d", "d/link"]);
      expect(["a", "a/b", "a/b/c", "d"].map(it => permissions(join(String(dir), it)))).toEqual(Array(4).fill(0o700));
    }
  });

  test.skipIf(!isPosix)("so does one that a symlink leads to a path that is not selected", async () => {
    using dir = tempDir("zip-on-the-way", { dir: {} });
    symlinkSync("dir", join(String(dir), "to"));
    expect(await extract([{ name: "to/a/", mode: 0o040700 }, { name: "to/a/file" }], dir, ["**", "!dir/a"])).toBe(1);
    expect(permissions(join(String(dir), "dir/a"))).toBe(0o700);
  });

  test.skipIf(!isPosix).each([undefined, "**/file"])("the first of two directories counts, with %p", async glob => {
    using dir = tempDir("zip-on-the-way", {});
    const first = isZip ? { host: 0, mode: 0x10 } : { mode: 0o040777 };
    await extract([{ name: "a/", ...first }, { name: "a/", mode: 0o040700 }, { name: "a/file" }], dir, glob);
    expect(permissions(join(String(dir), "a"))).toBe(0o777 & ~umask);
  });

  const timed: Raw[] = [
    { name: "first/", mode: 0o040755, modified: 1e9 },
    { name: "first/file", data: "x", modified: 1e9 + 1 },
    { name: "first/empty", modified: 1e9 + 2 },
    { name: "first/large", data: counting(MiB + 1), modified: 1e9 + 3 },
    { name: "first/read-only", mode: 0o100400, modified: 1e9 + 4 },
    { name: "last/inner/file", modified: 1e9 + 5 },
    { name: "last/inner/", mode: 0o040500, modified: 1e9 + 6 },
    { name: "last/", mode: 0o040755, modified: 1e9 + 7 },
    { name: "twice", modified: 1e9 + 8 },
    { name: "twice", modified: 1e9 + 9 },
    { name: "1970", modified: 0 },
    { name: "1969", modified: -1e6 },
    ...(isPosix ? [{ ...link("first/link", "file"), modified: 1e9 + 10 }] : []),
  ];
  const timesIn = (dir: unknown) =>
    Object.fromEntries(listing(String(dir)).map(name => [name, lstatSync(join(String(dir), name)).mtimeMs / 1000]));

  test("keeps modification times", async () => {
    using dir = tempDir("zip-times", {});
    const before = Date.now() - 2000;
    // On Windows, node:fs has 32 bits for the seconds.
    const shown = (seconds: number) => (isWindows ? seconds >>> 0 : seconds);
    const expected = Object.fromEntries(timed.map(it => [String(it.name).replace(/\/$/, ""), shown(it.modified!)]));
    // The second time, everything is there.
    for (const mtime of [undefined, true]) {
      expect(await new Bun.Archive(pack(timed)).extract(String(dir), { glob: all, mtime })).toBe(timed.length);
      expect(lstatSync(join(String(dir), "first/file")).atimeMs).toBeGreaterThan(before);
      expect(timesIn(dir)).toEqual(expected);
    }
    expect(lstatSync(String(dir)).mtimeMs).toBeGreaterThan(before);
  });

  test("leaves them out with mtime: false", async () => {
    using dir = tempDir("zip-times", {});
    const before = Date.now() / 1000 - 2;
    expect(await new Bun.Archive(pack(timed)).extract(String(dir), { glob: all, mtime: false })).toBe(timed.length);
    expect(Object.entries(timesIn(dir)).filter(([, time]) => time < before)).toEqual([]);
  });

  test("and those of the directories that are not selected", async () => {
    using dir = tempDir("zip-times", {});
    const before = Date.now() / 1000 - 2;
    expect(await extract(timed, dir, "**/file")).toBe(2);
    expect(Object.entries(timesIn(dir)).filter(([, time]) => time < before)).toEqual([
      ["first/file", 1e9 + 1],
      ["last/inner/file", 1e9 + 5],
    ]);
  });

  test.skipIf(!isPosix)("a symlink that is not made changes no time", async () => {
    using dir = tempDir("zip-times", { "out/dir/x": "", "outside": "" });
    const out = join(String(dir), "out");
    symlinkSync("..", join(out, "away"));
    const before = ["out/dir", "outside"].map(it => lstatSync(join(String(dir), it)).mtimeMs);
    const entries = [link("dir", "a"), link("away/outside", "a")].map(it => ({ ...it, modified: 1e9 }));
    expect(await extract(entries, out)).toBe(0);
    expect(["out/dir", "outside"].map(it => lstatSync(join(String(dir), it)).mtimeMs)).toEqual(before);
  });

  test("replaces a longer file", async () => {
    expect(await extracted([{ name: "a", data: "new" }], { a: "much longer", b: "stays" })).toEqual({
      count: 1,
      a: "new",
      b: "stays",
    });
  });

  test("leaves the other names of a file that it replaces alone", async () => {
    using dir = tempDir("zip-replace", { "kept": "kept", "out/inside": "inside" });
    const out = join(String(dir), "out");
    linkSync(join(String(dir), "kept"), join(out, "hard"));
    if (isPosix) {
      symlinkSync("../kept", join(out, "away"));
      symlinkSync("inside", join(out, "near"));
      symlinkSync("nowhere", join(out, "dangling"));
      mkfifo(join(out, "fifo"));
    }
    const names = ["away", "dangling", "fifo", "hard", "near"];
    expect(
      await extract(
        names.map(name => ({ name, data: name })),
        out,
      ),
    ).toBe(5);
    expect(names.map(name => readFileSync(join(out, name), "utf8"))).toEqual(names);
    expect(listing(out)).toEqual([...names, "inside"].sort());
    expect([readFileSync(join(String(dir), "kept"), "utf8"), readFileSync(join(out, "inside"), "utf8")]).toEqual([
      "kept",
      "inside",
    ]);
  });

  test("replaces the archive itself", async () => {
    const entries = [{ name: "in.zip", data: "new" }, { name: "large", data: counting(MiB + 1) }, { name: "last" }];
    using dir = tempDir("zip-itself", { "in.zip": pack(entries) });
    const path = join(String(dir), "in.zip");
    expect(await new Bun.Archive(Bun.file(path)).extract(String(dir), { glob: all })).toBe(3);
    expect(readFileSync(path, "utf8")).toBe("new");
    expect(readFileSync(join(String(dir), "large")).equals(counting(MiB + 1))).toBe(true);
  });

  test("a file where a directory is, and the other way round", async () => {
    using dir = tempDir("zip-conflict", { "dir/x": "", "file": "" });
    const refusal = (name: string) => extract([{ name }], dir).catch(error => error);
    if (isPosix) expect(await extract([], join(String(dir), "file/out")).catch(it => it.code)).toBe("ENOTDIR");
    expect(await refusal("dir")).toMatchObject({ code: isWindows ? expect.any(String) : "EISDIR", path: "dir" });
    expect(await refusal("file/x")).toMatchObject({
      code: isWindows ? expect.any(String) : "ENOTDIR",
      path: join("file", "x"),
    });
    expect(await refusal("file/")).toMatchObject({ code: isWindows ? expect.any(String) : "EEXIST" });
    if (isWindows) return;
    symlinkSync("nowhere", join(String(dir), "dangling"));
    symlinkSync("dir", join(String(dir), "via"));
    expect(await refusal("dangling/")).toMatchObject({ code: "EEXIST", path: "dangling" });
    expect(await refusal("via/")).toBe(1);
    expect(await refusal("via")).toMatchObject({ code: "EISDIR", path: "via" });
  });

  test("a path that is too long", async () => {
    const path = Buffer.alloc(40_000, "a/").toString() + "a";
    using dir = tempDir("zip-long", {});
    const entries = [{ name: "b" }, { name: path }];
    expect(await extract(entries, dir).catch(error => error)).toMatchObject({ code: "ENAMETOOLONG", path });
    expect(listing(String(dir))).toEqual(isZip ? [] : ["b"]);
    expect(await extract(entries, dir, "!a/**")).toBe(1);
  });

  test("what Windows does not take in a name becomes an underscore there", async () => {
    const names = {
      'ab:c*d?e"f<g>h|i\tj': "ab_c_d_e_f_g_h_i_j",
      "end. .": "end___",
      "nul": "_nul",
      "Aux.c": "_Aux.c",
      "con .tar.gz": "_con .tar.gz",
      "COM1": "_COM1",
      "lpt9.txt": "_lpt9.txt",
      "com0": "_com0",
      "com\u00b9": "_com\u00b9",
      "conout$": "_conout$",
      "com10": "com10",
      "null": "null",
      "a.con": "a.con",
    };
    const entries = Object.keys(names).map(name => ({ name: `prn./${name}` }));
    const there = isWindows ? Object.values(names).map(name => `prn_/${name}`) : entries.map(it => it.name);
    const folder = isWindows ? "prn_" : "prn.";
    expect(await extracted(entries, {}, `${folder}/*`)).toEqual({
      count: entries.length,
      [folder]: "/",
      ...Object.fromEntries(there.map(name => [name, ""])),
    });
    const keys = isZip ? there : entries.map(it => it.name);
    expect([...(await new Bun.Archive(pack(entries)).files()).keys()]).toEqual(keys);
    const made = new Bun.Archive(Object.fromEntries(entries.map(it => [it.name, ""])), { format } as typeof zip);
    expect([...(await made.files(`${folder}/*`)).keys()]).toEqual(keys);
  });

  test.skipIf(!isPosix)("keeps permissions", async () => {
    using dir = tempDir("zip-modes", {});
    const modes = {
      "no-mode": [0, isZip ? 0o666 : 0o600],
      "no-mode-dir/": [0, isZip ? 0o777 : 0o700],
      "private": [0o100600, 0o600],
      "locked": [0o100000, isZip ? 0 : 0o600],
      "locked-dir/": [0o040000, 0o700],
      "tool": [0o100751, 0o751],
      "setuid": [0o104755, 0o755],
      "dir/": [0o040710, 0o710],
      "sticky/": [0o041755, 0o755],
      "listed/": [0o040644, 0o755],
      "read-only/": [0o040500, 0o700],
      "read-only/file": [0o100400, 0o400],
    };
    const entries = Object.entries(modes).map(([name, [mode]]) => ({ name, mode }));
    // The second time, there is a read-only file to replace.
    for (let i = 0; i < 2; i++) {
      expect(await extract(entries, dir)).toBe(12);
      for (const name in modes) {
        expect([name, permissions(join(String(dir), name))]).toEqual([name, modes[name][1] & ~umask]);
      }
    }
  });

  test.if(isPosix && isZip)("keeps the read-only attribute of a file from Windows", async () => {
    using dir = tempDir("zip-modes", {});
    const attributes = { "read-only": 0x21, "writable": 0x20, "folder/": 0x11, "misplaced": 0o645 };
    await extract(
      Object.entries(attributes).map(([name, mode]) => ({ name, mode, host: 0 })),
      dir,
    );
    expect(Object.keys(attributes).map(name => permissions(join(String(dir), name)))).toEqual(
      [0o444, 0o666, 0o777, 0o666].map(mode => mode & ~umask),
    );
  });

  test.skipIf(!isPosix)("a directory that is listed behind its contents gets its permissions", async () => {
    using dir = tempDir("zip-order", {});
    const entries = [{ name: "a/b/c" }, { name: "a/b/", mode: 0o040710 }, { name: "a/", mode: 0o040750 }];
    await extract(entries, dir);
    expect([permissions(join(String(dir), "a")), permissions(join(String(dir), "a/b"))]).toEqual([
      0o750 & ~umask,
      0o710 & ~umask,
    ]);
  });

  test.skipIf(!isPosix || isRoot)("into a directory that is not writable", async () => {
    using dir = tempDir("zip-denied", { "locked/x": "" });
    chmodSync(join(String(dir), "locked"), 0o500);
    try {
      const error = await extract([{ name: "locked/y" }], dir).catch(error => error);
      expect(error).toMatchObject({ code: "EACCES", path: "locked/y" });
      for (const name of ["locked/x", "locked/y", "locked/y/z"]) {
        expect(await extract([link(name, "a")], dir).catch(it => it)).toMatchObject({ code: "EACCES", path: name });
      }
      expect(await failure(extract([], join(String(dir), "locked/out")))).toMatchObject({ code: "EACCES" });
      expect(listing(String(dir))).toEqual(["locked", "locked/x"]);
    } finally {
      chmodSync(join(String(dir), "locked"), 0o700);
    }
  });

  test("symlinks are made if they lead to something inside", async () => {
    const entries = [
      link("ok", "file"),
      link("sub/up", "../file"),
      { ...link("deflated", "file"), method: 8 },
      link("absolute", "/etc"),
      link("out", ".."),
      link("sub/out", "../.."),
      link("around", "sub/../.."),
      link("empty", ""),
      ...(isZip ? [link("nul", "a\0b")] : []),
      link("long", Buffer.alloc(100_000, "a").toString()),
      link("winding", Buffer.alloc(2 * 256, "./").toString() + "file"),
      { name: "file", data: "x" },
    ];
    expect(await extracted(entries)).toEqual(
      isWindows
        ? { count: 1, file: "x" }
        : { count: 4, file: "x", ok: "-> file", deflated: "-> file", sub: "/", "sub/up": "-> ../file" },
    );
    expect(await texts(new Bun.Archive(pack(entries)))).toEqual({ file: "x" });
    const most = Buffer.alloc(2 * 255, "./").toString() + "file";
    expect(await extracted([link("a", most)])).toEqual(isWindows ? { count: 0 } : { count: 1, a: `-> ${most}` });
  });

  test.if(isZip)("a symlink can have its target in an extra field", async () => {
    const to = (target: string) => field(0x000d, Buffer.alloc(12), Buffer.from(target));
    const entries = [
      { ...link("minizip", ""), method: 8, extra: to("file") },
      { name: "pkzip", host: 0, mode: (0o120777 << 16) >>> 0, extra: to("file") },
      { ...link("both", "file"), extra: to("file") },
      { ...link("local", ""), local: { extra: to("./././././././././././././././././././file") } },
      { ...link("local+", "file"), local: { extra: to("file") } },
      { ...link("out", ""), extra: to("..") },
      { ...link("long", ""), extra: to(Buffer.alloc(60_000, "a").toString()) },
      { name: "file", data: "x" },
    ];
    expect(await extracted(entries)).toEqual(
      isWindows
        ? { count: 1, file: "x" }
        : {
            count: 6,
            file: "x",
            minizip: "-> file",
            pkzip: "-> file",
            both: "-> file",
            local: "-> ./././././././././././././././././././file",
            "local+": "-> file",
          },
    );
    if (isWindows) return;
    for (const extras of [
      { extra: to("a"), local: { extra: to("b") } },
      { extra: Buffer.concat([to("a"), to("b")]) },
      { data: "a", extra: to("b") },
      { data: "a", local: { extra: to("b") } },
      { data: "a", local: { extra: Buffer.concat([...Array(6).fill(field(0x5455, Buffer.of(0))), to("b")]) } },
      { extra: to("a"), host: 0, attributes: ((0o120777 << 16) | 0x10) >>> 0 },
      { extra: to("a"), name: "link/" },
      { extra: to("a"), name: "link/." },
      { local: { extra: to("a") }, name: "link/" },
    ]) {
      expect(await failure(extracted([{ ...link("link", ""), ...extras }]))).toEqual({
        code: "ERR_ZIP_INVALID_ARCHIVE",
        message: `invalid ZIP archive: entry "${extras.name ?? "link"}" has more than one type`,
      });
    }
  });

  test.skipIf(!isPosix)("a symlink replaces all but a directory", async () => {
    using dir = tempDir("zip-relink", { "file": "", "dir/x": "" });
    symlinkSync("dir", join(String(dir), "link"));
    expect(await extract([link("file", "a"), link("link", "b"), link("dir", "c")], dir)).toBe(2);
    expect(["file", "link"].map(name => readlinkSync(join(String(dir), name)))).toEqual(["a", "b"]);
    expect(listing(String(dir))).toEqual(["dir", "dir/x", "file", "link"]);
  });

  test.skipIf(!isPosix).each(["via/sub/", "via/file", "via/sub/file"])("nor one that %p goes through", async name => {
    using dir = tempDir("zip-relink", { "real/x": "" });
    symlinkSync("real", join(String(dir), "via"));
    expect(await extract([{ name: "via.txt" }, { name }, link("via", "other"), link("vi", "real")], dir)).toBe(3);
    expect(readlinkSync(join(String(dir), "via"))).toBe("real");
  });

  test.skipIf(!isPosix).each([
    ["k", "\u212a"],
    ["\u1ead", "\u00e2\u0323"],
    ["\u00df", "\u1e9e"],
    ["a", "a\u200c"],
  ])("nor a file if the file system takes it for %p", async (name, alias) => {
    using dir = tempDir("zip-alias", { [alias]: "old" });
    const isSame = existsSync(join(String(dir), name));
    expect(await extract([{ name: "other" }, { name, data: "x" }, link(alias, "other")], dir)).toBe(isSame ? 2 : 3);
    expect(readFileSync(join(String(dir), name), "utf8")).toBe("x");
  });

  test.skipIf(!isPosix).each([
    ["here", ".", "x", "here/x"],
    ["here", ".", "here/x", "x"],
    ["later", "dir", "later/x", "dir/x"],
  ])("nor a file that %p -> %p makes of %p and %p", async (from, to, name, alias) => {
    using dir = tempDir("zip-alias", {});
    symlinkSync(to, join(String(dir), from));
    expect(await extract([{ name: "dir/" }, { name, data: "x" }, link(alias, "other")], dir)).toBe(2);
    expect(readFileSync(join(String(dir), name), "utf8")).toBe("x");
  });

  test.skipIf(!isPosix)("nor one that an entry goes through by another name", async () => {
    using dir = tempDir("zip-relink", { real: {} });
    symlinkSync("real", join(String(dir), "via"));
    symlinkSync(".", join(String(dir), "here"));
    const entries = [{ name: "here/via/x", data: "x" }, { name: "other/x" }, link("via", "other")];
    expect(await extract(entries, dir)).toBe(2);
    expect(readFileSync(join(String(dir), "here/via/x"), "utf8")).toBe("x");
  });

  test.skipIf(!isLinux)("a symlink replaces one whose name is nearly that of a file", async () => {
    using dir = tempDir("zip-relink", {});
    symlinkSync("old", join(String(dir), "x"));
    expect(await extract([{ name: "X" }, link("x", "X")], dir)).toBe(2);
    expect(readlinkSync(join(String(dir), "x"))).toBe("X");
  });

  test("nothing is written through a symlink of the archive", async () => {
    expect(await extracted([{ name: "real/" }, link("via", "real"), { name: "via/file", data: "x" }])).toEqual({
      count: 2,
      "real": "/",
      "via": "/",
      "via/file": "x",
    });
  });

  test.skipIf(!isPosix).each([
    ["away/file", "away/file"],
    ["away/new/file", "away/new/file"],
    ["away/dir/", "away/dir"],
    ["away/", "away"],
    ["absolute/file", "absolute/file"],
  ])("%s is not written through a symlink that leads outside", async (name, path) => {
    using dir = tempDir("zip-symlink", { "outside/kept": "kept", "out/inside/x": "" });
    const out = join(String(dir), "out");
    symlinkSync("../outside", join(out, "away"));
    symlinkSync(join(out, "inside"), join(out, "absolute"));
    const error = await extract([{ name, data: name.endsWith("/") ? "" : "x" }], out).catch(error => error);
    expect(error).toMatchObject({ code: "EXDEV", path });
    expect(listing(join(String(dir), "outside"))).toEqual(["kept"]);
    expect(readFileSync(join(String(dir), "outside/kept"), "utf8")).toBe("kept");
    expect(readdirSync(join(out, "inside"))).toEqual(["x"]);
  });

  test.skipIf(!isPosix)("a symlink that stays inside is followed", async () => {
    using dir = tempDir("zip-symlink", {});
    mkdirSync(join(String(dir), "real"));
    symlinkSync("real", join(String(dir), "via"));
    expect(await extract([{ name: "via/file", data: "x" }], dir)).toBe(1);
    expect(existsSync(join(String(dir), "real/file"))).toBe(true);
  });

  test.skipIf(!isPosix)("entries that a symlink makes the same become one file", async () => {
    using dir = tempDir("zip-symlink", { real: {} });
    symlinkSync("real", join(String(dir), "via"));
    const entries = ["real/file", "via/file"].map(name => ({ name, data: name }));
    expect(await extract(entries, dir)).toBe(2);
    expect(readFileSync(join(String(dir), "real/file"), "utf8")).toBeOneOf(
      isZip ? ["real/file", "via/file"] : ["via/file"],
    );
  });

  test("hard links that it has not got to are left alone", async () => {
    using dir = tempDir("zip-linked", { a: "old", b: "old", dir: {} });
    linkSync(join(String(dir), "b"), join(String(dir), "c"));
    const entries = ["a", "dir", "b", "c"].map(name => ({ name, data: "new" }));
    expect(await failure(extract(entries, dir))).toMatchObject({ code: isWindows ? expect.any(String) : "EISDIR" });
    expect(["a", "b", "c"].map(name => readFileSync(join(String(dir), name), "utf8"))).toEqual(["new", "old", "old"]);
  });

  test("archives that have a name in common, at the same time", async () => {
    using dir = tempDir("zip-together", {});
    const entries = (i: number) => [{ name: "common", data: "x" }, { name: `own/${i}` }];
    await Promise.all([extract(entries(0), dir), extract([{ name: "own/1" }], dir)]);
    expect(await extract(entries(2), dir)).toBe(2);
    expect(listing(String(dir))).toEqual(["common", "own", "own/0", "own/1", "own/2"]);
  });

  // Windows does not create a file while the one before is still open.
  test.skipIf(isWindows)("the same archive several times at once", async () => {
    using dir = tempDir("zip-together", {});
    const entries = Array.from({ length: 200 }, (_, i) => ({ name: `f${i}`, data: "x" }));
    expect(await Promise.all(Array.from({ length: 8 }, () => extract(entries, dir)))).toEqual(Array(8).fill(200));
    expect(listing(String(dir))).toHaveLength(200);
  });
});

describe.skipIf(!isPosix).each([
  ["by default", {}],
  ["when the kernel is not asked", { BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH: "1" }],
])("a glob and symlinks, %s", (_, env) => {
  const link = (name: string, data: string): Raw => ({ name, data, mode: 0o120777 });
  // The glob, the symlinks that are there, the entries, and those that are extracted.
  const cases: [string[], Record<string, string>, Raw[], string[]][] = [
    [["**", "!**/a/**"], {}, [link("a", "b"), link("c/a", "b"), link("d", "b")], ["d"]],
    [["**", "!a"], {}, [link("b", "a"), link("c", "./a/"), link("d/e", "../a"), link("f", "g")], ["f"]],
    [["**", "!a/**"], {}, [link("b", "a"), link("c", "a/x"), link("d", "ab")], ["d"]],
    [
      ["a/**"],
      {},
      [link("a/up", ".."), link("a/b", "../b"), link("a/c", "."), link("a/d/e", "../f")],
      ["a/c", "a/d/e"],
    ],
    [["a/*.png"], {}, [link("a/1.png", "../b"), link("a/2.png", "3.png")], ["a/2.png"]],
    [["**/*"], {}, [link("a", "dir"), link("b/c", "../dir/")], ["a", "b/c"]],
    [["**"], {}, [link("a/up", "..")], ["a/up"]],
    [["dir/**"], { "dir/x/y/l": "../.." }, [link("dir/x/y/l/m", ".."), link("dir/x/y/l/n", ".")], ["dir/n"]],
    [
      ["**", "!dir/**"],
      { to: "dir" },
      [{ name: "to/a" }, { name: "to/b/c/" }, link("to/d", "e"), { name: "f" }],
      ["f"],
    ],
    [["**", "!dir/**"], { here: "." }, [{ name: "here/dir/a/b" }, { name: "here/c" }], ["c"]],
    [["**", "!new/**"], { to: "new" }, [{ name: "to/" }, { name: "to/a/b" }, { name: "c" }], ["c"]],
    [["**", "!dir/a"], { to: "dir" }, [{ name: "to/a" }, link("to/a2", "a"), { name: "to/b" }], ["dir/b"]],
    [["**", "!dir/a"], { to: "dir" }, [{ name: "to/a/" }, { name: "to/b/" }], ["dir/b"]],
    [["to/**"], { to: "dir" }, [{ name: "to/a" }], ["dir/a"]],
    ...["..", "../", "../.", ".", "./", "./.", "../y", "../y/", "../y/."].map((to): (typeof cases)[number] => [
      ["**", "!dir/x/a", "!dir/x/y/a"],
      {},
      [link("dir/x/y/file", to), link("dir/x/y/file/a", "c"), link("dir/x/y/file/b", "c")],
      ["dir/x/y/file", join("dir/x/y", to, "b")].sort(),
    ]),
  ];

  test.concurrent.each([
    ["zip", build],
    ["tar", buildTar],
  ])("leaves out what leads to, or is led to, a path that it does not select (%s)", async (_, pack) => {
    using dir = tempDir(
      "zip-glob-symlinks",
      Object.fromEntries(
        cases.flatMap(([, , entries], i) => [
          [`${i}.in`, pack(entries)],
          [`${i}/dir/x/y/z`, ""],
          ...entries.filter(it => it.name === "dir/x/y/file").map(it => [`${i}/${it.name}`, ""]),
        ]),
      ),
    );
    cases.forEach(([, links], i) => {
      for (const [from, to] of Object.entries(links)) symlinkSync(to, join(String(dir), `${i}`, from));
    });
    const leaves = (root: string, path = ""): string[] =>
      readdirSync(join(root, path), { withFileTypes: true }).flatMap(entry => {
        const inside = entry.isDirectory() ? leaves(root, join(path, entry.name)) : [];
        return inside.length ? inside : [join(path, entry.name)];
      });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const globs = ${JSON.stringify(cases.map(([glob]) => glob))};
        const counts = globs.map((glob, i) => new Bun.Archive(Bun.file(i + ".in")).extract(String(i), { glob }));
        console.log(JSON.stringify(await Promise.all(counts)));`,
      ],
      cwd: String(dir),
      env: { ...bunEnv, ...env },
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr }).toEqual({ stdout: JSON.stringify(cases.map(it => it[3].length)) + "\n", stderr: "" });
    expect(
      cases.map(([, links], i) =>
        leaves(join(String(dir), `${i}`))
          .filter(path => !(path in links) && path !== "dir/x/y/z")
          .sort(),
      ),
    ).toEqual(cases.map(it => it[3]));
    expect(exitCode).toBe(0);
  });
});

test.concurrent.each([
  ["zip", build],
  ["tar", buildTar],
])("a negative pattern ignores case where file systems usually do (%s)", async (_, pack) => {
  const names = ["DIR/a", "Name", "x.EXT", "\u212a", "e\u0301", "b\u200cc", "Upper", "lower"];
  const glob = ["!dir/**", "!name", "!*.ext", "!k", "!\u00c9", "!bc", "![A-Z]*er"];
  const expected = isWindows || isMacOS ? ["lower"] : names.filter(name => name !== "Upper");
  using dir = tempDir("zip-glob-case", {});
  const archive = new Bun.Archive(pack(names.map(name => ({ name }))));
  expect([...(await archive.files(glob)).keys()]).toEqual(expected);
  expect(await archive.extract(String(dir), { glob })).toBe(expected.length);
  expect([...(await archive.files("name")).keys()]).toEqual([]);
});

test.concurrent("names in CP437, in UTF-8 without the flag, and in an extra field", async () => {
  const raw = Buffer.from("caf\x82", "latin1");
  const files = await new Bun.Archive(
    build([
      { name: raw, flags: 0 },
      { name: "naïve", flags: 0 },
      { name: "fallback", flags: 0, extra: field(0x7075, Buffer.of(1), u32(crc32("fallback")), Buffer.from("名前")) },
      { name: "fallback", flags: 0, extra: field(0x7075, Buffer.of(1), u32(crc32("fallback")), Buffer.from("名")) },
      { name: raw, flags: 0, extra: field(0x7075, Buffer.of(1), u32(crc32(raw)), Buffer.from("café")) },
      { name: "a\\b", flags: 0, extra: field(0x7075, Buffer.of(1), u32(crc32("a\\b")), Buffer.from("a/b")) },
      { name: "stale", flags: 0, extra: field(0x7075, Buffer.of(1), u32(1), Buffer.from("other")) },
      { name: Buffer.of(0x61, 0xff) },
      { name: "back\\slash" },
    ]),
  ).files();
  expect([...files.keys()]).toEqual(["café", "naïve", "名前", "名", "a/b", "stale", "a\u00a0", "back/slash"]);
});

describe.concurrent("the password option", () => {
  const password = "pässword";
  const kinds: [string, (entry: Raw, password?: string | Buffer) => Raw][] = [
    ["ZipCrypto", (entry, it = password) => zipCrypto(it, entry)],
    ...[1, 2].flatMap(version =>
      [1, 2, 3].map((strength): (typeof kinds)[0] => [
        `AE-${version} with ${64 + 64 * strength} bits`,
        (entry, it = password) => winZipAes(it, entry, { version, strength }),
      ]),
    ),
  ];
  const invalid = (name: string) => ({
    code: "ERR_ZIP_INVALID_PASSWORD",
    message: `invalid ZIP password: entry "${name}" has another password`,
  });
  const corrupt = (why: string) => ({
    code: "ERR_ZIP_ENTRY_CORRUPT",
    message: `ZIP entry is corrupt: entry "a" ${why}`,
  });
  const damagedOrOther = corrupt("is damaged, or has another password");
  const read = (entries: Raw[], options: Bun.ZipArchiveReadOptions = { password }, glob?: string) =>
    texts(new Bun.Archive(build(entries), options), glob);

  describe.each(kinds)("%s", (_, encrypt) => {
    test.each([0, 8, 93])("with method %d", async method => {
      const lengths = [0, 1, 15, 16, 17, 511, 512, 513, 2000];
      const digits = noise(1000).toString("hex");
      const entries = lengths.map(length => ({ name: `${length}`, data: digits.slice(0, length), method }));
      const expected = Object.fromEntries(entries.map(it => [it.name, it.data]));
      const bytes = build([{ name: "plain", data: "plain" }, ...entries.map(it => encrypt(it)), { name: "last" }]);
      using dir = tempDir("zip-password", { "in.zip": bytes });
      for (const data of [bytes, Bun.file(join(String(dir), "in.zip"))]) {
        expect(await texts(new Bun.Archive(data, { password }))).toEqual({ plain: "plain", ...expected, last: "" });
      }
      expect(await new Bun.Archive(bytes, { password }).extract(join(String(dir), "out"))).toBe(11);
      for (const { name, data } of entries) expect(readFileSync(join(String(dir), "out", name), "utf8")).toBe(data);
    });

    test("is found missing or wrong before anything is written", async () => {
      const bytes = build([{ name: "d/" }, { name: "plain" }, encrypt({ name: "d/a", data: text, method: 8 })]);
      const missing = { code: "ERR_ZIP_MISSING_PASSWORD", message: 'missing ZIP password: entry "d/a" is encrypted' };
      using dir = tempDir("zip-password", {});
      for (const [password, expected] of [
        [undefined, missing],
        [null, missing],
        ["", invalid("d/a")],
        ["password", invalid("d/a")],
        [Buffer.from("pässword", "latin1"), invalid("d/a")],
      ] as const) {
        const archive = new Bun.Archive(bytes, { password } as Bun.ZipArchiveReadOptions);
        expect(await failure(archive.files())).toEqual(expected);
        expect(await failure(archive.extract(join(String(dir), "out")))).toEqual(expected);
        expect(await texts(archive, "plain")).toEqual({ plain: "" });
      }
      expect(listing(String(dir))).toEqual([]);
    });

    test("can be empty, long, or in any buffer", async () => {
      const bytes = noise(300);
      const shared = new SharedArrayBuffer(300);
      new Uint8Array(shared).set(bytes);
      const padded = Buffer.concat([Buffer.of(1, 2), bytes, Buffer.of(3)]);
      const entries = [encrypt({ name: "a", data: "a" }, bytes)];
      for (const password of [
        bytes,
        new Uint8Array(bytes).buffer,
        shared,
        new Uint16Array(new Uint8Array(bytes).buffer),
        new DataView(padded.buffer, padded.byteOffset + 2, 300),
      ]) {
        expect(await read(entries, { password })).toEqual({ a: "a" });
      }
      expect(await read([encrypt({ name: "a", data: "a" }, "")], { password: "" })).toEqual({ a: "a" });
      expect(await read([encrypt({ name: "a", data: "a" }, "")], { password: new Uint8Array() })).toEqual({ a: "a" });
    });

    test("with a damaged byte", async () => {
      const entry = encrypt({ name: "a", data: text });
      entry.compressed![100] ^= 1;
      expect(await failure(read([entry]))).toEqual(damagedOrOther);
    });

    test("with less than the encryption adds", async () => {
      const empty = encrypt({ name: "a" });
      for (const compressed of [empty.compressed!.subarray(1), Buffer.of(0)]) {
        expect(await failure(read([{ ...empty, compressed }]))).toEqual(
          corrupt("failed to decompress: unexpected end of file"),
        );
      }
    });

    test("is not needed for an empty file of which zip.js writes nothing", async () => {
      const nothing = { ...encrypt({ name: "a" }), compressed: Buffer.of() };
      expect(await read([nothing], {})).toEqual({ a: "" });
      expect(await failure(read([{ ...nothing, size: 1 }]))).toEqual(corrupt("produced 0 bytes, expected 1"));
      expect(await failure(read([{ ...nothing, crc32: 1 }]))).toEqual(corrupt("failed CRC-32 verification"));
    });

    test("is not needed for a directory", async () => {
      using dir = tempDir("zip-password", {});
      const nothing = [Buffer.of(), Buffer.from("0300", "hex"), Buffer.from("010000ffff", "hex")];
      const entries = nothing.map((compressed, i) => encrypt({ name: `${i}/`, method: i && 8, compressed }));
      entries.push({ ...entries[0], name: "3/", compressed: Buffer.of() });
      expect(await new Bun.Archive(build(entries)).extract(String(dir))).toBe(4);
    });

    test("does not make contents of nothing", async () => {
      using dir = tempDir("zip-password", {});
      const empty = [{ name: "a\\" }, { name: "b", host: 0, attributes: 0x10 }, { name: "." }, { name: "c" }];
      const bytes = build([...empty.map(it => encrypt(it)), { name: "c/" }]);
      expect(await new Bun.Archive(bytes, { password }).extract(String(dir))).toBe(3);
      expect(listing(String(dir)).map(name => lstatSync(join(String(dir), name)).isDirectory())).toEqual([
        true,
        true,
        true,
      ]);
      for (const entry of empty) {
        const more = encrypt({ ...entry, method: 8, compressed: deflateRawSync("a") });
        expect(await failure(read([more, { name: "c/" }]))).toMatchObject({ code: "ERR_ZIP_INVALID_ARCHIVE" });
      }
    });

    test.skipIf(!isPosix)("for the target of a symlink", async () => {
      using dir = tempDir("zip-password", {});
      const inHeader = {
        host: 0,
        attributes: 0o120777 * 0x10000,
        extra: field(0x0d, Buffer.alloc(12), Buffer.from("a")),
      };
      const entries = [
        { name: "a" },
        encrypt({ name: "link", data: "a", mode: 0o120777 }),
        encrypt({ name: "other", ...inHeader }),
      ];
      expect(await new Bun.Archive(build(entries), { password }).extract(String(dir))).toBe(3);
      expect(["link", "other"].map(name => readlinkSync(join(String(dir), name)))).toEqual(["a", "a"]);
    });
  });

  test.each([kinds[0], kinds[6]])("a file of several pieces, with %s", async (_, encrypt) => {
    const data = counting(MiB + 300_001);
    const entries = [0, 8, 93].map(method => encrypt({ name: `${method}`, data, method }));
    const damaged = { ...entries[0], compressed: Buffer.from(entries[0].compressed!) };
    damaged.compressed[damaged.compressed.length - 1] ^= 1;
    using dir = tempDir("zip-password", { "in.zip": build(entries), "damaged.zip": build([damaged]) });
    const open = (name: string) => new Bun.Archive(Bun.file(join(String(dir), name)), { password });
    expect(await open("in.zip").extract(join(String(dir), "out"))).toBe(3);
    for (const [name, file] of await open("in.zip").files()) {
      expect(data.equals(await file.bytes())).toBe(true);
      expect(data.equals(readFileSync(join(String(dir), "out", name)))).toBe(true);
    }
    expect(await failure(open("damaged.zip").extract(join(String(dir), "damaged")))).toMatchObject({
      code: "ERR_ZIP_ENTRY_CORRUPT",
    });
    expect(listing(join(String(dir), "damaged"))).toEqual([]);
    expect(await failure(open("damaged.zip").extract(join(String(dir), "out")))).toMatchObject({
      code: "ERR_ZIP_ENTRY_CORRUPT",
    });
    expect(data.equals(readFileSync(join(String(dir), "out/0")))).toBe(true);
    expect(await open("in.zip").extract(join(String(dir), "out"))).toBe(3);
    for (const name of "0 8 93".split(" "))
      expect(data.equals(readFileSync(join(String(dir), "out", name)))).toBe(true);
  });

  test("many files, on several threads", async () => {
    const one = kinds.map(([, encrypt]) => encrypt({ name: "", data: text, method: 8 }));
    const entries = Array.from({ length: 70 }, (_, i) => ({ ...one[i % one.length], name: `${i}` }));
    expect(Object.values(await read(entries))).toEqual(Array(70).fill(text));
  });

  test("is copied", async () => {
    const buffer = Buffer.from(password);
    const archive = new Bun.Archive(build([winZipAes(password, { name: "a", data: "a" })]), { password: buffer });
    buffer.fill(0);
    expect(await texts(archive)).toEqual({ a: "a" });
    expect(await texts(archive)).toEqual({ a: "a" });
    expect(Bun.inspect(archive)).not.toContain(password);
  });

  test("leaves the bytes as they are", async () => {
    using dir = tempDir("zip-password", {});
    for (const bytes of [build([zipCrypto(password, { name: "a", data: "a" })]), build([{ name: "a", data: "a" }])]) {
      const archive = new Bun.Archive(bytes, { password });
      await Bun.write(join(String(dir), "one"), archive);
      await Bun.Archive.write(join(String(dir), "two"), archive);
      const written = ["one", "two"].map(name => readFileSync(join(String(dir), name)));
      expect([...written, Buffer.from(await archive.bytes())]).toEqual([bytes, bytes, bytes]);
    }
  });

  test("differs from entry to entry", async () => {
    const entries = ["a", "a", "a", "a", "b"].map((it, i) => zipCrypto(it, { name: `${it}${i}`, data: it }));
    expect(await failure(read(entries, { password: "a" }))).toEqual(invalid("b4"));
    expect(await failure(read(entries, { password: "b" }))).toEqual(invalid("a0"));
    expect(await read(entries, { password: "b" }, "b*")).toEqual({ b4: "b" });
  });

  test("of ZipCrypto is checked against the CRC-32 or the time", async () => {
    const time = 0x5a21;
    for (const flags of [0, 8]) {
      const entry = { name: "a", data: "a", time, flags };
      expect(await read([zipCrypto(password, entry)])).toEqual({ a: "a" });
      expect(await read([zipCrypto(password, entry, time >> 8)])).toEqual({ a: "a" });
      expect(await failure(read([zipCrypto(password, entry, time & 0xff)]))).toEqual(invalid("a"));
    }
    const touched = build([zipCrypto(password, { name: "a", data: "a", time, flags: 8 }, time >> 8)]);
    touched.writeUInt16LE(0, touched.indexOf(u32(0x02014b50)) + 12);
    expect(await texts(new Bun.Archive(touched, { password }))).toEqual({ a: "a" });
  });

  test("that gets past the check of ZipCrypto", async () => {
    const lucky = "174";
    for (const method of [0, 8, 93]) {
      const first = zipCrypto(password, { name: "a", data: text, method });
      expect(await failure(read([first], { password: lucky }))).toEqual(damagedOrOther);
      const second = zipCrypto(password, { name: "b", data: "b" });
      expect(await failure(read([first, first, second], { password: lucky }))).toEqual(invalid("b"));
    }
  });

  test("that gets past the check of ZipCrypto leaves the file that is there", async () => {
    using dir = tempDir("zip-password", { a: "as it was" });
    const data = counting(MiB + 1);
    const bytes = build([zipCrypto(password, { name: "a", data })]);
    expect(await failure(new Bun.Archive(bytes, { password: "106" }).extract(String(dir)))).toEqual(damagedOrOther);
    expect(readFileSync(join(String(dir), "a"), "utf8")).toBe("as it was");
    expect(await new Bun.Archive(bytes, { password }).extract(String(dir))).toBe(1);
    expect(data.equals(readFileSync(join(String(dir), "a")))).toBe(true);
  });

  test("the authentication code of AES counts whatever the CRC-32 says", async () => {
    for (const version of [1, 2]) {
      const entry = winZipAes(password, { name: "a", data: text, method: 8 }, { version });
      for (const back of [1, 10]) {
        const compressed = Buffer.from(entry.compressed!);
        compressed[compressed.length - back] ^= 1;
        expect(await failure(read([{ ...entry, compressed }]))).toEqual(damagedOrOther);
      }
    }
  });

  test("the CRC-32 counts for AE-1 only", async () => {
    const entry = { name: "a", data: "a", crc32: 1 };
    expect(await read([winZipAes(password, entry)])).toEqual({ a: "a" });
    expect(await failure(read([winZipAes(password, entry, { version: 1 })]))).toEqual(damagedOrOther);
  });

  test("there is one error for contents of AES that do not fit the headers", async () => {
    for (const data of ["text", "\0text", "\x07text", "\x03\0"]) {
      const entry = winZipAes(password, { name: "a", data });
      const first = Buffer.concat([entry.compressed!.subarray(0, 19), entry.compressed!.subarray(-10)]);
      for (const change of [
        ...[8, 9, 93].map(method => ({ extra: aesField(2, 3, method) })),
        ...[data[0], "?"].map(it => ({ extra: aesField(1, 3, 0), compressed: first, size: 1, crc32: crc32(it) })),
      ]) {
        expect(await failure(read([{ ...entry, ...change }]))).toEqual(damagedOrOther);
      }
    }
  });

  const aes = winZipAes(password, { name: "a", data: "a" });
  const unknown = 'unsupported ZIP feature: entry "a" uses another encryption method than ZipCrypto or that of WinZip';
  const disagree = 'invalid ZIP archive: local and central encryption flags disagree for entry "a"';
  const sizes = 'invalid ZIP archive: local and central header crc-32 or sizes disagree for entry "a"';
  test.each<[string, Partial<Raw>, string | undefined]>([
    ["no field in the local header", { local: { extra: Buffer.of() } }, undefined],
    ["a field that was never filled in", { local: { extra: aesField(0, 0, 0) } }, undefined],
    ["the same field twice", { extra: Buffer.concat([aes.extra!, aes.extra!]) }, undefined],
    ["a long field", { extra: field(0x9901, aes.extra!.subarray(4), Buffer.of(0)) }, undefined],
    ["no field", { extra: Buffer.of() }, unknown],
    ["no field in the central header", { extra: Buffer.of(), local: { extra: aes.extra } }, unknown],
    ["version 0", { extra: aesField(0, 3, 0) }, unknown],
    ["version 3", { extra: aesField(3, 3, 0) }, unknown],
    ["version 258", { extra: aesField(258, 3, 0) }, unknown],
    ["strength 0", { extra: aesField(2, 0, 0) }, unknown],
    ["strength 4", { extra: aesField(2, 4, 0) }, unknown],
    ["another vendor", { extra: field(0x9901, u16(2), Buffer.from("EA"), Buffer.of(3), u16(0)) }, unknown],
    ["a short field", { extra: field(0x9901, aes.extra!.subarray(4, 10)) }, unknown],
    ["strong encryption", { flags: 0x41 }, unknown],
    ["masked headers", { flags: 0x2001 }, unknown],
    ["two methods", { local: { extra: aesField(2, 3, 8) } }, disagree],
    ["two versions", { local: { extra: aesField(1, 3, 0) } }, disagree],
    ["two strengths", { local: { extra: aesField(2, 1, 0) } }, disagree],
    ["two fields", { extra: Buffer.concat([aes.extra!, aesField(2, 3, 8)]) }, disagree],
    ["no sizes in the local header", { flags: 9, local: { size: 0, compressedSize: 0 } }, undefined],
    ["other sizes in the local header", { flags: 9, local: { size: 0, compressedSize: 28 } }, sizes],
    ["no length in the local header", { local: { compressedSize: 0xffffffff } }, sizes],
    ["no flag", { flags: 0 }, 'unsupported ZIP feature: entry "a" uses compression method 99'],
    ["bzip2", { extra: aesField(2, 3, 12) }, 'unsupported ZIP feature: entry "a" uses compression method 12'],
    ["AES in AES", { extra: aesField(2, 3, 99) }, 'unsupported ZIP feature: entry "a" uses compression method 99'],
    ["patch data", { flags: 0x21 }, 'unsupported ZIP feature: entry "a" is patch data'],
  ])("AES with %s", async (_, change, message) => {
    const entries = [{ ...aes, ...change }];
    if (message === undefined) return expect(await read(entries)).toEqual({ a: "a" });
    expect(await failure(read(entries))).toMatchObject({ message });
    expect(await failure(read(entries, {}))).toMatchObject({ message });
  });

  test("a directory with more than the encryption of nothing has contents", async () => {
    using dir = tempDir("zip-password", {});
    const most = winZipAes(password, { name: "a/", compressed: Buffer.alloc(5) });
    for (const entry of [
      winZipAes(password, { name: "a/", compressed: Buffer.alloc(6) }),
      { ...most, flags: 0 },
      { ...most, extra: Buffer.of() },
      { ...most, extra: aesField(2, 2, 0) },
    ]) {
      expect(await failure(new Bun.Archive(build([entry]), { password }).extract(String(dir)))).toMatchObject({
        message: 'invalid ZIP archive: entry "a/" has contents, and does not name a file',
      });
    }
  });
});

describe.concurrent("the encoding option", () => {
  type Encoding = Bun.ZipArchiveEncoding;
  const hex = (digits: string) => Buffer.from(digits, "hex");
  const names = async (entries: Raw[], encoding?: string | null, glob?: string) => [
    ...(await new Bun.Archive(build(entries), { encoding: encoding as Encoding }).files(glob)).keys(),
  ];
  const other = (name: string) => ({
    code: "ERR_ENCODING_INVALID_ENCODED_DATA",
    message: `The encoded data was not valid: entry "${name}" has a path in another encoding`,
  });

  test.each([
    ["shift_jis sjis cp932 CP932 windows-31j", "93fa967b8cea", "日本語"],
    ["gbk gb2312 cp936", "d6d0cec4", "中文"],
    ["gb18030", "8130d330d6d0", "ђ中"],
    ["big5 cp950", "a4a4a4e5", "中文"],
    ["euc-kr cp949", "c7d1b1b9beee8141", "한국어갂"],
    ["euc-jp", "c6fccbdcb8ec", "日本語"],
    ["cp866 ibm866 866", "8fe0a8a2a5e2", "Привет"],
    ["koi8-r", "f0d2c9d7c5d4", "Привет"],
    ["windows-1251 cp1251", "cff0e8e2e5f2", "Привет"],
    ["latin1 cp1252 cp819", "e99c", "éœ"],
    ["cp874 windows-874", "e4b7c2", "ไทย"],
    ["cp1258", "f0e0", "đà"],
    ["macintosh", "8e", "é"],
    ["cp437 ibm437 IBM437", "80829bff", "Çé¢\u00a0"],
    ["cp720", "e3e9ea", "\u0639\u0644\u0645"],
    ["cp737", "8498a2a2e1", "Εαλλά"],
    ["cp775", "d0d1e2", "ąčŌ"],
    ["cp850 ibm850", "80c69b9d", "ÇãøØ"],
    ["cp852", "bea28886", "żółć"],
    ["cp855", "80a0d8", "ђап"],
    ["cp857", "8da79f", "ığş"],
    ["cp862", "998c858d", "\u05e9\u05dc\u05d5\u05dd"],
    ["utf-8 utf8", "c3a9", "é"],
  ])("%s", async (labels, stored, name) => {
    const entries = [{ name: hex(`${stored}2f61${stored}2e747874`), flags: 0, data: "a" }];
    for (const label of [...labels.split(" "), ` ${labels.split(" ").at(-1)}\n`]) {
      expect(await names(entries, label)).toEqual([`${name}/a${name}.txt`]);
    }
    using dir = tempDir("zip-encoding", {});
    await new Bun.Archive(build(entries), { encoding: labels.split(" ")[0] as Encoding }).extract(String(dir));
    expect(readFileSync(join(String(dir), name, `a${name}.txt`), "utf8")).toBe("a");
  });

  test("leaves nothing out", async () => {
    expect(await names([{ name: hex("efbbbf61"), flags: 0 }], "utf-8")).toEqual(["\ufeffa"]);
    expect(await names([{ name: hex("fffe61"), flags: 0 }], "latin1")).toEqual(["ÿþa"]);
    expect(await names([{ name: hex("80ff"), flags: 0 }], "x-user-defined")).toEqual(["\uf780\uf7ff"]);
  });

  test("is not for what the archive has in Unicode", async () => {
    const entries = [
      { name: "名前" },
      { name: hex("82a0"), flags: 0, extra: unicodePath(hex("82a0"), "é") },
      { name: hex("82a2"), flags: 0, extra: unicodePath("stale", "ü") },
      { name: hex("82a4") },
      { name: "ascii", flags: 0 },
      { name: "日本語", flags: 0, extra: unicodePath("日本語", "") },
      { name: hex("82a6"), flags: 0, extra: unicodePath(hex("82a6"), "") },
      { name: hex("c3b1"), flags: 0, extra: unicodePath("stale", "") },
    ];
    expect(await names(entries, "shift_jis")).toEqual(["名前", "é", "い", "う", "ascii", "日本語", "え", "ﾃｱ"]);
  });

  test("is for what could be UTF-8", async () => {
    const entries = [hex("d1a7cfb0"), hex("cdbcc6ac2f31"), hex("cdbcc6ac2fd5d5")].map(name => ({ name, flags: 0 }));
    expect(await names(entries, "gbk")).toEqual(["学习", "图片/1", "图片/照"]);
    for (const none of [undefined, null]) expect(await names(entries, none)).toEqual(["ѧϰ", "ͼƬ/1", "ͼƬ/╒╒"]);
  });

  test("tells which backslash is half of a character", async () => {
    const shiftJIS = ["955c", "955c61", "955c5c62", "632f955c", "b1955c5c955c", "8cea5c64"];
    const entries = shiftJIS.map(name => ({ name: hex(name + "2e78"), flags: 0, host: 0 }));
    expect(await names(entries, "shift_jis")).toEqual(["表.x", "表a.x", "表/b.x", "c/表.x", "ｱ表/表.x", "語/d.x"]);
    expect(await names([{ name: hex("612fa05c62"), flags: 0 }], "cp866")).toEqual(["a/а/b"]);

    using dir = tempDir("zip-encoding", {});
    const ends = ["955c", "835c5c", "8f5c2f"].map(name => ({ name: hex(name), flags: 0, host: 0 }));
    expect(await names(ends, "shift_jis")).toEqual(["表"]);
    expect(await new Bun.Archive(build(ends), { encoding: "shift_jis" }).extract(String(dir))).toBe(3);
    expect(["表", "ソ", "十"].map(name => lstatSync(join(String(dir), name)).isFile())).toEqual([true, false, false]);

    const directory = { name: hex("a05c"), flags: 0, data: "a" };
    expect(await names([directory])).toHaveLength(1);
    expect(await failure(names([directory], "cp866"))).toMatchObject({
      message: 'invalid ZIP archive: entry "а\\\\" has contents, and does not name a file',
    });
  });

  test("a glob goes by it", async () => {
    const entries = ["93fa2f61", "967b2f62"].map(name => ({ name: hex(name), flags: 0 }));
    expect(await names(entries, "shift_jis", "本/**")).toEqual(["本/b"]);
    expect(await names(entries, "shift_jis", "!本/**")).toEqual(["日/a"]);
    const back = [{ name: "b" }, { name: hex("93fa2f2e2e2f61"), flags: 0 }];
    expect(await names(back, "shift_jis", "b")).toEqual(["b"]);
    expect(await failure(names(back, "shift_jis", "日/a"))).toMatchObject({ code: "ERR_ZIP_INVALID_ARCHIVE" });
    const half = [{ name: "a" }, { name: "b" }, { name: hex("835c2e2e2f61"), flags: 0 }];
    expect(await names(half, "shift_jis", "b")).toEqual(["b"]);
    expect(await failure(names(half, "shift_jis", "a"))).toMatchObject({ code: "ERR_ZIP_INVALID_ARCHIVE" });
  });

  test.each([
    ["shift_jis", "6182", "aé"],
    ["shift_jis", "822f61", "é/a"],
    ["gbk", "61ff", "a\u00a0"],
    ["euc-kr", "c75c", "╟\\\\"],
    ["utf-8", "82a0", "éá"],
    ["utf-8", "eda080", "φáÇ"],
    ["cp857", "d5", "╒"],
    ["cp720", "80", "Ç"],
    ["windows-1253", "aa", "¬"],
  ])("%s does not have %s", async (encoding, stored, shown) => {
    using dir = tempDir("zip-encoding", {});
    const entries = [{ name: "a" }, { name: hex(stored), flags: 0 }];
    expect(await failure(names(entries, encoding))).toEqual(other(shown));
    expect(await failure(names(entries, encoding, "a"))).toEqual(other(shown));
    const error = await new Bun.Archive(build(entries), { encoding: encoding as Encoding })
      .extract(join(String(dir), "out"))
      .catch(error => error);
    expect(error).toBeInstanceOf(TypeError);
    expect(listing(String(dir))).toEqual([]);
  });

  test("is used in errors", async () => {
    expect(await failure(names([{ name: hex("93fa"), flags: 0, method: 12 }], "sjis"))).toMatchObject({
      message: 'unsupported ZIP feature: entry "日" uses compression method 12',
    });
  });

  test("paths that it makes the same, and paths that it tells apart", async () => {
    const shared = { code: "ERR_ZIP_INVALID_ARCHIVE", message: expect.stringContaining("has the path of an entry") };
    const sun = hex("93fa");
    for (const second of [
      { name: "日" },
      { name: sun, flags: 0, extra: unicodePath(sun, "本") },
      { name: hex("8c8e"), flags: 0, local: { name: sun } },
    ]) {
      expect(await failure(names([{ name: sun, flags: 0 }, second], "sjis"))).toEqual(shared);
    }
    const twoCodes = ["81e0", "8790"].map(name => ({ name: hex(name), flags: 0 }));
    expect(await failure(names(twoCodes, "sjis"))).toEqual(shared);
    expect(
      await names(
        ["9b", "bd"].map(name => ({ name: hex(name), flags: 0 })),
        "cp850",
      ),
    ).toEqual(["ø", "¢"]);
    const renamed = { name: hex("9b"), flags: 0, extra: unicodePath(hex("9b"), "ø") };
    expect(await names([renamed, { name: "¢" }], "cp850")).toEqual(["ø", "¢"]);
    expect(await failure(names([renamed, { name: "¢" }]))).toEqual(shared);
    for (const sameBytes of [{}, { name: "./é" }, { local: { flags: 0x800 } }, { extra: unicodePath("é", "ü") }]) {
      expect(await failure(names([{ name: "é" }, { name: "é", flags: 0, ...sameBytes }], "cp437"))).toEqual(shared);
    }
  });

  test("what only the local header has in Unicode", async () => {
    const entry = { name: hex("ef"), flags: 0, local: { extra: unicodePath(hex("ef"), "я") } };
    expect(await names([entry], "cp866")).toEqual(["я"]);
    expect(await names([{ name: hex("ef"), flags: 0, local: { name: "я", flags: 0x800 } }], "cp866")).toEqual(["я"]);
  });

  test("a name that becomes longer than a header has room for", async () => {
    const [name] = await names([{ name: Buffer.alloc(65535, 0xb1), flags: 0 }], "shift_jis");
    expect(name).toBe(Buffer.alloc(3 * 65535, "ｱ").toString());
  });

  describe.skipIf(!isPosix)("the target of a symlink", () => {
    const [table, study] = [hex("955c"), hex("d1a7cfb0")];
    const stored = (...parts: (string | Buffer)[]) => Buffer.concat(parts.map(it => Buffer.from(it)));
    const old = (name: Buffer, path?: string): Raw => ({
      name,
      flags: 0,
      extra: path ? unicodePath(name, path) : Buffer.of(),
    });
    async function target(files: Raw[], data: string | Buffer, encoding?: Encoding, link: Partial<Raw> = {}) {
      using dir = tempDir("zip-encoding", {});
      const entry = { name: "link", data, flags: 0, mode: 0o120777, ...link };
      await new Bun.Archive(build([...files, entry]), { encoding }).extract(String(dir));
      const path = join(String(dir), String(entry.name));
      return lstatSync(path, { throwIfNoEntry: false }) && [readlinkSync(path), existsSync(path)];
    }

    const alias = (name: string | Buffer, data = "a"): Raw => ({ name, data, flags: 0, mode: 0o120777 });

    type Case = [string, Raw[], string | Buffer, Encoding | undefined, Partial<Raw>?];
    test.each<Case>([
      ["表", [old(table)], table, "sjis"],
      ["学习", [old(study)], study, "gbk"],
      ["表", [old(table, "表")], table, "sjis"],
      ["学习", [old(study, "学习")], study, "gbk"],
      ["学习", [old(stored(study, "/a"), "学习/a")], study, "gbk"],
      ["学习/a", [old(stored(study, "/a"))], stored(study, "/a"), "gbk"],
      ["学习/照", [{ name: stored(study, "/") }, old(hex("d1a7cfb02fd5d5"))], hex("d1a7cfb02fd5d5"), "gbk"],
      ["学习/照", [old(hex("d1a7cfb02fd5d5"), "学习/照")], hex("d1a7cfb02fd5d5"), "gbk"],
      ["../../学习/", [old(stored(study, "/a"))], stored("../../", study, "/"), "gbk", { name: "a/b/link" }],
      ["表/ﾃｩ", [old(stored(table, "/")), old(stored(table, "/é"))], stored(table, "/é"), "sjis"],
      ["é", [old(hex("e9"), "é")], hex("e9"), "latin1"],
      ["é", [old(hex("82"))], hex("82"), undefined],
      ["ò＼", [old(stored("d/", table, "a")), old(stored("d/", table, "/"))], table, undefined, { name: "d/link" }],
      ["ò＼/a", [old(stored(table, "/a"))], stored(table, "/a"), undefined],
      ["b/学习", [old(stored("a/", study), "a/学习"), alias("b")], stored("b/", study), "gbk"],
      ["表/日本語", [{ name: "a/日本語" }, alias(table)], stored(table, "/日本語"), "sjis"],
      ["鏈琝", [{ name: "本/b" }, old(hex("e69cac5c2f61"))], hex("e69cac5c"), "gbk"],
      ["学习", [{ name: "学习" }], study, "gbk"],
    ])("is decoded like a name: %s", async (expected, ...archive) => {
      expect(await target(...archive)).toEqual([expected, true]);
    });

    const renamed = (name: string, path: string) => old(stored(name), path);
    test.each<Case>([
      ["表", [{ name: "表" }], "表", "sjis"],
      ["表", [old(table)], "表", "sjis", { flags: 0x800 }],
      ["本", [old(table), { name: "本" }], "本", "sjis"],
      ["本", [old(table), { name: "本/a" }], "本", "sjis"],
      ["本/a", [old(table), { name: "本/a" }], "本/a", "sjis"],
      ["./本//語", [old(table), { name: "本/語" }], "./本//語", "sjis"],
      ["../本", [old(table), { name: "本" }], "../本", "sjis", { name: "a/link" }],
      ["本", [old(table), { name: "a/本" }], "本", "sjis", { name: "a/link" }],
      ["日本語", [old(table), { name: "日本語" }], "日本語", "sjis"],
      ["日本語/a", [old(table), { name: "日本語/a" }], "日本語/a", "sjis"],
      ["b/本", [old(table), { name: "a/本" }, alias("b")], "b/本", "sjis"],
      ["本/b", [old(table), { name: "a/b" }, { ...alias("本"), flags: 0x800 }], "本/b", "sjis"],
      ["ѧϰ", [old(stored(study, "/a")), { name: "ѧϰ/b" }], study, "gbk"],
      ["é", [{ name: "é" }, { name: "à" }, renamed("x/é", "x/à")], "é", undefined],
      ["é", [{ name: "é" }, { name: "à" }, renamed("x/é", "x/à")], "é", "latin1"],
      ["é", [renamed("é/a", "à/a"), { name: "é/b" }], "é", undefined],
    ])("stays if it is UTF-8, as the names in the archive are: %s", async (expected, ...archive) => {
      expect(await target(...archive)).toEqual([expected, true]);
    });

    test.each<Case>([
      ["表", [], table, "sjis"],
      ["本", [], "本", "sjis"],
      ["譛ｬ", [old(table), { name: "本本" }], "本", "sjis"],
      ["a/譛ｬ", [old(table), { name: "a/b" }], "a/本", "sjis"],
      ["本", [old(stored("??"), "学习")], "本", "sjis"],
      ["学习", [old(hex("d5d5"), "照")], study, "gbk"],
      ["é", [], hex("82"), "sjis"],
      ["表/é", [], stored(table, "/", hex("82")), "sjis"],
      ["é", [{ name: "à" }, renamed("x/é", "x/à")], "é", undefined],
      ["é", [renamed("é", "à")], "é", undefined],
      ["é/b", [renamed("é/a", "à/a"), { name: "à/b" }], "é/b", undefined],
      ["Θ", [old(hex("e9"), "é")], hex("e9"), undefined],
    ])("does not take the name of another entry: %s", async (expected, ...archive) => {
      expect(await target(...archive)).toEqual([expected, false]);
    });

    test.skipIf(!isLinux)("has to be short enough once it is decoded", async () => {
      // ext4 with blocks of 1 KiB has room for 1023 bytes.
      const folder = Array(11).fill(Buffer.alloc(199, "d")).join("/");
      const [data, decoded] = [Buffer.alloc(2000, hex("8130d330")), Buffer.alloc(1000, "\u0452").toString()];
      expect(await target([], data, "gb18030", { name: `${folder}/link` })).toEqual([decoded, false]);
    });

    test("that is skipped", async () => {
      for (const data of [
        stored("/opt/", hex("82")),
        stored("../", table),
        stored(table, "/../a"),
        stored(table, Buffer.alloc(256, "/")),
        Buffer.alloc(isLinux || isAndroid ? 2000 : 400, hex("b1")),
      ]) {
        expect(await target([], data, "sjis")).toBeUndefined();
      }
    });
  });

  test("along with a password", async () => {
    const bytes = build([zipCrypto("a", { name: hex("93fa"), flags: 0, data: "a" })]);
    expect(await texts(new Bun.Archive(bytes, { password: "a", encoding: "sjis" }))).toEqual({ "日": "a" });
  });
});

describe.concurrent("the options for reading", () => {
  const zipped = build([{ name: "a", data: "a" }]);
  const construct = (options: unknown, data: Bun.ArchiveInput = zipped) => {
    try {
      new Bun.Archive(data, options as {});
    } catch ({ name, code, message }: any) {
      return { name, code, message };
    }
  };
  const refused = (why: string) => ({ name: "TypeError", code: "ERR_INVALID_ARG_TYPE", message: `Archive: ${why}` });

  test.each([1234, true, {}, [["a"]], new Blob(["a"])])("password: %p", password => {
    expect(construct({ password })).toEqual(refused("password option must be a string or a buffer"));
  });

  test.each([932, true, {}, [["sjis"]]])("encoding: %p", encoding => {
    expect(construct({ encoding })).toEqual(refused("encoding option must be a string"));
  });

  test.each(
    ["", "cp", "cp1", "cp0850", "cp8500", "cp+50", "850", "cp860", "ibm949", "klingon"].concat([
      "utf-16",
      "utf-16le",
      "utf-16be",
      "iso-2022-jp",
      "iso-2022-kr",
      "replacement",
    ]),
  )("encoding: %p", encoding => {
    expect(construct({ encoding })).toEqual({
      name: "RangeError",
      code: "ERR_ENCODING_NOT_SUPPORTED",
      message: `Unsupported encoding label "${encoding}"`,
    });
  });

  describe.each([{ password: "" }, { encoding: "utf-8" }] as const)("%p", option => {
    const [name] = Object.keys(option);
    const expected = refused(`${name} option is only for reading an existing zip archive`);

    test("is not for a new archive, or for a tarball", () => {
      for (const format of [undefined, "tar", "zip"]) {
        expect(construct({ ...option, format }, { a: "a" })).toEqual(expected);
      }
      expect(construct({ ...option, format: "tar" })).toEqual(expected);
      expect(construct({ ...option, compress: "gzip" })).toEqual(expected);
      expect(construct({ ...option, ...zip })).toBeUndefined();
    });

    test("is not for Archive.write()", () => {
      using dir = tempDir("zip-options", {});
      for (const data of [{ a: "a" }, zipped, new Bun.Archive(zipped), new Bun.Archive({ a: "a" }, zip)]) {
        expect(() => Bun.Archive.write(join(String(dir), "out.zip"), data, option as {})).toThrow(expected.message);
      }
      expect(listing(String(dir))).toEqual([]);
    });

    test("is not for what turns out to be a tarball", async () => {
      using dir = tempDir("zip-options", {});
      const tar = await new Bun.Archive({ "a.zip": zipped }).bytes();
      for (const data of [tar, Bun.gzipSync(tar)]) {
        const archive = new Bun.Archive(data, option);
        for (const reading of [archive.files(), archive.extract(join(String(dir), "out"))].map(failure)) {
          expect(await reading).toEqual({
            code: "ERR_INVALID_ARG_VALUE",
            message: `The ${name} option is for zip archives, and this is a tarball`,
          });
        }
      }
      expect(listing(String(dir))).toEqual([]);
    });

    test("takes an empty Blob for an archive", async () => {
      const [blob, buffer] = [new Blob([]), new Uint8Array()].map(it => failure(new Bun.Archive(it, option).files()));
      expect(await blob).toEqual(await buffer);
    });
  });

  test.skipIf(!isPosix)("apply to what comes from a pipe", async () => {
    using dir = tempDir("zip-options", {});
    const path = join(String(dir), "fifo");
    mkfifo(path);
    const bytes = build([zipCrypto("a", { name: Buffer.of(0x9b), flags: 0, data: "a" })]);
    // On macOS, Bun.file() is not told of the end of a named pipe.
    const archive = new Bun.Archive(Bun.file(path).slice(0, bytes.length), { password: "a", encoding: "cp850" });
    const [read] = await Promise.all([texts(archive), writeFile(path, bytes)]);
    expect(read).toEqual({ "ø": "a" });
  });
});

describe.concurrent("the maxExtractedSize option", () => {
  const KiB = 1024;
  const tooLarge = (max: number) => ({
    code: "ERR_ARCHIVE_TOO_LARGE",
    message: `The selected files of the archive hold more than the ${max} bytes that maxExtractedSize allows`,
  });
  const sizes = async (archive: Bun.Archive, glob?: string) =>
    Object.fromEntries([...(await archive.files(glob))].map(([name, file]) => [name, file.size]));
  const bytes = build([
    { name: "first.bin", data: Buffer.alloc(64 * KiB, "a"), method: 8 },
    { name: "dir/" },
    { name: "dir/second.bin", data: Buffer.alloc(64 * KiB, "b"), method: 93 },
    { name: "dir/stored.bin", data: Buffer.alloc(KiB, "c") },
  ]);
  const total = 129 * KiB;
  const all = { "first.bin": 64 * KiB, "dir/second.bin": 64 * KiB, "dir/stored.bin": KiB };

  test("files() reads up to it", async () => {
    expect(await sizes(new Bun.Archive(bytes, { maxExtractedSize: total }))).toEqual(all);
    expect(await failure(new Bun.Archive(bytes, { maxExtractedSize: total - 1 }).files())).toEqual(tooLarge(total - 1));
  });

  test("extract() writes up to it, and nothing of an archive that goes past it", async () => {
    using dir = tempDir("zip-max-extracted-size", { part: { "first.bin": "as it was" } });
    const [whole, part] = ["whole", "part"].map(name => join(String(dir), name));
    expect(await new Bun.Archive(bytes, { maxExtractedSize: total }).extract(whole)).toBe(4);
    expect(listing(whole)).toEqual(["dir", "dir/second.bin", "dir/stored.bin", "first.bin"]);
    expect(await failure(new Bun.Archive(bytes, { maxExtractedSize: total - 1 }).extract(part))).toEqual(
      tooLarge(total - 1),
    );
    expect(listing(part)).toEqual(["first.bin"]);
    expect(readFileSync(join(part, "first.bin"), "utf8")).toBe("as it was");
  });

  test.each([undefined, "**", ["**", "!dir/stored.bin"]])(
    "extract() does not make the target directory for an archive that goes past it (glob %p)",
    async glob => {
      using dir = tempDir("zip-max-extracted-size", {});
      const archive = new Bun.Archive(bytes, { maxExtractedSize: 64 * KiB });
      expect(await failure(archive.extract(join(String(dir), "new", "target"), { glob }))).toEqual(tooLarge(64 * KiB));
      expect(listing(String(dir))).toEqual([]);
    },
  );

  test("counts only what the glob selects, and no directories", async () => {
    using dir = tempDir("zip-max-extracted-size", {});
    const archive = new Bun.Archive(bytes, { maxExtractedSize: 65 * KiB });
    expect(await sizes(archive, "dir/**")).toEqual({ "dir/second.bin": 64 * KiB, "dir/stored.bin": KiB });
    expect(await archive.extract(String(dir), { glob: "dir/**" })).toBe(3);
    expect(await failure(archive.files())).toEqual(tooLarge(65 * KiB));
    expect(await failure(archive.extract(String(dir)))).toEqual(tooLarge(65 * KiB));
    expect(listing(String(dir))).toEqual(["dir", "dir/second.bin", "dir/stored.bin"]);
  });

  test.skipIf(!isPosix)("does not count symlinks, in files() and in extract() alike", async () => {
    using dir = tempDir("zip-max-extracted-size", {});
    const linked = build([
      { name: "file.bin", data: Buffer.alloc(KiB, "a"), method: 8 },
      { name: "link", mode: 0o120777, data: "file.bin" },
    ]);
    const archive = new Bun.Archive(linked, { maxExtractedSize: KiB });
    expect(await sizes(archive)).toEqual({ "file.bin": KiB });
    expect(await archive.extract(String(dir))).toBe(2);
    expect(readlinkSync(join(String(dir), "link"))).toBe("file.bin");
    const tooLittle = new Bun.Archive(linked, { maxExtractedSize: KiB - 1 });
    expect(await failure(tooLittle.files())).toEqual(tooLarge(KiB - 1));
    expect(await failure(tooLittle.extract(String(dir)))).toEqual(tooLarge(KiB - 1));
  });

  test.skipIf(!isPosix).each([
    ["zip", build],
    ["tar", buildTar],
  ])("does not count what a symlink in the target directory leads out of the glob (%s)", async (_, pack) => {
    using dir = tempDir("zip-max-extracted-size", { out: { dir: {} } });
    const out = join(String(dir), "out");
    symlinkSync("dir", join(out, "to"));
    const packed = pack([
      { name: "to/a", data: Buffer.alloc(KiB, "a") },
      { name: "to/b", data: Buffer.alloc(KiB, "b") },
    ]);
    const glob = ["**", "!dir/a"];
    expect(await failure(new Bun.Archive(packed, { maxExtractedSize: KiB - 1 }).extract(out, { glob }))).toEqual(
      tooLarge(KiB - 1),
    );
    expect(await new Bun.Archive(packed, { maxExtractedSize: KiB }).extract(out, { glob })).toBe(1);
    expect(readdirSync(join(out, "dir"))).toEqual(["b"]);
  });

  // Without Zip64, the header of a file that Deflate can have made 4 GiB longer does not tell its size for sure.
  test("reads all of a file that could be longer than its header says, and is not", async () => {
    const [first, second] = [noise(5 * MiB, 1), noise(5 * MiB, 2)];
    const large = build([
      { name: "first.bin", data: first, method: 8 },
      { name: "second.bin", data: second, method: 8 },
    ]);
    using dir = tempDir("zip-max-extracted-size", { "in.zip": large });
    for (const data of [large, Bun.file(join(String(dir), "in.zip"))]) {
      const archive = new Bun.Archive(data, { maxExtractedSize: 10 * MiB });
      const files = await archive.files();
      expect(Buffer.from(await files.get("first.bin")!.bytes()).equals(first)).toBe(true);
      expect(Buffer.from(await files.get("second.bin")!.bytes()).equals(second)).toBe(true);
      // The second time, it replaces what is there.
      for (let round = 0; round < 2; round++) {
        expect(await archive.extract(join(String(dir), "out"))).toBe(2);
        expect(readFileSync(join(String(dir), "out", "first.bin")).equals(first)).toBe(true);
        expect(readFileSync(join(String(dir), "out", "second.bin")).equals(second)).toBe(true);
        truncateSync(join(String(dir), "out", "first.bin"), 1);
      }
      expect(await failure(new Bun.Archive(data, { maxExtractedSize: 10 * MiB - 1 }).files())).toEqual(
        tooLarge(10 * MiB - 1),
      );
    }
  });

  test("every call counts from zero", async () => {
    using dir = tempDir("zip-max-extracted-size", {});
    const archive = new Bun.Archive(bytes, { maxExtractedSize: total });
    for (const round of ["one", "two"]) {
      const calls = [sizes(archive), sizes(archive), archive.extract(join(String(dir), round))];
      expect(await Promise.all(calls)).toEqual([all, all, 4]);
    }
  });

  test("0 allows directories and empty files", async () => {
    const empty = [{ name: "dir/" }, { name: "dir/empty" }];
    expect(await sizes(new Bun.Archive(build(empty), { maxExtractedSize: 0 }))).toEqual({ "dir/empty": 0 });
    const oneByte = build([...empty, { name: "dir/a", data: "a" }]);
    expect(await failure(new Bun.Archive(oneByte, { maxExtractedSize: 0 }).files())).toEqual(tooLarge(0));
    expect(await sizes(new Bun.Archive(oneByte, { maxExtractedSize: 1 }))).toEqual({ "dir/empty": 0, "dir/a": 1 });
  });

  test("does not raise the limit that Bun has without it", async () => {
    const limit = 64 * MiB;
    const announcing = (size: number, maxExtractedSize: number) =>
      new Bun.Archive(build([{ name: "f", method: 93, data: "x", size }]), { maxExtractedSize });
    expect(await failure(announcing(limit + 1, Number.MAX_SAFE_INTEGER).files())).toMatchObject({
      code: "ERR_ZIP_ARCHIVE_TOO_LARGE",
    });
    expect(await failure(announcing(limit + 1, limit).files())).toMatchObject({ code: "ERR_ZIP_ARCHIVE_TOO_LARGE" });
    // What is past both limits is past that of Bun first.
    expect(await failure(announcing(limit + 1, 1024).files())).toMatchObject({ code: "ERR_ZIP_ARCHIVE_TOO_LARGE" });
    expect(await failure(announcing(limit, limit - 1).files())).toEqual(tooLarge(limit - 1));
  });

  test("goes with the other options for reading, and applies to a file on disk", async () => {
    const secret = build([zipCrypto("a", { name: Buffer.of(0x9b), flags: 0, data: "secret" })]);
    using dir = tempDir("zip-max-extracted-size", { "in.zip": secret });
    const options = { ...zip, password: "a", encoding: "cp850" } as const;
    for (const data of [secret, Bun.file(join(String(dir), "in.zip"))]) {
      expect(await texts(new Bun.Archive(data, { ...options, maxExtractedSize: 6 }))).toEqual({ "ø": "secret" });
      expect(await failure(new Bun.Archive(data, { ...options, maxExtractedSize: 5 }).files())).toEqual(tooLarge(5));
    }
  });
});

test.concurrent.skipIf(!isPosix)(
  "what has no permissions in the archive gets those that the umask leaves",
  async () => {
    using dir = tempDir("zip-umask", {
      "in.zip": build([{ name: "a/b", host: 0 }, { name: "c/", host: 0 }, { name: "d" }]),
    });
    const script = `process.umask(0o002); await new Bun.Archive(Bun.file("in.zip")).extract(".");`;
    expect(await run([bunExe(), "-e", script], String(dir))).toEqual({ stdout: "", stderr: "", exitCode: 0 });
    expect(["a", "a/b", "c", "d"].map(name => permissions(join(String(dir), name)))).toEqual([
      0o775, 0o664, 0o775, 0o644,
    ]);
  },
);

describe.concurrent("a file system that cannot do everything", () => {
  const numbers = {
    seccomp: [317, 277],
    symlinkat: [266, 36],
    renameat: [264, 38],
    renameat2: [316, 276],
    pread64: [17, 67],
    pwrite64: [18, 68],
    copy_file_range: [326, 285],
    ioctl: [16, 29],
    fchmod: [91, 52],
    utimensat: [280, 88],
    sendfile: [40, 71],
    read: [0, 63],
    openat: [257, 56],
  };
  const numberOf = (name: string) => numbers[name][["x64", "arm64"].indexOf(process.arch)];
  type Failing = Partial<Record<keyof typeof numbers, number>>;
  /** Where these system calls return `-errno`. */
  function commandWith(failing: Failing, script: string) {
    const instruction = (code: number, ifNot: number, operand: number) => [
      u16(code),
      Buffer.of(0, ifNot),
      u32(operand),
    ];
    const filter = Buffer.concat([
      ...instruction(0x20, 0, 0),
      ...Object.entries(failing).flatMap(([name, errno]) => [
        ...instruction(0x15, 3, numberOf(name)),
        // The third argument: O_CREAT, or more than the 8 bytes that the event loop reads to wake up.
        ...instruction(0x20, 0, 32),
        ...(name === "openat" ? instruction(0x45, 1, 0o100) : instruction(0x35, 1, name === "read" ? 9 : 0)),
        ...instruction(0x06, 0, 0x50000 | errno),
        ...instruction(0x20, 0, 0),
      ]),
      ...instruction(0x06, 0, 0x7fff0000),
    ]);
    const prelude = `
      import { dlopen, ptr } from "bun:ffi";
      import fs from "node:fs";
      const libc = dlopen(${JSON.stringify(libcPathForDlopen())}, {
        prctl: { args: ["i32", "u64", "u64", "u64", "u64"], returns: "i32" },
        syscall: { args: ["i64", "u64", "u64", "ptr"], returns: "i64" },
      });
      const filter = Buffer.from("${filter.toString("hex")}", "hex");
      const program = new BigUint64Array([BigInt(filter.length / 8), BigInt(ptr(filter))]);
      function restrict() {
        const { prctl, syscall } = libc.symbols;
        const isDone = prctl(38, 1, 0, 0, 0) === 0 && syscall(${numberOf("seccomp")}, 1, 1, program) === 0n;
        libc.close();
        if (!isDone) process.exit(77);
      }`;
    return [bunExe(), "-e", prelude + script];
  }
  function runWith(failing: Failing, script: string, cwd: unknown) {
    // LeakSanitizer reads what is in /proc.
    const ASAN_OPTIONS = [bunEnv.ASAN_OPTIONS, "read" in failing && "detect_leaks=0"].filter(Boolean).join(":");
    return run(commandWith(failing, script), String(cwd), { ...bunEnv, ASAN_OPTIONS });
  }
  const it = test.skipIf(!isLinux || Bun.spawnSync(commandWith({}, "restrict()"), { env: bunEnv }).exitCode === 77);
  const { EACCES, EBADF, EDQUOT, EIO, ENAMETOOLONG, ENOSPC, ENOSYS, ENOTSUP, EPERM, EPROTO, EROFS, ESPIPE } =
    osConstants.errno;

  it.each([
    [{ symlinkat: ENOSPC }, "ENOSPC"],
    [{ renameat: ENOSPC, renameat2: ENOSPC }, "ENOSPC"],
    [{ symlinkat: EDQUOT }, "EDQUOT"],
    [{ symlinkat: EIO }, "EIO"],
    ...[EPERM, ENOTSUP, EACCES, EPROTO, EROFS, ENAMETOOLONG].map(symlinkat => [{ symlinkat }, "1"] as const),
    [{ renameat: EPERM, renameat2: EPERM }, "1"],
  ])("keeps what a symlink was to replace, with %j", async (failing, outcome) => {
    const entries = [{ name: "file" }, { name: "link", data: "file", mode: 0o120777 }];
    using dir = tempDir("zip-limited", { "in.zip": build(entries), "out/link": "old" });
    const script = `
      restrict();
      console.log(await new Bun.Archive(Bun.file("in.zip")).extract("out").then(String, error => error.code));`;
    const result = await runWith(failing, script, dir);
    expect(result).toEqual({ stdout: `${outcome}\n`, stderr: "", exitCode: 0 });
    expect(listing(join(String(dir), "out"))).toEqual(["file", "link"]);
    expect(readFileSync(join(String(dir), "out/link"), "utf8")).toBe("old");
  });

  it.each([
    [{ fchmod: EPERM }, 0o700, "2"],
    [{ fchmod: ENOTSUP }, 0o700, "2"],
    [{ fchmod: EIO }, 0o700, "EIO"],
    [{ fchmod: EIO }, 0o777, "2"],
    [{ utimensat: EPERM }, 0o700, "2"],
    [{ utimensat: EIO }, 0o700, "2"],
  ])("takes no permissions or times, with %j and %o", async (failing, mode, outcome) => {
    using dir = tempDir("zip-limited", { "in.tar": buildTar([{ name: "a/b" }, { name: "a/", mode }]) });
    const script = `
      restrict();
      console.log(await new Bun.Archive(Bun.file("in.tar")).extract("out").then(String, error => error.code));`;
    expect(await runWith(failing, script, dir)).toEqual({ stdout: `${outcome}\n`, stderr: "", exitCode: 0 });
    expect(listing(join(String(dir), "out"))).toEqual(["a", "a/b"]);
  });

  it.each(["EACCES", "EPERM", "EROFS"])("takes neither symlinks nor files, with %s", async code => {
    using dir = tempDir("zip-limited", { "in.zip": build([{ name: "link", data: "file", mode: 0o120777 }]) });
    const script = `
      restrict();
      console.log(await new Bun.Archive(Bun.file("in.zip")).extract(".").then(String, error => error.code));`;
    const errno = osConstants.errno[code];
    const result = await runWith({ symlinkat: errno, openat: errno }, script, dir);
    expect(result).toEqual({ stdout: `${code}\n`, stderr: "", exitCode: 0 });
  });

  it.each([
    [{ renameat: ENOSYS, renameat2: ENOSYS }, "new"],
    [{ pread64: EBADF }, "new"],
    [{ pread64: EBADF }, "old"],
    [{ pread64: 0, renameat: ENOSYS, renameat2: ENOSYS }, "old"],
    [{ pwrite64: ESPIPE }, "new"],
    [{ copy_file_range: 0, ioctl: ENOTSUP }, "old"],
  ])("takes an archive from front to back, with %j, as %s", async (failing, name) => {
    using dir = tempDir("zip-limited", { old: "old" });
    const script = `
      const archive = new Bun.Archive({ a: Buffer.alloc(${MiB + 1}, "a") }, { format: "zip" });
      const bytes = await archive.bytes();
      restrict();
      console.log((await Bun.write("${name}", archive)) === bytes.length);`;
    const result = await runWith(failing, script, dir);
    expect(result).toEqual({ stdout: "true\n", stderr: "", exitCode: 0 });
    expect(parse(readFileSync(join(String(dir), name)))[0].data.equals(Buffer.alloc(MiB + 1, "a"))).toBe(true);
    expect(listing(String(dir))).toEqual([...new Set([name, "old"])]);
  });

  it.each(["zip", "tar"])("replaces a file with a %s archive of it", async format => {
    using dir = tempDir("zip-limited", { old: "old" });
    const script = `
      restrict();
      console.log(typeof (await Bun.write("old", new Bun.Archive({ a: Bun.file("old") }, { format: "${format}" }))));`;
    const result = await runWith({ copy_file_range: 0, ioctl: ENOTSUP }, script, dir);
    expect(result).toEqual({ stdout: "number\n", stderr: "", exitCode: 0 });
    expect(await texts(new Bun.Archive(Bun.file(join(String(dir), "old"))))).toEqual({ a: "old" });
    expect(listing(String(dir))).toEqual(["old"]);
  });

  it("removes the temporary file that it cannot copy", async () => {
    using dir = tempDir("zip-limited", { old: "old" });
    const script = `
      restrict();
      console.log(await Bun.write("old", new Bun.Archive({ a: "a" }, { format: "zip" })).catch(error => error.code));`;
    const result = await runWith({ copy_file_range: EIO, sendfile: EIO, read: EIO, ioctl: ENOTSUP }, script, dir);
    expect(result).toEqual({ stdout: "EIO\n", stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "old"), "utf8")).toBe("");
    expect(listing(String(dir))).toEqual(["old"]);
  });

  it("does not pack what it has no place for", async () => {
    using dir = tempDir("zip-limited", {});
    const script = `
      restrict();
      const archive = new Bun.Archive({ a: Bun.file("missing") }, { format: "zip" });
      console.log(await Bun.write("new", archive).then(String, error => error.code));`;
    expect(await runWith({ openat: EPERM }, script, dir)).toEqual({ stdout: "EPERM\n", stderr: "", exitCode: 0 });
  });

  it("leaves nothing behind if it is something else that fails", async () => {
    using dir = tempDir("zip-limited", {});
    const script = `
      restrict();
      const archive = new Bun.Archive({ a: "a" }, { format: "zip" });
      console.log(await Bun.write("new", archive, { mode: 0o600 }).then(String, error => error.code));`;
    const result = await runWith({ fchmod: EPERM }, script, dir);
    expect(result).toEqual({ stdout: "EPERM\n", stderr: "", exitCode: 0 });
    expect(listing(String(dir))).toEqual([]);
  });

  it("does not replace a file with a part of an archive", async () => {
    const bytes = build([{ name: "a", data: noise(MiB + 1000) }]);
    using dir = tempDir("zip-limited", { in: Buffer.concat([bytes, Buffer.of(0)]), out: "old" });
    const script = `
      const archive = new Bun.Archive(Bun.file("in").slice(0, ${bytes.length}));
      restrict();
      console.log(await Bun.write("out", archive).then(String, error => error.message));
      console.log(await archive.bytes().then(String, error => error.message));`;
    const result = await runWith({ pread64: 0 }, script, dir);
    const message = "The archive became shorter while it was being read";
    expect(result).toEqual({ stdout: `${message}\n${message}\n`, stderr: "", exitCode: 0 });
    expect(readFileSync(join(String(dir), "out"), "utf8")).toBe("old");
  });
});

test.concurrent("more archives at once than there are threads", async () => {
  using dir = tempDir("zip-crowd", {});
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, text]));
  const counts = await Promise.all(
    Array.from({ length: navigator.hardwareConcurrency + 2 }, async (_, i) => {
      const bytes = await new Bun.Archive(files, zip).bytes();
      Bun.gc(false);
      return new Bun.Archive(bytes).extract(join(String(dir), `${i}`));
    }),
  );
  expect(new Set(counts)).toEqual(new Set([40]));
});

test.concurrent("a Worker that is terminated in the middle", async () => {
  using dir = tempDir("zip-worker", {
    "main.js": `
      const worker = new Worker("./worker.js");
      await new Promise(resolve => (worker.onmessage = resolve));
      worker.terminate();
      await new Promise(resolve => worker.addEventListener("close", resolve));
      console.log("closed");`,
    "worker.js": `
      const files = Object.fromEntries(Array.from({ length: 64 }, (_, i) => ["f" + i, Buffer.alloc(100_000, "x" + i)]));
      const archive = new Bun.Archive(files, { format: "zip" });
      const bytes = await archive.bytes();
      for (let i = 0; i < 4; i++) {
        archive.bytes();
        Bun.write("out" + i + ".zip", archive);
        new Bun.Archive(bytes).files();
        new Bun.Archive(bytes).extract("out" + i);
      }
      postMessage("started");`,
  });
  await using proc = Bun.spawn({ cmd: [bunExe(), "main.js"], env: bunEnv, cwd: String(dir), stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "closed\n", stderr: "", exitCode: 0 });
});
