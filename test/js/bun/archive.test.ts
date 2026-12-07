import { estimateShallowMemoryUsageOf } from "bun:jsc";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, isGlibc, isLinux, isMacOS, isRoot, isWindows, tempDir } from "harness";
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "path";

// Minimal ustar tarball builder (pathnames must be <100 bytes). `name` accepts
// a Buffer so tests can put raw, non-UTF-8 byte sequences into the name field.
// `fields` overwrites the raw 8-byte mode / 12-byte mtime fields, for values the
// octal text form cannot hold (see `base256`).
function ustarHeader(
  name: string | Buffer,
  size: number,
  typeflag: string = "0",
  fields: { mode?: Uint8Array; mtime?: Uint8Array } = {},
): Buffer {
  const nameBytes = typeof name === "string" ? Buffer.from(name) : name;
  if (nameBytes.length > 99) throw new Error("ustar name too long: " + name);
  const h = Buffer.alloc(512);
  nameBytes.copy(h, 0);
  h.write("0000644\0", 100);
  if (fields.mode) h.set(fields.mode.subarray(0, 8), 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(size.toString(8).padStart(11, "0") + "\0", 124);
  h.write("00000000000\0", 136);
  if (fields.mtime) h.set(fields.mtime.subarray(0, 12), 136);
  h.write("        ", 148);
  h.write(typeflag, 156);
  h.write("ustar\0", 257);
  h.write("00", 263);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

function ustarEntry(name: string | Buffer, data: Buffer): Buffer {
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
  return Buffer.concat([ustarHeader(name, data.length), data, pad]);
}

function ustarLink(typeflag: "1" | "2", name: string, target: string, size: number, mode?: Uint8Array): Buffer {
  if (Buffer.byteLength(target) > 99) throw new Error("ustar link name too long: " + target);
  const h = ustarHeader(name, size, typeflag, { mode });
  h.write(target, 157);
  h.write("        ", 148);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return h;
}

function ustarSymlink(name: string, target: string): Buffer {
  return ustarLink("2", name, target, 0);
}

// A hard link has no bytes behind its header, whatever `size` that states.
function ustarHardLink(name: string, target: string, size: number = 0, mode?: Uint8Array): Buffer {
  return ustarLink("1", name, target, size, mode);
}

// GNU tar base-256 ("binary") form of a numeric header field: the top bit of
// the first byte set, then `value` as big-endian two's complement in the rest.
// Writers use it when a value does not fit the field's octal digits, so a
// reader can see numbers far outside what the field normally carries.
function base256(value: bigint, width: number): Uint8Array {
  const out = new Uint8Array(width);
  for (let i = width - 1; i >= 0; i--) {
    out[i] = Number(value & 0xffn);
    value >>= 8n;
  }
  out[0] |= 0x80;
  return out;
}

function buildTarball(entries: Array<{ name: string | Buffer; data: Buffer | string }>): Uint8Array {
  const parts = entries.map(e => ustarEntry(e.name, typeof e.data === "string" ? Buffer.from(e.data) : e.data));
  parts.push(Buffer.alloc(1024));
  return new Uint8Array(Buffer.concat(parts));
}

// One POSIX.1-2001 pax member: an 'x'-typed extended-header block carrying a
// `<len> path=<name>\n` record (UTF-8 per the spec), then the file itself under
// an ASCII-safe fallback name. This is what `tar -cf` emits by default.
function paxEntry(name: string, data: Buffer | string, index: number): Buffer {
  const body = ` path=${name}\n`;
  // `<len>` is the decimal byte length of the whole record including its own
  // digits: the smallest `len` with `digits(len) + byteLength(body) === len`.
  const bodyBytes = Buffer.byteLength(body);
  let len = bodyBytes + 1;
  while (String(len).length + bodyBytes !== len) len++;
  const recordBuf = Buffer.from(`${len}${body}`);
  const recordPad = Buffer.alloc((512 - (recordBuf.length % 512)) % 512);
  const fallback = `PaxFallback${index}`;
  return Buffer.concat([
    ustarHeader(`PaxHeaders/${index}`, recordBuf.length, "x"),
    recordBuf,
    recordPad,
    ustarEntry(fallback, typeof data === "string" ? Buffer.from(data) : data),
  ]);
}

function buildPaxTarball(entries: Array<{ name: string; data: Buffer | string }>): Uint8Array {
  const parts = entries.map((e, i) => paxEntry(e.name, e.data, i));
  parts.push(Buffer.alloc(1024));
  return new Uint8Array(Buffer.concat(parts));
}

// Sparse members, as `tar --sparse` writes them. Such a member stores only its
// data chunks and a map of where they go; `realSize` is the length of the
// extracted file, so a member whose last chunk ends before `realSize` ends in
// a hole.
type SparseChunk = { offset: number; data: Buffer };

function sparseMap(realSize: number, chunks: SparseChunk[]): [number, number][] {
  const map = chunks.map(c => [c.offset, c.data.length] as [number, number]);
  const end = chunks.length ? chunks.at(-1)!.offset + chunks.at(-1)!.data.length : 0;
  // GNU tar closes the map with an empty entry at the real size.
  if (end < realSize) map.push([realSize, 0]);
  return map;
}

// Old GNU format, the `tar --sparse` default: typeflag 'S', magic "ustar  \0",
// four map entries at offset 386, the real size at 483. The size field counts
// the stored bytes only.
function oldGnuSparseEntry(name: string, realSize: number, chunks: SparseChunk[]): Buffer {
  const field = (n: number) => n.toString(8).padStart(11, "0") + "\0";
  const map = sparseMap(realSize, chunks);
  if (map.length > 4) throw new Error("the old GNU header holds four sparse entries");
  const body = Buffer.concat(chunks.map(c => c.data));
  const h = ustarHeader(name, body.length, "S");
  h.write("ustar  \0", 257, "latin1");
  map.forEach(([offset, length], i) => {
    h.write(field(offset), 386 + i * 24);
    h.write(field(length), 398 + i * 24);
  });
  h.write(field(realSize), 483);
  h.write("        ", 148);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += h[i];
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
  return Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

// PAX format 1.0, what `tar --sparse --format=posix` writes: an 'x' header
// carries the name and the real size, and the data area starts with the map as
// decimal lines, NUL-padded to a block, followed by the chunks.
function paxSparseEntry(name: string, realSize: number, chunks: SparseChunk[]): Buffer {
  const record = (key: string, value: string | number) => {
    const body = ` ${key}=${value}\n`;
    const bodyBytes = Buffer.byteLength(body);
    let len = bodyBytes + 1;
    while (String(len).length + bodyBytes !== len) len++;
    return `${len}${body}`;
  };
  const pax = Buffer.from(
    record("GNU.sparse.major", 1) +
      record("GNU.sparse.minor", 0) +
      record("GNU.sparse.name", name) +
      record("GNU.sparse.realsize", realSize),
  );
  const map = sparseMap(realSize, chunks);
  const mapText = Buffer.from(`${map.length}\n` + map.map(([offset, length]) => `${offset}\n${length}\n`).join(""));
  const mapPad = Buffer.alloc((512 - (mapText.length % 512)) % 512);
  return Buffer.concat([
    ustarHeader("PaxHeaders/sparse", pax.length, "x"),
    pax,
    Buffer.alloc((512 - (pax.length % 512)) % 512),
    ustarEntry(`GNUSparseFile.0/${name}`, Buffer.concat([mapText, mapPad, ...chunks.map(c => c.data)])),
  ]);
}

describe("Bun.Archive", () => {
  describe("new Archive()", () => {
    test("reads new.target.prototype before it looks for the realm of new.target", () => {
      const { proxy, revoke } = Proxy.revocable(function () {}, {});
      revoke();
      const keys: PropertyKey[] = [];
      const newTarget = new Proxy(proxy, {
        get(target, key) {
          keys.push(key);
        },
      });
      expect(() => Reflect.construct(Bun.Archive, [{}], newTarget)).toThrow(TypeError);
      expect(keys).toEqual(["prototype"]);
    });

    test("creates archive from object with string values", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
        "data.json": JSON.stringify({ foo: "bar" }),
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from object with Blob values", async () => {
      const archive = new Bun.Archive({
        "blob1.txt": new Blob(["Hello from Blob"]),
        "blob2.txt": new Blob(["Another Blob"]),
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from object with Uint8Array values", async () => {
      const encoder = new TextEncoder();
      const archive = new Bun.Archive({
        "bytes1.txt": encoder.encode("Hello from Uint8Array"),
        "bytes2.txt": encoder.encode("Another Uint8Array"),
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from object with ArrayBuffer values", async () => {
      const encoder = new TextEncoder();
      const archive = new Bun.Archive({
        "buffer1.txt": encoder.encode("Hello from ArrayBuffer").buffer,
        "buffer2.txt": encoder.encode("Another ArrayBuffer").buffer,
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from object with mixed value types", async () => {
      const encoder = new TextEncoder();
      const archive = new Bun.Archive({
        "string.txt": "String content",
        "blob.txt": new Blob(["Blob content"]),
        "uint8.txt": encoder.encode("Uint8Array content"),
        "buffer.txt": encoder.encode("ArrayBuffer content").buffer,
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from Blob", async () => {
      // First create an archive with some content
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });

      const blob = await sourceArchive.blob();
      expect(blob).toBeInstanceOf(Blob);

      // Create new archive from the blob
      const archive = new Bun.Archive(blob);
      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from ArrayBuffer", async () => {
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });

      const bytes = await sourceArchive.bytes();
      const buffer = bytes.buffer;

      const archive = new Bun.Archive(buffer);
      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive from Uint8Array", async () => {
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });

      const bytes = await sourceArchive.bytes();

      const archive = new Bun.Archive(bytes);
      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive with nested directory structure", async () => {
      const archive = new Bun.Archive({
        "root.txt": "Root file",
        "dir1/file1.txt": "File in dir1",
        "dir1/dir2/file2.txt": "File in dir1/dir2",
        "dir1/dir2/dir3/file3.txt": "File in dir1/dir2/dir3",
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("creates archive with empty string value", async () => {
      const archive = new Bun.Archive({
        "empty.txt": "",
      });

      expect(archive).toBeInstanceOf(Bun.Archive);
    });

    test("throws with no arguments", () => {
      expect(() => {
        // @ts-expect-error - testing runtime behavior
        new Bun.Archive();
      }).toThrow();
    });

    test("throws with invalid input type (number)", () => {
      expect(() => {
        // @ts-expect-error - testing runtime behavior
        new Bun.Archive(123);
      }).toThrow();
    });

    test("throws with invalid input type (null)", () => {
      expect(() => {
        // @ts-expect-error - testing runtime behavior
        new Bun.Archive(null);
      }).toThrow();
    });

    test("converts non-string/buffer values to strings", async () => {
      // @ts-expect-error - testing runtime behavior
      const archive = new Bun.Archive({ "file.txt": 123 }, {});
      // The archive should be created successfully - number is converted to string
      expect(archive).toBeDefined();
      const bytes = await archive.bytes();
      // Should contain "123" somewhere in the tarball (use {} to get uncompressed tar)
      expect(new TextDecoder().decode(bytes)).toContain("123");
    });
  });

  describe("archive.blob()", () => {
    test("returns a Blob", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      const blob = await archive.blob();
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(0);
    });

    test("returns consistent output for same input", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      const blob1 = await archive.blob();
      const blob2 = await archive.blob();
      expect(blob1.size).toBe(blob2.size);
    });

    test("with gzip option returns gzipped blob", async () => {
      const regularArchive = new Bun.Archive(
        {
          "hello.txt": "Hello, World!",
        },
        {}, // Empty options = no compression
      );
      const gzipArchive = new Bun.Archive(
        {
          "hello.txt": "Hello, World!",
        },
        { compress: "gzip" },
      );

      const regularBlob = await regularArchive.blob();
      const gzippedBlob = await gzipArchive.blob();

      expect(gzippedBlob).toBeInstanceOf(Blob);
      // Gzipped should be different size
      expect(gzippedBlob.size).not.toBe(regularBlob.size);
    });

    test("gzip is smaller for larger repetitive data", async () => {
      const largeContent = Buffer.alloc(13000, "Hello, World!");
      const regularArchive = new Bun.Archive(
        {
          "large.txt": largeContent,
        },
        {}, // Empty options = no compression
      );
      const gzipArchive = new Bun.Archive(
        {
          "large.txt": largeContent,
        },
        { compress: "gzip" },
      );

      const regularBlob = await regularArchive.blob();
      const gzippedBlob = await gzipArchive.blob();

      // For large repetitive data, gzip should be smaller
      expect(gzippedBlob.size).toBeLessThan(regularBlob.size);
    });

    test("gzip level affects compression ratio", async () => {
      const largeContent = await Bun.file(import.meta.path).bytes();
      const level1Archive = new Bun.Archive({ "large.txt": largeContent }, { compress: "gzip", level: 1 });
      const level12Archive = new Bun.Archive({ "large.txt": largeContent }, { compress: "gzip", level: 12 });

      const level1Blob = await level1Archive.blob();
      const level12Blob = await level12Archive.blob();

      // Level 12 should produce smaller output than level 1
      expect(level12Blob.size).toBeLessThan(level1Blob.size);
    });

    test("defaults to no compression when no options provided", async () => {
      const largeContent = Buffer.alloc(13000, "Hello, World!");

      // No options = no compression
      const defaultArchive = new Bun.Archive({
        "large.txt": largeContent,
      });

      // Explicit empty options = also no compression
      const emptyOptionsArchive = new Bun.Archive({ "large.txt": largeContent }, {});

      // Explicit gzip compression
      const compressedArchive = new Bun.Archive({ "large.txt": largeContent }, { compress: "gzip" });

      const defaultBlob = await defaultArchive.blob();
      const emptyOptionsBlob = await emptyOptionsArchive.blob();
      const compressedBlob = await compressedArchive.blob();

      // Default should match empty options (both uncompressed)
      expect(defaultBlob.size).toBe(emptyOptionsBlob.size);

      // Compressed should be smaller than uncompressed
      expect(compressedBlob.size).toBeLessThan(defaultBlob.size);
    });

    test("throws with invalid gzip level", () => {
      expect(() => {
        new Bun.Archive({ "hello.txt": "Hello, World!" }, { compress: "gzip", level: 0 });
      }).toThrow();

      expect(() => {
        new Bun.Archive({ "hello.txt": "Hello, World!" }, { compress: "gzip", level: 13 });
      }).toThrow();
    });
  });

  describe("archive.bytes()", () => {
    test("returns a Uint8Array", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      const bytes = await archive.bytes();
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBeGreaterThan(0);
    });

    test("returns consistent output for same input", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      const bytes1 = await archive.bytes();
      const bytes2 = await archive.bytes();
      expect(bytes1.length).toBe(bytes2.length);
    });

    test("with gzip option returns gzipped bytes", async () => {
      const regularArchive = new Bun.Archive(
        {
          "hello.txt": "Hello, World!",
        },
        {}, // Empty options = no compression
      );
      const gzipArchive = new Bun.Archive(
        {
          "hello.txt": "Hello, World!",
        },
        { compress: "gzip" },
      );

      const regularBytes = await regularArchive.bytes();
      const gzippedBytes = await gzipArchive.bytes();

      expect(gzippedBytes).toBeInstanceOf(Uint8Array);
      // Gzipped should be different size
      expect(gzippedBytes.length).not.toBe(regularBytes.length);
    });

    test("gzip is smaller for larger repetitive data", async () => {
      const largeContent = Buffer.alloc(13000, "Hello, World!");
      const regularArchive = new Bun.Archive(
        {
          "large.txt": largeContent,
        },
        {}, // Empty options = no compression
      );
      const gzipArchive = new Bun.Archive(
        {
          "large.txt": largeContent,
        },
        { compress: "gzip" },
      );

      const regularBytes = await regularArchive.bytes();
      const gzippedBytes = await gzipArchive.bytes();

      // For large repetitive data, gzip should be smaller
      expect(gzippedBytes.length).toBeLessThan(regularBytes.length);
    });

    test("bytes match blob content", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      const bytes = await archive.bytes();
      const blob = await archive.blob();
      const blobBytes = new Uint8Array(await blob.arrayBuffer());

      expect(bytes.length).toBe(blobBytes.length);
      for (let i = 0; i < bytes.length; i++) {
        expect(bytes[i]).toBe(blobBytes[i]);
      }
    });
  });

  describe("archive.extract()", () => {
    test("extracts to directory and returns file count", async () => {
      using dir = tempDir("archive-extract-test", {});

      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
        "subdir/nested.txt": "Nested content",
      });

      const count = await archive.extract(String(dir));
      expect(count).toBeGreaterThan(0);

      // Verify files were extracted
      const helloContent = await Bun.file(join(String(dir), "hello.txt")).text();
      expect(helloContent).toBe("Hello, World!");
    });

    test("extracts nested directory structure", async () => {
      using dir = tempDir("archive-extract-nested", {});

      const archive = new Bun.Archive({
        "root.txt": "Root file",
        "dir1/file1.txt": "File in dir1",
        "dir1/dir2/file2.txt": "File in dir1/dir2",
        "dir1/dir2/dir3/file3.txt": "File in dir1/dir2/dir3",
      });

      const count = await archive.extract(String(dir));
      expect(count).toBeGreaterThan(0);

      // Verify all files were extracted
      expect(await Bun.file(join(String(dir), "root.txt")).text()).toBe("Root file");
      expect(await Bun.file(join(String(dir), "dir1/file1.txt")).text()).toBe("File in dir1");
      expect(await Bun.file(join(String(dir), "dir1/dir2/file2.txt")).text()).toBe("File in dir1/dir2");
      expect(await Bun.file(join(String(dir), "dir1/dir2/dir3/file3.txt")).text()).toBe("File in dir1/dir2/dir3");
    });

    test("extracts binary data correctly", async () => {
      using dir = tempDir("archive-extract-binary", {});

      const binaryData = new Uint8Array([0, 1, 2, 255, 254, 253, 128, 127]);
      const archive = new Bun.Archive({
        "binary.bin": binaryData,
      });

      await archive.extract(String(dir));

      const extractedBytes = new Uint8Array(await Bun.file(join(String(dir), "binary.bin")).arrayBuffer());
      expect(extractedBytes.length).toBe(binaryData.length);
      for (let i = 0; i < binaryData.length; i++) {
        expect(extractedBytes[i]).toBe(binaryData[i]);
      }
    });

    test("extracts from archive created from blob", async () => {
      using dir = tempDir("archive-extract-from-blob", {});

      // Create original archive
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });

      // Get as blob and create new archive
      const blob = await sourceArchive.blob();
      const archive = new Bun.Archive(blob);

      const count = await archive.extract(String(dir));
      expect(count).toBeGreaterThan(0);

      const content = await Bun.file(join(String(dir), "test.txt")).text();
      expect(content).toBe("test content");
    });

    test("extracts from archive created from bytes", async () => {
      using dir = tempDir("archive-extract-from-bytes", {});

      // Create original archive
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });

      // Get as bytes and create new archive
      const bytes = await sourceArchive.bytes();
      const archive = new Bun.Archive(bytes);

      const count = await archive.extract(String(dir));
      expect(count).toBeGreaterThan(0);

      const content = await Bun.file(join(String(dir), "test.txt")).text();
      expect(content).toBe("test content");
    });

    test("throws with missing path argument", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      await expect(async () => {
        // @ts-expect-error - testing runtime behavior
        await archive.extract();
      }).toThrow();
    });

    test("throws with non-string path argument", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      await expect(async () => {
        // @ts-expect-error - testing runtime behavior
        await archive.extract(123);
      }).toThrow();
    });

    test("creates directory if it doesn't exist", async () => {
      using dir = tempDir("archive-extract-create-dir", {});
      const newDir = join(String(dir), "new-subdir", "nested");

      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      // Should create the directory and extract successfully
      const count = await archive.extract(newDir);
      expect(count).toBeGreaterThan(0);

      const content = await Bun.file(join(newDir, "hello.txt")).text();
      expect(content).toBe("Hello, World!");
    });

    test("throws when extracting to a file path instead of directory", async () => {
      using dir = tempDir("archive-extract-to-file", {
        "existing-file.txt": "I am a file",
      });

      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      // Try to extract to a file path instead of directory
      await expect(async () => {
        await archive.extract(join(String(dir), "existing-file.txt"));
      }).toThrow();
    });

    test.skipIf(!isWindows)("a drive becomes a directory", async () => {
      using dir = tempDir("archive-extract-absolute", {});

      const uniq = `bun-archive-absolute-${crypto.randomUUID()}.txt`;
      const driveEntry = `C:/${uniq}`;
      const windowsAbsPath = `C:\\${uniq}`;

      const tarball = buildTarball([
        { name: "safe.txt", data: "safe contents" },
        { name: driveEntry, data: "should not escape" },
      ]);

      try {
        const archive = new Bun.Archive(tarball);
        await archive.extract(String(dir));

        // The safe entry must still be extracted.
        expect(await Bun.file(join(String(dir), "safe.txt")).text()).toBe("safe contents");

        // The absolute entry must not land at its drive-letter target.
        expect(existsSync(windowsAbsPath)).toBe(false);

        expect(readdirSync(String(dir), { recursive: true }).sort()).toEqual(["C_", join("C_", uniq), "safe.txt"]);
      } finally {
        if (existsSync(windowsAbsPath)) {
          rmSync(windowsAbsPath, { force: true });
        }
      }
    });

    test("extracts entries whose mode field has bits above the permission bits", async () => {
      // The tar reader hands back whatever the header's mode field encoded, and a
      // base-256 field can encode far more than the 12 mode bits. Only the
      // permission bits may reach mkdirat()/openat(); the rest are dropped.
      const high = 1n << 31n;
      const tarball = Buffer.concat([
        ustarHeader("dir/", 0, "5", { mode: base256(high | 0o755n, 8) }),
        ustarHeader("dir/inner.txt", 5, "0", { mode: base256(high | 0o644n, 8) }),
        Buffer.concat([Buffer.from("inner"), Buffer.alloc(512 - 5)]),
        ustarEntry("top.txt", Buffer.from("top")),
        Buffer.alloc(1024),
      ]);

      using dir = tempDir("archive-extract-wide-mode", {
        "input.tar": tarball,
        "extract.ts": `
          const fs = require("node:fs");
          const count = await new Bun.Archive(fs.readFileSync("input.tar")).extract("out");
          console.log(JSON.stringify({
            count,
            dir: fs.statSync("out/dir").isDirectory(),
            inner: fs.readFileSync("out/dir/inner.txt", "utf8"),
            top: fs.readFileSync("out/top.txt", "utf8"),
          }));
        `,
      });

      // In a child process: the failure mode is a process abort.
      await using proc = Bun.spawn({
        cmd: [bunExe(), "extract.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({ count: 3, dir: true, inner: "inner", top: "top" });
      expect(exitCode).toBe(0);
    });

    // `bun install` skips the symlink entries of a GitHub tarball; that is an option of its own calls.
    test.skipIf(isWindows)("creates symlink entries", async () => {
      using dir = tempDir("archive-extract-symlink", {});

      const tarball = new Uint8Array(
        Buffer.concat([
          ustarEntry("index.js", Buffer.from("module.exports = 1;")),
          ustarSymlink("link.js", "index.js"),
          Buffer.alloc(1024),
        ]),
      );

      await new Bun.Archive(tarball).extract(String(dir));

      const linkPath = join(String(dir), "link.js");
      expect(lstatSync(linkPath).isSymbolicLink()).toBe(true);
      expect(readlinkSync(linkPath)).toBe("index.js");
    });

    test.each([undefined, "**"])("counts what it makes, with the glob %p", async glob => {
      using dir = tempDir("archive-extract-count", {});
      const others = ["1", "3", "4", "6"].map(type => ustarHeader("type" + type, 0, type));
      const entries = [ustarHeader("./", 0, "5"), ustarEntry("a", Buffer.of()), ...others, ustarSymlink("up", "..")];
      expect(
        await new Bun.Archive(Buffer.concat([...entries, Buffer.alloc(1024)])).extract(String(dir), { glob }),
      ).toBe(1);
      expect(readdirSync(String(dir))).toEqual(["a"]);
    });

    test.each([undefined, "**"])("a file whose name ends in a slash, with the glob %p", async glob => {
      using dir = tempDir("archive-extract-slash", {});
      const damaged = Buffer.from("12 mtime=-x\n");
      const archive = new Bun.Archive(
        Buffer.concat([
          ustarHeader("PaxHeaders/0", damaged.length, "x"),
          damaged,
          Buffer.alloc(512 - damaged.length),
          ustarEntry("a/b/", Buffer.from("x")),
          Buffer.alloc(1024),
        ]),
      );
      expect([...(await archive.files(glob)).keys()]).toEqual(["a/b/"]);
      const error = await archive.extract(String(dir), { glob }).catch(error => error);
      expect(error).toMatchObject({ code: "EISDIR", path: join("a", "b") });
      expect(await archive.extract(String(dir), { glob: "!a/**" })).toBe(0);
      expect(readdirSync(String(dir))).toEqual([]);
    });

    test("a modification time that no file system has", async () => {
      using dir = tempDir("archive-extract-time", {});
      const times = [2n ** 62n, -(2n ** 62n), 2n ** 63n - 1n];
      const entries = times.map((time, i) => ustarHeader(String(i), 0, "0", { mtime: base256(time, 12) }));
      expect(await new Bun.Archive(Buffer.concat([...entries, Buffer.alloc(1024)])).extract(String(dir))).toBe(3);
      expect(readdirSync(String(dir)).sort()).toEqual(["0", "1", "2"]);
    });

    test.each([0, 1, "false", {}])("throws for mtime: %p", async mtime => {
      using dir = tempDir("archive-extract-time", {});
      expect(() => new Bun.Archive({ a: "" }).extract(String(dir), { mtime: mtime as any })).toThrow(
        expect.objectContaining({ code: "ERR_INVALID_ARG_TYPE" }),
      );
    });

    // 4 KiB each, and as much as Deflate can make of the archive, but at least 64 MiB.
    test("has a limit for directories", async () => {
      using dir = tempDir("archive-extract-directories", {});
      const headers = Array.from({ length: 16384 + 1 }, (_, i) => ustarHeader(`${i}/`, 0, "5"));
      const extract = (count: number, padding: Buffer) => {
        // Twice, so that the size is that of the padding.
        const inner = Bun.gzipSync(Buffer.concat([...headers.slice(0, count), Buffer.alloc(1024)]), { level: 9 });
        const archive = new Bun.Archive(Buffer.concat([Bun.gzipSync(inner, { level: 9 }), padding]));
        return archive.extract(String(dir), { glob: "none" }).catch(error => error.message);
      };
      expect(await extract(16384, Buffer.of())).toBe(0);
      expect(await extract(16384 + 1, Buffer.of())).toBe("The archive has too many directories");
      expect(await extract(16384 + 1, Buffer.alloc(66_000))).toBe(0);
    });

    // `tar --acls` stores these. GNU tar and node-tar take the permissions from the header.
    describe("ACL records", () => {
      const withAcl = (acl: string, mode: string, typeflag = "0", name = "run.sh") => {
        const body = ` SCHILY.acl.access=${acl}\n`;
        let length = body.length + 1;
        while (String(length).length + body.length !== length) length++;
        const records = Buffer.from(`${length}${body}`);
        return Buffer.concat([
          ustarHeader("PaxHeaders/0", records.length, "x"),
          records,
          Buffer.alloc(512 - records.length),
          ustarHeader(name, 0, typeflag, { mode: Buffer.from(mode + "\0") }),
          Buffer.alloc(1024),
        ]);
      };

      test.skipIf(isWindows)("do not change the permissions of a file", async () => {
        using dir = tempDir("archive-acl-file", {});
        await new Bun.Archive(withAcl("user::rw-,group::r--,other::r--", "0000755")).extract(String(dir));
        expect(statSync(join(String(dir), "run.sh")).mode & 0o100).toBe(0o100);
      });

      test.skipIf(isWindows)("do not change the permissions of a directory", async () => {
        using dir = tempDir("archive-acl-dir", {});
        await new Bun.Archive(withAcl("user::---,group::---,other::---", "0000755", "5", "d/")).extract(String(dir));
        expect(statSync(join(String(dir), "d")).mode & 0o700).toBe(0o700);
      });
    });
  });

  describe("corrupted archives", () => {
    test("a damaged block between two files is skipped, and Bun.inspect counts what files() returns", async () => {
      const archive = new Bun.Archive(
        Buffer.concat([
          ustarEntry("a", Buffer.from("a")),
          Buffer.alloc(512, "junk"),
          ustarEntry("b", Buffer.from("b")),
          Buffer.alloc(1024),
        ]),
      );
      expect([...(await archive.files()).keys()]).toEqual(["a", "b"]);
      expect(Bun.inspect(archive)).toContain("files: 2");
    });

    test("throws when extracting corrupted archive data", async () => {
      // Create garbage data that's not a valid archive
      const corruptedData = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      const archive = new Bun.Archive(corruptedData);

      using dir = tempDir("archive-corrupted", {});

      await expect(async () => {
        await archive.extract(String(dir));
      }).toThrow();
    });

    test("throws when extracting truncated archive", async () => {
      // Create a valid archive then truncate it
      const validArchive = new Bun.Archive({
        "file.txt": "Hello, World!",
      });
      const bytes = await validArchive.bytes();

      // Truncate to only first 10 bytes - definitely incomplete
      const truncated = bytes.slice(0, 10);
      const archive = new Bun.Archive(truncated);

      using dir = tempDir("archive-truncated", {});

      await expect(async () => {
        await archive.extract(String(dir));
      }).toThrow();
    });

    test("throws when extracting random bytes as archive", async () => {
      // Generate random bytes
      const randomBytes = new Uint8Array(1024);
      for (let i = 0; i < randomBytes.length; i++) {
        randomBytes[i] = Math.floor(Math.random() * 256);
      }

      const archive = new Bun.Archive(randomBytes);

      using dir = tempDir("archive-random", {});

      await expect(async () => {
        await archive.extract(String(dir));
      }).toThrow();
    });

    test("handles empty archive gracefully", async () => {
      // Empty data
      const emptyData = new Uint8Array(0);
      const archive = new Bun.Archive(emptyData);

      using dir = tempDir("archive-empty", {});

      // Should either throw or return 0 files extracted
      try {
        const count = await archive.extract(String(dir));
        expect(count).toBe(0);
      } catch {
        // Throwing is also acceptable for empty/invalid data
      }
    });

    test("files() does not leak entries when readData fails mid-stream", async () => {
      // Regression test: a tarball with two valid 64KB entries followed by a third
      // entry whose header advertises 64KB but whose data is truncated. The reader
      // successfully reads the first two entries (allocating path + data for each),
      // then readData() fails on the third. The already-collected entries must be
      // freed on that error path; previously they were leaked on every call.
      //
      // Each leaked iteration costs ~128KB (2 entries × 64KB data), so 1500
      // iterations would leak ~190MB. A 64MB threshold comfortably separates
      // "fixed" (stable RSS) from "leaking".
      const code = /* ts */ `
          const rss = process.memoryUsage.rss;
          function ustarHeader(name, size) {
            const h = Buffer.alloc(512);
            h.write(name, 0, 100, "utf8");
            h.write("0000644\\0", 100);
            h.write("0000000\\0", 108);
            h.write("0000000\\0", 116);
            h.write(size.toString(8).padStart(11, "0") + "\\0", 124);
            h.write("00000000000\\0", 136);
            h.write("        ", 148);
            h.write("0", 156);
            h.write("ustar\\0", 257);
            h.write("00", 263);
            let sum = 0;
            for (let i = 0; i < 512; i++) sum += h[i];
            h.write(sum.toString(8).padStart(6, "0") + "\\0 ", 148);
            return h;
          }
          function ustarEntry(name, data) {
            const pad = Buffer.alloc((512 - (data.length % 512)) % 512);
            return Buffer.concat([ustarHeader(name, data.length), data, pad]);
          }
          const payload = Buffer.alloc(64 * 1024, "A");
          const corrupt = new Uint8Array(Buffer.concat([
            ustarEntry("file1.txt", payload),
            ustarEntry("file2.txt", payload),
            ustarHeader("file3.txt", 64 * 1024),
            Buffer.alloc(100),
          ]));
          const archive = new Bun.Archive(corrupt);

          async function once() {
            let rejected = false;
            try { await archive.files(); } catch { rejected = true; }
            if (!rejected) throw new Error("expected archive.files() to reject for truncated entry");
          }

          for (let i = 0; i < 100; i++) await once();
          Bun.gc(true);
          const before = rss();
          for (let i = 0; i < 1500; i++) await once();
          Bun.gc(true);
          const growthMB = (rss() - before) / 1024 / 1024;
          console.log("RSS growth: " + growthMB.toFixed(1) + " MB");
          if (growthMB > 64) throw new Error("leaked " + growthMB.toFixed(1) + " MB");
        `;

      await using proc = Bun.spawn({
        cmd: [bunExe(), "--smol", "-e", code],
        env: {
          ...bunEnv,
          // Under ASAN every freed allocation parks in the allocator quarantine
          // (default quarantine_size_mb=256) instead of being returned, so the
          // RSS-delta heuristic over-reports by up to the quarantine size even
          // when nothing leaks. Disable the quarantine for this measurement
          // process so the 64 MB threshold keeps separating "fixed" from
          // "leaking ~190 MB". Harmless when the binary is not ASAN-built.
          ASAN_OPTIONS: [bunEnv.ASAN_OPTIONS, "quarantine_size_mb=0"].filter(Boolean).join(":"),
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect(stderr).toBe("");
      expect(stdout).toContain("RSS growth:");
      expect(exitCode).toBe(0);
    });

    describe("every way to read a damaged archive rejects", () => {
      const member = ustarEntry("a.bin", randomBytes(300_000));
      const tar = Buffer.concat([member, ustarEntry("b.bin", randomBytes(300_000)), Buffer.alloc(1024)]);
      // Level 0 stores the bytes as they are, so only the CRC32 in the trailer can tell that one changed.
      const wrongCrc = Buffer.from(Bun.gzipSync(tar, { level: 0 }));
      wrongCrc[5000] ^= 0xff;

      test.concurrent.each([
        ["a gzip CRC32 that does not match", wrongCrc],
        ["a tar cut inside a file", tar.subarray(0, member.length + 512 + 1000)],
        ["a tar cut inside a header", tar.subarray(0, member.length + 200)],
      ])("%s", async (_, bytes) => {
        using dir = tempDir("archive-damaged", {});
        const archive = new Bun.Archive(bytes);
        const settled = (promise: Promise<unknown>) =>
          promise.then(
            () => "resolved",
            () => "rejected",
          );
        expect({
          "extract()": await settled(archive.extract(join(String(dir), "all"))),
          "extract() with a glob": await settled(archive.extract(join(String(dir), "glob"), { glob: "**" })),
          "extract() with a glob that matches nothing": await settled(
            archive.extract(join(String(dir), "none"), { glob: "nothing" }),
          ),
          "files()": await settled(archive.files()),
          "files() with a glob": await settled(archive.files("a.bin")),
        }).toEqual({
          "extract()": "rejected",
          "extract() with a glob": "rejected",
          "extract() with a glob that matches nothing": "rejected",
          "files()": "rejected",
          "files() with a glob": "rejected",
        });
      });
    });
  });

  describe("path safety", () => {
    test("a backslash in an entry name separates, and `..` behind one stays inside", async () => {
      using dir = tempDir("archive-backslash", {});
      const out = join(String(dir), "a", "b", "out");
      const archive = new Bun.Archive({ "p\\q.txt": "q", "..\\..\\up.txt": "up" });
      expect(await archive.extract(out)).toBe(2);
      expect(readdirSync(String(dir), { recursive: true }).map(String).sort()).toEqual(
        ["a", "a/b", "a/b/out", "a/b/out/p", "a/b/out/p/q.txt", "a/b/out/up.txt"].map(name => join(name)),
      );
    });

    test.skipIf(isWindows).each([
      ["\\..\\..\\up.txt", undefined],
      ["\\..\\..\\up.txt", { glob: "**" }],
      ["/../../up.txt", undefined],
      ["/../../up.txt", { glob: "**" }],
    ])("`..` behind the leading slash of %j stays inside with %j", async (name, options) => {
      using dir = tempDir("archive-leading-slash", {});
      const out = join(String(dir), "a", "b", "out");
      expect(await new Bun.Archive({ [name]: "up" }).extract(out, options)).toBe(1);
      expect(readdirSync(String(dir), { recursive: true }).map(String).sort()).toEqual([
        "a",
        "a/b",
        "a/b/out",
        "a/b/out/up.txt",
      ]);
    });

    test.skipIf(isWindows)("a character outside of ASCII and a colon is not a drive", async () => {
      using dir = tempDir("archive-colon", {});
      const archive = new Bun.Archive({ "注:説明.txt": "1", "é:/inner.txt": "2" });
      expect(await archive.extract(String(dir), { glob: "**/*.txt" })).toBe(2);
    });

    test("rejects for a tar entry whose pathname exceeds the platform path limit", async () => {
      // GNU `@LongLink` ('L') records let a tar entry carry a pathname of
      // arbitrary length, far beyond what fits in the extractor's fixed-size
      // path buffer (PATH_MAX).
      // ~40 K characters: longer than the platform path buffer everywhere,
      // including Windows where wide paths may be up to 32767 UTF-16 code units.
      const longName = Buffer.alloc(40000, "d/").toString() + "payload.txt";

      // GNU longname record: a header with typeflag 'L' whose data block holds
      // the real (overlong) pathname for the entry that follows.
      const nameBytes = Buffer.concat([Buffer.from(longName, "utf8"), Buffer.from([0])]);
      const longLink = Buffer.alloc(512);
      longLink.write("././@LongLink", 0, 100, "utf8");
      longLink.write("0000644\0", 100);
      longLink.write("0000000\0", 108);
      longLink.write("0000000\0", 116);
      longLink.write(nameBytes.length.toString(8).padStart(11, "0") + "\0", 124);
      longLink.write("00000000000\0", 136);
      longLink.write("        ", 148);
      longLink.write("L", 156);
      longLink.write("ustar\0", 257);
      longLink.write("00", 263);
      let longLinkSum = 0;
      for (let i = 0; i < 512; i++) longLinkSum += longLink[i];
      longLink.write(longLinkSum.toString(8).padStart(6, "0") + "\0 ", 148);
      const namePad = Buffer.alloc((512 - (nameBytes.length % 512)) % 512);

      const tarball = Buffer.concat([
        ustarEntry("safe.txt", Buffer.from("safe contents")),
        longLink,
        nameBytes,
        namePad,
        // The real entry header carries a truncated name; readers replace it
        // with the pathname from the preceding 'L' record.
        ustarEntry(longName.slice(0, 99), Buffer.from("overlong contents")),
        Buffer.alloc(1024),
      ]);

      using dir = tempDir("archive-overlong-path", {
        "input.tar": tarball,
        "extract.ts": `
          const fs = require("node:fs");
          const tar = fs.readFileSync("input.tar");
          fs.mkdirSync("out", { recursive: true });
          const archive = new Bun.Archive(new Uint8Array(tar));
          console.log("code:" + (await archive.extract("out").catch(error => error.code)));
          console.log("safe:" + fs.readFileSync("out/safe.txt", "utf8"));
        `,
      });

      // Run extraction in a child process: the failure mode being guarded
      // against is a hard process abort, which would otherwise take down the
      // test runner itself.
      await using proc = Bun.spawn({
        cmd: [bunExe(), "extract.ts"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stdout).toBe("code:ENAMETOOLONG\nsafe:safe contents\n");
      expect(stderr).toBe("");
      expect(exitCode).toBe(0);
    });

    test("normalizes paths with redundant separators", async () => {
      const archive = new Bun.Archive({
        "dir//subdir///file.txt": "content",
      });

      using dir = tempDir("archive-path-normalize", {});
      await archive.extract(String(dir));

      // The file should be extracted with normalized path
      const content = await Bun.file(join(String(dir), "dir/subdir/file.txt")).text();
      expect(content).toBe("content");
    });

    test("handles paths with dots correctly", async () => {
      const archive = new Bun.Archive({
        "dir/./file.txt": "content1",
        "dir/subdir/../file2.txt": "content2",
      });

      using dir = tempDir("archive-path-dots", {});
      await archive.extract(String(dir));

      // Paths should be normalized
      expect(await Bun.file(join(String(dir), "dir/file.txt")).text()).toBe("content1");
      expect(await Bun.file(join(String(dir), "dir/file2.txt")).text()).toBe("content2");
    });

    test("handles very long filenames", async () => {
      // Create a filename that's quite long but within reasonable limits
      const longName = "a".repeat(200) + ".txt";
      const archive = new Bun.Archive({
        [longName]: "content",
      });

      using dir = tempDir("archive-long-name", {});

      // Should either work or throw, but not crash
      try {
        await archive.extract(String(dir));
        const content = await Bun.file(join(String(dir), longName)).text();
        expect(content).toBe("content");
      } catch {
        // Some filesystems don't support very long names - that's ok
      }
    });

    test("handles deeply nested paths", async () => {
      // Create a deeply nested path
      const deepPath = Array(50).fill("dir").join("/") + "/file.txt";
      const archive = new Bun.Archive({
        [deepPath]: "deep content",
      });

      using dir = tempDir("archive-deep-path", {});

      // Should either work or throw, but not crash
      try {
        await archive.extract(String(dir));
        const content = await Bun.file(join(String(dir), deepPath)).text();
        expect(content).toBe("deep content");
      } catch {
        // Very deep paths might fail on some systems - that's acceptable
      }
    });

    test("directory entries with path traversal components cannot escape extraction root", async () => {
      // Manually craft a tar archive containing directory entries with "../" traversal
      // components in their pathnames. This tests that the extraction code uses the
      // normalized path (which strips "..") rather than the raw pathname from the tarball.
      function createTarHeader(
        name: string,
        size: number,
        type: "0" | "5", // 0=file, 5=directory
      ): Uint8Array {
        const header = new Uint8Array(512);
        const enc = new TextEncoder();
        header.set(enc.encode(name).slice(0, 100), 0);
        header.set(enc.encode(type === "5" ? "0000755 " : "0000644 "), 100);
        header.set(enc.encode("0000000 "), 108);
        header.set(enc.encode("0000000 "), 116);
        header.set(enc.encode(size.toString(8).padStart(11, "0") + " "), 124);
        const mtime = Math.floor(Date.now() / 1000)
          .toString(8)
          .padStart(11, "0");
        header.set(enc.encode(mtime + " "), 136);
        header.set(enc.encode("        "), 148); // checksum placeholder
        header[156] = type.charCodeAt(0);
        header.set(enc.encode("ustar"), 257);
        header[262] = 0;
        header.set(enc.encode("00"), 263);
        let checksum = 0;
        for (let i = 0; i < 512; i++) checksum += header[i];
        header.set(enc.encode(checksum.toString(8).padStart(6, "0") + "\0 "), 148);
        return header;
      }

      const blocks: Uint8Array[] = [];
      const enc = new TextEncoder();

      // A legitimate directory
      blocks.push(createTarHeader("safe_dir/", 0, "5"));
      // A directory entry with traversal: "safe_dir/../../escaped_dir/"
      // After normalization this becomes "escaped_dir" (safe),
      // but the raw pathname resolves ".." via the kernel in mkdirat.
      blocks.push(createTarHeader("safe_dir/../../escaped_dir/", 0, "5"));
      // A normal file
      const content = enc.encode("hello");
      blocks.push(createTarHeader("safe_dir/file.txt", content.length, "0"));
      blocks.push(content);
      const pad = 512 - (content.length % 512);
      if (pad < 512) blocks.push(new Uint8Array(pad));
      // End-of-archive markers
      blocks.push(new Uint8Array(1024));

      const totalLen = blocks.reduce((s, b) => s + b.length, 0);
      const tarball = new Uint8Array(totalLen);
      let offset = 0;
      for (const b of blocks) {
        tarball.set(b, offset);
        offset += b.length;
      }

      // Create a parent directory so we can check if "escaped_dir" appears outside extractDir
      using parentDir = tempDir("archive-traversal-parent", {});
      const extractPath = join(String(parentDir), "extract");
      const { mkdirSync, existsSync } = require("fs");
      mkdirSync(extractPath, { recursive: true });

      const archive = new Bun.Archive(tarball);
      await archive.extract(extractPath);

      // The "escaped_dir" should NOT exist in the parent directory (outside extraction root)
      const escapedOutside = join(String(parentDir), "escaped_dir");
      expect(existsSync(escapedOutside)).toBe(false);

      // The "safe_dir" should exist inside the extraction directory
      expect(existsSync(join(extractPath, "safe_dir"))).toBe(true);
      // The normalized "escaped_dir" may or may not exist inside extractPath
      // (depending on whether normalization keeps it), but it must NOT be outside
    });

    // Where a path leads depends on the symlinks already on disk, whether the
    // user made them or an earlier archive did. Windows still follows the ones
    // a user made, and no archive makes one there.
    describe.skipIf(isWindows)("symlinks in the destination", () => {
      const file = (name: string) => ustarEntry(name, Buffer.from("from the archive"));
      const directory = (name: string) => ustarHeader(name + "/", 0, "5");
      type Case = {
        /** `[path, target]`, made in the destination before anything is extracted. `$` is the directory it is in. */
        links?: [string, string][];
        /** Extracted one after the other. */
        archives: Buffer[][];
      };
      /** What each `extract()` resolves to, or the message it rejects with, after its `code` and `path` if it has them. */
      type Expected = { results: (number | string)[] };
      const refused = (path: string) =>
        `EXDEV ${path}: A symlink in the destination is absolute or leads outside of it`;
      const leaving: Record<string, Case & Expected> = {
        "a file through a symlink": {
          links: [["out", "../outside"]],
          archives: [[file("out/new.txt")]],
          results: [refused("out/new.txt")],
        },
        "a file through an absolute symlink": {
          links: [["out", "$/outside"]],
          archives: [[file("out/new.txt")]],
          results: [refused("out/new.txt")],
        },
        "a file and its parents through a symlink": {
          links: [["out", "../outside"]],
          archives: [[file("out/a/b/new.txt")]],
          results: [refused("out/a/b/new.txt")],
        },
        "a hard link through a symlink": {
          links: [["out", "../outside"]],
          archives: [[file("a"), ustarHardLink("out/new.txt", "a")]],
          results: [refused("out/new.txt")],
        },
        "a hard link through a symlink below a directory": {
          links: [["deep/er/out", "../../../outside"]],
          archives: [[file("a"), ustarHardLink("deep/er/out/new.txt", "a")]],
          results: [refused("deep/er/out/new.txt")],
        },
        "a hard link to nothing through a symlink": {
          links: [["out", "../outside"]],
          archives: [[file("a"), ustarHardLink("out/new.txt", "nothing")]],
          results: [1],
        },
        "a hard link to a file through a symlink": {
          links: [["out", "../outside"]],
          archives: [[file("a"), ustarHardLink("new.txt", "out/victim.txt"), ustarHardLink("again", "a")]],
          results: [2],
        },
        "a hard link to a file through the symlink of an earlier archive": {
          archives: [[ustarSymlink("out", "../outside")], [ustarHardLink("new.txt", "out/victim.txt")]],
          results: [0, 0],
        },
        "a file through a symlink below a directory": {
          links: [["deep/er/out", "../../../outside"]],
          archives: [[file("deep/er/out/new.txt")]],
          results: [refused("deep/er/out/new.txt")],
        },
        "a file through a symlink that comes back": {
          links: [["back", "../dest/real"]],
          archives: [[directory("real"), file("back/new.txt")]],
          results: [refused("back/new.txt")],
        },
        "a file through a symlink that goes down first": {
          links: [
            ["deep/er/unused", "unused"],
            ["deep/out", "er/../../../outside"],
          ],
          archives: [[file("deep/out/new.txt")]],
          results: [refused("deep/out/new.txt")],
        },
        "a file through a symlink through a symlink": {
          links: [
            ["a/up", ".."],
            ["out", "a/up/../outside"],
          ],
          archives: [[file("out/new.txt")]],
          results: [refused("out/new.txt")],
        },
        "a file over a symlink": {
          links: [["victim.txt", "../outside/victim.txt"]],
          archives: [[file("victim.txt")]],
          results: [1],
        },
        "a file over a dangling symlink": {
          links: [["new.txt", "../outside/new.txt"]],
          archives: [[file("new.txt")]],
          results: [1],
        },
        "a directory through a symlink": {
          links: [["out", "../outside"]],
          archives: [[directory("out/new")]],
          results: [refused("out/new")],
        },
        "a directory and its parents through a symlink": {
          links: [["out", "../outside"]],
          archives: [[directory("out/a/b/new")]],
          results: [refused("out/a/b/new")],
        },
        "a symlink through a symlink": {
          links: [["out", "../outside"]],
          archives: [[ustarSymlink("out/new", "victim.txt")]],
          results: [0],
        },
        // Each target stays inside going by the path of its symlink. The second
        // symlink is not where its path says: `a/up` is the destination, so
        // its `..` is the directory above.
        "a symlink through the symlink of an earlier archive": {
          archives: [[ustarSymlink("a/up", "..")], [ustarSymlink("a/up/esc", "..")], [file("esc/new.txt")]],
          results: [1, 0, 1],
        },
        // macOS follows the last name of a path that ends in a slash, which the name of a directory entry does.
        "a directory over a dangling symlink": {
          links: [["new", "../outside/new"]],
          archives: [[directory("new")]],
          results: [refused("new")],
        },
        "a directory over a dangling symlink below a directory": {
          links: [["deep/new", "../../outside/new"]],
          archives: [[directory("deep/new")]],
          results: [refused("deep/new")],
        },
        "a symlink whose name ends in a slash over a dangling symlink": {
          links: [["new", "../outside/new"]],
          archives: [[ustarSymlink("new/", "victim.txt")]],
          results: [1],
        },
        "a symlink whose name ends in a slash over the symlink of an earlier archive": {
          archives: [[ustarSymlink("a/l", "../b")], [ustarSymlink("a/l/", "..")], [file("b/new.txt")]],
          results: [1, 1, 1],
        },
        "a symlink whose name ends in a slash": {
          archives: [[ustarSymlink("a/l/", "../..")], [file("a/l/new.txt")]],
          results: [0, 1],
        },
      };

      function tree(root: string, prefix = "", out: Record<string, string> = {}): Record<string, string> {
        for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
          const path = join(prefix, entry.name);
          if (entry.isSymbolicLink()) out[path] = "-> " + readlinkSync(join(root, path));
          else if (!entry.isDirectory()) out[path] = readFileSync(join(root, path), "utf8");
          else tree(root, path, Object.assign(out, { [path]: "directory" }));
        }
        return out;
      }

      const fixture = {
        "extract-fixture.ts": `
          import { readFileSync } from "node:fs";
          process.umask(0o002);
          const { options, cases } = JSON.parse(readFileSync("cases.json", "utf8"));
          const results = {};
          for (const { name, dest, archives } of cases) {
            results[name] = [];
            for (const path of archives) {
              results[name].push(
                await new Bun.Archive(readFileSync(path))
                  .extract(dest, options)
                  .catch(e => (e.code ? e.code + " " + e.path + ": " : "") + e.message),
              );
            }
          }
          console.log(JSON.stringify(results));
        `,
      };

      /** `dir` is a `tempDir` of `fixture`. Case number `i` is extracted to `i/dest`, next to `i/outside`. */
      async function extractAll(
        dir: string,
        cases: Record<string, Case>,
        mode: "plain" | "glob",
        env: Record<string, string>,
      ) {
        const list = Object.entries(cases).map(([name, { links = [], archives }], i) => {
          const root = join(dir, String(i));
          mkdirSync(join(root, "dest"), { recursive: true });
          mkdirSync(join(root, "outside"));
          writeFileSync(join(root, "outside", "victim.txt"), "original");
          for (const [path, target] of links) {
            mkdirSync(dirname(join(root, "dest", path)), { recursive: true });
            symlinkSync(target.replace("$", root), join(root, "dest", path));
          }
          return {
            name,
            root,
            dest: join(root, "dest"),
            archives: archives.map((entries, j) => {
              writeFileSync(join(root, `${j}.tar`), Buffer.concat([...entries, Buffer.alloc(1024)]));
              return join(root, `${j}.tar`);
            }),
          };
        });
        writeFileSync(
          join(dir, "cases.json"),
          JSON.stringify({ options: mode === "glob" ? { glob: "**" } : undefined, cases: list }),
        );
        await using proc = Bun.spawn({
          cmd: [bunExe(), "extract-fixture.ts"],
          env: { ...bunEnv, ...env },
          cwd: dir,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout: stdout.slice(0, 1), stderr, exitCode }).toEqual({ stdout: "{", stderr: "", exitCode: 0 });
        return { list, results: JSON.parse(stdout) as Record<string, (number | string)[]> };
      }

      /** `count` symlinks, each to the next, and the last to `real`. */
      const chain = (count: number): [string, string][] =>
        Array.from({ length: count }, (_, i) => [`link${i}`, i + 1 < count ? `link${i + 1}` : "real"]);

      describe.each([
        ["by default", {}],
        ["when the kernel is not asked", { BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH: "1" }],
      ] as const)("%s", (_, env) => {
        test.concurrent.each(["plain", "glob"] as const)("nothing is written outside of it (%s)", async mode => {
          using dir = tempDir("archive-symlinks", fixture);
          const { list, results } = await extractAll(String(dir), leaving, mode, env);
          const untouched = { "victim.txt": "original" };
          expect(
            Object.fromEntries(
              list.map(({ name, root, archives }) => [
                name,
                {
                  results: results[name],
                  outside: tree(join(root, "outside")),
                  siblings: readdirSync(root).length - archives.length,
                },
              ]),
            ),
          ).toEqual(
            Object.fromEntries(
              Object.entries(leaving).map(([name, expected]) => [
                name,
                { results: expected.results, outside: untouched, siblings: 2 },
              ]),
            ),
          );
        });

        test.concurrent.each(["plain", "glob"] as const)("one that stays inside (%s)", async mode => {
          using dir = tempDir("archive-symlinks", fixture);
          const loop = (path: string) => `ELOOP ${path}: ELOOP: too many symbolic links encountered, open`;
          /** Without a `message`, it is followed. */
          const cases: Record<string, Case & { message?: string }> = {
            "file": {
              links: [["alias", "real"]],
              archives: [[directory("real"), file("alias/new.txt")]],
            },
            "up": {
              links: [["a/up", ".."]],
              archives: [[directory("real"), file("a/up/real/new.txt")]],
            },
            "down and up": {
              links: [["a/b/alias", "../b/./../../real//"]],
              archives: [[directory("real"), file("a/b/alias/new.txt")]],
            },
            // macOS follows 32 for one path and Linux 40.
            "30 of them": {
              links: chain(30),
              archives: [[directory("real"), file("link0/new.txt")]],
            },
            "41 of them": {
              message: loop("link0/new.txt"),
              links: chain(41),
              archives: [[directory("real"), file("link0/new.txt")]],
            },
            "to itself": {
              message: loop("alias/new.txt"),
              links: [["alias", "alias"]],
              archives: [[directory("real"), file("alias/new.txt")]],
            },
            // The kernels refuse every absolute one.
            "absolute": {
              message: refused("alias/new.txt"),
              links: [["alias", "$/dest/real"]],
              archives: [[directory("real"), file("alias/new.txt")]],
            },
          };
          const { list, results } = await extractAll(String(dir), cases, mode, env);
          const before = (root: string, links: [string, string][]) =>
            Object.fromEntries(
              links.flatMap(([path, target]) => {
                const names = path.split("/");
                const parents = names.slice(1).map((_, i) => [join(...names.slice(0, i + 1)), "directory"]);
                return [...parents, [join(...names), "-> " + target.replace("$", root)]];
              }),
            );
          expect(
            Object.fromEntries(list.map(({ name, dest }) => [name, { results: results[name], tree: tree(dest) }])),
          ).toEqual(
            Object.fromEntries(
              list.map(({ name, root }) => [
                name,
                {
                  results: [cases[name].message ?? 2],
                  tree: {
                    ...before(root, cases[name].links!),
                    "real": "directory",
                    ...(!cases[name].message && { [join("real", "new.txt")]: "from the archive" }),
                  },
                },
              ]),
            ),
          );
        });

        // Below a symlink, a symlink entry is not where its path says. Its target is judged from where it is.
        test.concurrent.each(["plain", "glob"] as const)(
          "a symlink entry below one that stays inside (%s)",
          async mode => {
            using dir = tempDir("archive-symlinks", fixture);
            /** What is in the destination afterwards, besides `links`. */
            const cases: Record<string, Case & { result: number; tree: Record<string, string> }> = {
              "to a name beside it": {
                links: [["alias", "real"]],
                archives: [[directory("real"), ustarSymlink("alias/link", "new.txt")]],
                result: 2,
                tree: { "real": "directory", "real/link": "-> new.txt" },
              },
              "in directories that are not there yet": {
                links: [["alias", "real"]],
                archives: [[directory("real"), ustarSymlink("alias/a/b/link", "new.txt")]],
                result: 2,
                tree: {
                  "real": "directory",
                  "real/a": "directory",
                  "real/a/b": "directory",
                  "real/a/b/link": "-> new.txt",
                },
              },
              "to the directory above, which is inside": {
                links: [["alias", "real/deep"]],
                archives: [[directory("real"), directory("real/deep"), ustarSymlink("alias/link", "../new.txt")]],
                result: 3,
                tree: { "real": "directory", "real/deep": "directory", "real/deep/link": "-> ../new.txt" },
              },
              "to the directory above, which is outside": {
                links: [["a/up", ".."]],
                archives: [[ustarSymlink("a/up/link", "..")]],
                result: 0,
                tree: { "a": "directory" },
              },
            };
            const { list, results } = await extractAll(String(dir), cases, mode, env);
            expect(
              Object.fromEntries(list.map(({ name, dest }) => [name, { results: results[name], tree: tree(dest) }])),
            ).toEqual(
              Object.fromEntries(
                list.map(({ name }) => [
                  name,
                  {
                    results: [cases[name].result],
                    tree: {
                      ...cases[name].tree,
                      ...Object.fromEntries(cases[name].links!.map(([path, target]) => [path, "-> " + target])),
                    },
                  },
                ]),
              ),
            );
          },
        );

        test.concurrent.each(["plain", "glob"] as const)("one that goes back and forth 400 times (%s)", async mode => {
          using dir = tempDir("archive-symlinks", fixture);
          const deep = Buffer.alloc(80, "d/").toString();
          const backAndForth = Buffer.alloc(200 * 5, "x/../").toString();
          const { list, results } = await extractAll(
            String(dir),
            {
              "long": {
                links: [
                  [deep + "first", backAndForth + "second"],
                  [deep + "second", backAndForth + "real"],
                ],
                archives: [[directory(deep + "x"), directory(deep + "real"), file(deep + "first/new")]],
              },
            },
            mode,
            env,
          );
          expect({ results, written: existsSync(join(list[0].dest, deep, "real", "new")) }).toEqual({
            results: { long: [3] },
            written: true,
          });
        });

        test.concurrent.each(["plain", "glob"] as const)("only so many names are looked up (%s)", async mode => {
          using dir = tempDir("archive-symlinks", fixture);
          const deep = Buffer.alloc(200, "d/").toString();
          const targets = {
            "stays": Buffer.alloc(900, "./").toString(),
            "goes around": Buffer.alloc(180 * 5, "../d/").toString(),
          };
          const cases = Object.entries(targets).map(([name, way]): [string, Case] => [
            name,
            {
              links: [
                ["start", deep + "link0"],
                [deep + "real/unused", "unused"],
                ...chain(8).map(([from, to]): [string, string] => [deep + from, way + to]),
              ],
              archives: [[ustarSymlink("start/new", "x")]],
            },
          ]);
          const { results } = await extractAll(String(dir), Object.fromEntries(cases), mode, env);
          expect(results).toEqual({ "stays": [1], "goes around": [0] });
        });

        test.concurrent.each(["plain", "glob"] as const)(
          "a symlink whose name ends in a slash is made without it (%s)",
          async mode => {
            using dir = tempDir("archive-symlinks", fixture);
            const { list, results } = await extractAll(
              String(dir),
              { "slash": { archives: [[ustarSymlink("a/l/", "b")]] } },
              mode,
              env,
            );
            expect({ results, dest: tree(list[0].dest) }).toEqual({
              results: { slash: [1] },
              dest: { "a": "directory", [join("a", "l")]: "-> b" },
            });
          },
        );

        test.concurrent.each(["plain", "glob"] as const)(
          "directories that no entry names get what the umask leaves (%s)",
          async mode => {
            using dir = tempDir("archive-symlinks", fixture);
            const { list } = await extractAll(
              String(dir),
              { "implied": { archives: [[file("a/b/new.txt"), ustarSymlink("c/d/link", "new.txt")]] } },
              mode,
              env,
            );
            const paths = ["a", "a/b", "c", "c/d"];
            expect(paths.map(path => (statSync(join(list[0].dest, path)).mode & 0o7777).toString(8))).toEqual(
              paths.map(() => "775"),
            );
          },
        );

        // Only its search permission is needed to create something in a directory. Root needs no permission, so it shows nothing there.
        (isRoot ? test.skip : test.concurrent).each(["plain", "glob"] as const)(
          "in a directory that cannot be listed (%s)",
          async mode => {
            using dir = tempDir("archive-symlinks", fixture);
            const unlisted = join(String(dir), "0", "dest", "d");
            using _ = { [Symbol.dispose]: () => existsSync(unlisted) && chmodSync(unlisted, 0o700) };
            mkdirSync(unlisted, { recursive: true });
            chmodSync(unlisted, 0o300);
            const { list, results } = await extractAll(
              String(dir),
              {
                "unlisted": {
                  archives: [
                    [
                      ustarHeader("d/", 0, "5", { mode: Buffer.from("0000300\0") }),
                      directory("d/e"),
                      file("d/e/new.txt"),
                      ustarSymlink("d/link", "e"),
                    ],
                  ],
                },
              },
              mode,
              env,
            );
            const permissions = statSync(unlisted).mode & 0o777;
            chmodSync(unlisted, 0o700);
            expect({ permissions, results, tree: tree(list[0].dest) }).toEqual({
              permissions: 0o300,
              results: { unlisted: [4] },
              tree: {
                "d": "directory",
                [join("d", "e")]: "directory",
                [join("d", "e", "new.txt")]: "from the archive",
                [join("d", "link")]: "-> e",
              },
            });
          },
        );
      });
    });
  });

  describe("Archive.write()", () => {
    test("writes archive to file", async () => {
      using dir = tempDir("archive-write-test", {});
      const archivePath = join(String(dir), "test.tar");

      await Bun.Archive.write(archivePath, {
        "hello.txt": "Hello, World!",
        "data.json": JSON.stringify({ foo: "bar" }),
      });

      // Verify file exists
      const file = Bun.file(archivePath);
      expect(await file.exists()).toBe(true);
      expect(file.size).toBeGreaterThan(0);
    });

    test("writes gzipped archive to file", async () => {
      using dir = tempDir("archive-write-gzip-test", {});
      const archivePath = join(String(dir), "test.tar.gz");
      const largeContent = Buffer.alloc(1300, "Hello, World!");

      await Bun.Archive.write(
        archivePath,
        new Bun.Archive(
          {
            "hello.txt": largeContent,
          },
          { compress: "gzip" },
        ),
      );

      // Verify file exists and is smaller than uncompressed
      const file = Bun.file(archivePath);
      expect(await file.exists()).toBe(true);

      // Compare with uncompressed (no options = no compression)
      const uncompressedPath = join(String(dir), "test.tar");
      await Bun.Archive.write(
        uncompressedPath,
        new Bun.Archive(
          {
            "hello.txt": largeContent,
          },
          {}, // Empty options = no compression
        ),
      );

      expect(file.size).toBeLessThan(Bun.file(uncompressedPath).size);
    });

    test("writes archive from Blob", async () => {
      using dir = tempDir("archive-write-blob-test", {});
      const archivePath = join(String(dir), "test.tar");

      // Create archive and get blob
      const sourceArchive = new Bun.Archive({
        "test.txt": "test content",
      });
      const blob = await sourceArchive.blob();

      // Write blob to file
      await Bun.Archive.write(archivePath, blob);

      // Verify file exists
      const file = Bun.file(archivePath);
      expect(await file.exists()).toBe(true);
    });

    test("written archive can be extracted", async () => {
      using dir = tempDir("archive-write-extract-test", {});
      const archivePath = join(String(dir), "test.tar");
      const extractDir = join(String(dir), "extracted");

      // Write archive
      await Bun.Archive.write(archivePath, {
        "hello.txt": "Hello from write!",
        "subdir/nested.txt": "Nested content from write",
      });

      // Extract it
      const blob = await Bun.file(archivePath).bytes();
      const archive = new Bun.Archive(blob);
      require("fs").mkdirSync(extractDir, { recursive: true });
      const count = await archive.extract(extractDir);
      expect(count).toBeGreaterThan(0);

      // Verify contents
      expect(await Bun.file(join(extractDir, "hello.txt")).text()).toBe("Hello from write!");
      expect(await Bun.file(join(extractDir, "subdir/nested.txt")).text()).toBe("Nested content from write");
    });

    test("throws with missing arguments", async () => {
      await expect(async () => {
        // @ts-expect-error - testing runtime behavior
        await Bun.Archive.write();
      }).toThrow();
    });

    test("throws with only path argument", async () => {
      await expect(async () => {
        // @ts-expect-error - testing runtime behavior
        await Bun.Archive.write("/tmp/test.tar");
      }).toThrow();
    });

    test("throws with invalid gzip option", async () => {
      using dir = tempDir("archive-write-invalid-gzip", {});
      const archivePath = join(String(dir), "test.tar");

      await expect(async () => {
        await Bun.Archive.write(
          archivePath,
          new Bun.Archive({ "file.txt": "content" }, { compress: "gzip", level: 0 }),
        );
      }).toThrow();

      await expect(async () => {
        await Bun.Archive.write(
          archivePath,
          new Bun.Archive({ "file.txt": "content" }, { compress: "gzip", level: 13 }),
        );
      }).toThrow();
    });
  });

  describe("GC safety", () => {
    test("archive remains valid after GC", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
      });

      // Force GC
      Bun.gc(true);

      // Archive should still work
      const blob = await archive.blob();
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(0);
    });

    test("archive with many entries survives GC", async () => {
      const entries: Record<string, string> = {};
      for (let i = 0; i < 100; i++) {
        entries[`file${i}.txt`] = `Content for file ${i}`;
      }

      const archive = new Bun.Archive(entries);

      // Force GC multiple times
      Bun.gc(true);
      Bun.gc(true);
      Bun.gc(true);

      // Archive should still work
      const bytes = await archive.bytes();
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBeGreaterThan(0);
    });

    test("original data mutation doesn't affect archive", async () => {
      const data = new Uint8Array([1, 2, 3, 4, 5]);
      const archive = new Bun.Archive({
        "data.bin": data,
      });

      // Mutate original data
      data[0] = 255;
      data[1] = 255;

      // Force GC
      Bun.gc(true);

      // Extract and verify original data is preserved
      using dir = tempDir("archive-gc-mutation", {});
      await archive.extract(String(dir));

      const extractedBytes = new Uint8Array(await Bun.file(join(String(dir), "data.bin")).arrayBuffer());
      expect(extractedBytes[0]).toBe(1); // Original value, not mutated
      expect(extractedBytes[1]).toBe(2); // Original value, not mutated
    });

    test("blob source mutation doesn't affect archive", async () => {
      const original = new Uint8Array([1, 2, 3, 4, 5]);
      const blob = new Blob([original]);
      const sourceArchive = new Bun.Archive({
        "data.bin": blob,
      });

      const archiveBlob = await sourceArchive.blob();
      const archive = new Bun.Archive(archiveBlob);

      // Force GC
      Bun.gc(true);

      // Mutate original
      original[0] = 255;

      // Extract and verify
      using dir = tempDir("archive-gc-blob-mutation", {});
      await archive.extract(String(dir));

      const extractedBytes = new Uint8Array(await Bun.file(join(String(dir), "data.bin")).arrayBuffer());
      expect(extractedBytes[0]).toBe(1); // Original value
    });

    test("async operations work even if archive is not referenced", async () => {
      // This tests that tasks copy data instead of holding Archive reference
      // If the implementation held a reference to Archive, GC could finalize it
      // and cause use-after-free

      using dir = tempDir("archive-gc-no-ref", {});

      // Create promise without keeping archive reference
      const promise = new Bun.Archive({
        "test.txt": "Hello from GC test!",
      }).extract(String(dir));

      // Force aggressive GC - the archive object is now unreferenced
      Bun.gc(true);
      Bun.gc(true);

      // The promise should still resolve correctly
      const count = await promise;
      expect(count).toBeGreaterThan(0);

      // Verify the file was extracted correctly
      const content = await Bun.file(join(String(dir), "test.txt")).text();
      expect(content).toBe("Hello from GC test!");
    });

    test("blob() works even if archive is not referenced", async () => {
      // Get blob promise without keeping archive reference
      const promise = new Bun.Archive({
        "file.txt": "Blob GC test content",
      }).blob();

      // Force aggressive GC
      Bun.gc(true);
      Bun.gc(true);

      const blob = await promise;
      expect(blob).toBeInstanceOf(Blob);
      expect(blob.size).toBeGreaterThan(0);
    });

    test("bytes() works even if archive is not referenced", async () => {
      // Get bytes promise without keeping archive reference
      const promise = new Bun.Archive({
        "file.txt": "Bytes GC test content",
      }).bytes();

      // Force aggressive GC
      Bun.gc(true);
      Bun.gc(true);

      const bytes = await promise;
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBeGreaterThan(0);
    });
  });

  describe("large archives", () => {
    test("handles large file content", async () => {
      const largeContent = Buffer.alloc(1024 * 1024, "x"); // 1MB
      const archive = new Bun.Archive({
        "large.txt": largeContent,
      });

      using dir = tempDir("archive-large", {});
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "large.txt")).arrayBuffer();
      expect(extracted.byteLength).toBe(largeContent.length);
    });

    test("handles many files", async () => {
      const entries: Record<string, string> = {};
      for (let i = 0; i < 500; i++) {
        entries[`file${i.toString().padStart(4, "0")}.txt`] = `Content ${i}`;
      }

      const archive = new Bun.Archive(entries);

      using dir = tempDir("archive-many-files", {});
      const count = await archive.extract(String(dir));
      expect(count).toBeGreaterThanOrEqual(500);
    });
  });

  describe("special characters", () => {
    test("handles filenames with spaces", async () => {
      const archive = new Bun.Archive({
        "file with spaces.txt": "content",
      });

      using dir = tempDir("archive-spaces", {});
      await archive.extract(String(dir));

      const content = await Bun.file(join(String(dir), "file with spaces.txt")).text();
      expect(content).toBe("content");
    });

    test("handles special characters in filenames", async () => {
      // Note: Some unicode characters may not be supported by all tar formats
      // Using ASCII-only special characters
      const archive = new Bun.Archive({
        "file-with-dash.txt": "content1",
        "file_with_underscore.txt": "content2",
        "file.with.dots.txt": "content3",
      });

      using dir = tempDir("archive-special-chars", {});
      await archive.extract(String(dir));

      expect(await Bun.file(join(String(dir), "file-with-dash.txt")).text()).toBe("content1");
      expect(await Bun.file(join(String(dir), "file_with_underscore.txt")).text()).toBe("content2");
      expect(await Bun.file(join(String(dir), "file.with.dots.txt")).text()).toBe("content3");
    });

    test("handles unicode content", async () => {
      const archive = new Bun.Archive({
        "unicode.txt": "Hello, 世界! Привет! Γειά σου!",
      });

      using dir = tempDir("archive-unicode-content", {});
      await archive.extract(String(dir));

      const content = await Bun.file(join(String(dir), "unicode.txt")).text();
      expect(content).toBe("Hello, 世界! Привет! Γειά σου!");
    });

    test("round-trips non-ASCII entry names through bytes(), files(), and extract()", async () => {
      const entries: Record<string, string> = {
        "日本.txt": "nihon",
        "café.txt": "cafe",
        "emoji-😀/nested-ü.txt": "nested",
        "ascii.txt": "plain",
      };

      const bytes = await new Bun.Archive(entries).bytes();
      // The writer must carry the literal UTF-8 name in a pax `path=` record,
      // which is what external readers (GNU/BSD tar, node-tar) key on.
      expect(Buffer.from(bytes).includes(Buffer.from("path=日本.txt\n"))).toBe(true);
      expect(Buffer.from(bytes).includes(Buffer.from("path=emoji-😀/nested-ü.txt\n"))).toBe(true);

      const files = await new Bun.Archive(bytes).files();
      expect([...files.keys()].sort()).toEqual(Object.keys(entries).sort());
      for (const [name, content] of Object.entries(entries)) {
        expect(await files.get(name)!.text()).toBe(content);
      }

      using dir = tempDir("archive-nonascii-roundtrip", {});
      expect(await new Bun.Archive(bytes).extract(String(dir))).toBe(4);
      for (const [name, content] of Object.entries(entries)) {
        expect(await Bun.file(join(String(dir), name)).text()).toBe(content);
      }
    });

    test("a pax extended header with a non-ASCII path does not truncate the listing", async () => {
      // `tar` emits pax (POSIX.1-2001) by default, putting non-ASCII names in
      // a UTF-8 `path=` extended-header record. One such member must neither
      // lose its own name nor drop the entries that follow it.
      const tar = buildPaxTarball([
        { name: "日本.txt", data: "nihon" },
        { name: "after.txt", data: "after" },
      ]);

      const files = await new Bun.Archive(tar).files();
      expect([...files.keys()].sort()).toEqual(["after.txt", "日本.txt"].sort());
      expect(await files.get("日本.txt")!.text()).toBe("nihon");
      expect(await files.get("after.txt")!.text()).toBe("after");

      // console.log / Bun.inspect counts entries with the same header loop.
      expect(Bun.inspect(new Bun.Archive(tar))).toContain("files: 2");

      using dir = tempDir("archive-nonascii-pax-glob", {});
      expect(await new Bun.Archive(tar).extract(String(dir), { glob: "**" })).toBe(2);
      expect(await Bun.file(join(String(dir), "日本.txt")).text()).toBe("nihon");
      expect(await Bun.file(join(String(dir), "after.txt")).text()).toBe("after");
    });

    // The next two tests put raw non-ASCII bytes in a plain-ustar name field.
    // Every modern tar emits a pax `path=` record for such names instead, and
    // on Windows only that (wide-string) form is recoverable byte-exact.
    test.skipIf(isWindows)("files() keys distinct non-ASCII ustar entry names without colliding them", async () => {
      // A lossy pathname conversion collapses both names onto the same key
      // (the empty string) and one entry silently overwrites the other.
      const tar = buildTarball([
        { name: "日本.txt", data: "nihon" },
        { name: "café.txt", data: "cafe" },
      ]);

      const files = await new Bun.Archive(tar).files();
      expect([...files.keys()].sort()).toEqual(["café.txt", "日本.txt"].sort());
      expect(await files.get("日本.txt")!.text()).toBe("nihon");
      expect(await files.get("café.txt")!.text()).toBe("cafe");

      using dir = tempDir("archive-nonascii-ustar-glob", {});
      // The glob option routes through a separate extraction loop.
      expect(await new Bun.Archive(tar).extract(String(dir), { glob: "**" })).toBe(2);
      expect(await Bun.file(join(String(dir), "日本.txt")).text()).toBe("nihon");
      expect(await Bun.file(join(String(dir), "café.txt")).text()).toBe("cafe");
    });

    test.skipIf(isWindows)("files() keys an entry whose name is not even valid UTF-8", async () => {
      // "foo\xff\xfe.txt": 0xFF and 0xFE are never valid UTF-8, so the reader
      // hands the raw header bytes back verbatim. They must not collapse onto
      // an empty Map key.
      const invalidUtf8Name = Buffer.from([0x66, 0x6f, 0x6f, 0xff, 0xfe, 0x2e, 0x74, 0x78, 0x74]);
      const tar = buildTarball([
        { name: invalidUtf8Name, data: "hello" },
        { name: "good.txt", data: "world" },
      ]);

      const files = await new Bun.Archive(tar).files();
      // Each invalid byte becomes U+FFFD at the JS-string boundary, never "".
      expect([...files.keys()].sort()).toEqual(["foo\uFFFD\uFFFD.txt", "good.txt"]);
      expect(await files.get("foo\uFFFD\uFFFD.txt")!.text()).toBe("hello");
      expect(await files.get("good.txt")!.text()).toBe("world");
    });
  });

  describe("archive.files()", () => {
    test("returns a Map of File objects", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
        "data.json": JSON.stringify({ foo: "bar" }),
      });

      const files = await archive.files();
      expect(files).toBeInstanceOf(Map);
      expect(files.size).toBe(2);

      const helloFile = files.get("hello.txt");
      expect(helloFile).toBeInstanceOf(File);
      expect(helloFile!.name).toBe("hello.txt");
      expect(await helloFile!.text()).toBe("Hello, World!");

      const dataFile = files.get("data.json");
      expect(dataFile).toBeInstanceOf(File);
      expect(dataFile!.name).toBe("data.json");
      expect(await dataFile!.text()).toBe(JSON.stringify({ foo: "bar" }));
    });

    describe.each([
      ["a tar", (tar: Buffer) => tar],
      ["a tar.gz", (tar: Buffer) => Buffer.from(Bun.gzipSync(tar))],
    ])("the files of %s", (_, wrap) => {
      const a = Buffer.alloc(3000, "a");
      const b = randomBytes(70_000);
      const archive = () =>
        new Bun.Archive(
          wrap(Buffer.concat([ustarEntry("a", a), ustarEntry("empty", Buffer.alloc(0)), ustarEntry("b", b), end])),
        );
      const end = Buffer.alloc(1024);

      test("can be read in every way a File can", async () => {
        const files = await archive().files();
        expect([...files].map(([name, file]) => [name, file.name, file.size])).toEqual([
          ["a", "a", a.length],
          ["empty", "empty", 0],
          ["b", "b", b.length],
        ]);
        expect(await files.get("a")!.text()).toBe(a.toString());
        expect(await files.get("empty")!.text()).toBe("");
        expect(Buffer.from(await files.get("b")!.arrayBuffer())).toEqual(b);
        expect(Buffer.from(await files.get("b")!.bytes())).toEqual(b);
        expect(Buffer.from(await new Response(files.get("b")!.stream()).arrayBuffer())).toEqual(b);
        expect(Buffer.from(await files.get("b")!.slice(10, 5000).arrayBuffer())).toEqual(b.subarray(10, 5000));
        expect(Buffer.from(await new Blob([files.get("a")!, files.get("b")!]).arrayBuffer())).toEqual(
          Buffer.concat([a, b]),
        );
      });

      test("print like any other File", async () => {
        const [whole, one] = [await archive().files(), await archive().files("a")];
        const shown = (file: Blob) => Bun.inspect(file).replace(/\s+/g, " ");
        expect(shown(whole.get("a")!)).toBe('File (3.0 KB) { name: "a" }');
        expect(shown(one.get("a")!)).toBe(shown(whole.get("a")!));
        expect(shown(whole.get("a")!.slice(1, 3))).toContain("offset: 1 ");
      });

      test("outlive the archive", async () => {
        const files = await archive().files();
        Bun.gc(true);
        expect(Buffer.from(await files.get("b")!.arrayBuffer())).toEqual(b);
      });

      test("are the same whether one or all are asked for", async () => {
        const [[name, file], ...rest] = await archive().files("a");
        expect(rest).toEqual([]);
        expect([name, await file.text()]).toEqual(["a", a.toString()]);
      });

      test("can be written to disk", async () => {
        using dir = tempDir("archive-files-write", {});
        await Bun.write(join(String(dir), "b"), (await archive().files()).get("b")!);
        expect(readFileSync(join(String(dir), "b"))).toEqual(b);
      });
    });

    test("returns empty Map for empty archive", async () => {
      const archive = new Bun.Archive({});
      const files = await archive.files();
      expect(files).toBeInstanceOf(Map);
      expect(files.size).toBe(0);
    });

    test("handles nested directory structure", async () => {
      const archive = new Bun.Archive({
        "root.txt": "Root file",
        "dir1/file1.txt": "File in dir1",
        "dir1/dir2/file2.txt": "File in dir1/dir2",
      });

      const files = await archive.files();
      expect(files.size).toBe(3);

      expect(files.get("root.txt")!.name).toBe("root.txt");
      expect(files.get("dir1/file1.txt")!.name).toBe("dir1/file1.txt");
      expect(files.get("dir1/dir2/file2.txt")!.name).toBe("dir1/dir2/file2.txt");
    });

    test("filters files with glob pattern", async () => {
      const archive = new Bun.Archive({
        "file1.txt": "Text file 1",
        "file2.txt": "Text file 2",
        "file1.json": "JSON file 1",
        "subdir/file3.txt": "Text file 3",
      });

      const txtFiles = await archive.files("*.txt");
      expect(txtFiles.size).toBe(2);
      expect(txtFiles.has("file1.txt")).toBe(true);
      expect(txtFiles.has("file2.txt")).toBe(true);
      expect(txtFiles.has("file1.json")).toBe(false);
      expect(txtFiles.has("subdir/file3.txt")).toBe(false);
    });

    test("filters with ** glob pattern", async () => {
      const archive = new Bun.Archive({
        "file1.txt": "Text file 1",
        "subdir/file2.txt": "Text file 2",
        "subdir/deep/file3.txt": "Text file 3",
        "other.json": "JSON file",
      });

      // **/*.txt matches all .txt files including at root level (** can match zero segments)
      const allTxtFiles = await archive.files("**/*.txt");
      expect(allTxtFiles.size).toBe(3);
      expect(allTxtFiles.has("file1.txt")).toBe(true);
      expect(allTxtFiles.has("subdir/file2.txt")).toBe(true);
      expect(allTxtFiles.has("subdir/deep/file3.txt")).toBe(true);
    });

    test("filters with directory pattern", async () => {
      const archive = new Bun.Archive({
        "src/index.js": "source 1",
        "src/util.js": "source 2",
        "test/index.test.js": "test 1",
        "package.json": "{}",
      });

      const srcFiles = await archive.files("src/*");
      expect(srcFiles.size).toBe(2);
      expect(srcFiles.has("src/index.js")).toBe(true);
      expect(srcFiles.has("src/util.js")).toBe(true);
    });

    test("returns empty Map when no files match glob", async () => {
      const archive = new Bun.Archive({
        "file1.txt": "Text file",
        "file2.json": "JSON file",
      });

      const xmlFiles = await archive.files("*.xml");
      expect(xmlFiles).toBeInstanceOf(Map);
      expect(xmlFiles.size).toBe(0);
    });

    test("handles binary data correctly", async () => {
      const binaryData = new Uint8Array([0, 1, 2, 255, 254, 253, 128, 127]);
      const archive = new Bun.Archive({
        "binary.bin": binaryData,
      });

      const files = await archive.files();
      const binaryFile = files.get("binary.bin");
      expect(binaryFile).toBeInstanceOf(File);

      const extractedBytes = new Uint8Array(await binaryFile!.arrayBuffer());
      expect(extractedBytes.length).toBe(binaryData.length);
      for (let i = 0; i < binaryData.length; i++) {
        expect(extractedBytes[i]).toBe(binaryData[i]);
      }
    });

    test("File objects have lastModified property", async () => {
      // Tar archives store mtime in seconds, so round down to nearest second
      const beforeTime = Math.floor(Date.now() / 1000) * 1000;
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      const files = await archive.files();
      const file = files.get("file.txt");
      const afterTime = Date.now() + 1000; // Add 1 second for rounding tolerance

      expect(file!.lastModified).toBeGreaterThanOrEqual(beforeTime);
      expect(file!.lastModified).toBeLessThanOrEqual(afterTime);
    });

    test("lastModified is computed without overflow for any mtime the header can encode", async () => {
      // A base-256 mtime field holds a full signed 64-bit value; seconds to
      // milliseconds must not go through a 64-bit integer multiply.
      const tarball = Buffer.concat([
        ustarHeader("huge.txt", 0, "0", { mtime: base256(1n << 62n, 12) }),
        ustarHeader("negative.txt", 0, "0", { mtime: base256(-1n, 12) }),
        ustarHeader("epoch.txt", 0, "0"),
        Buffer.alloc(1024),
      ]);

      using dir = tempDir("archive-files-wide-mtime", { "input.tar": tarball });

      // In a child process: the failure mode is a process abort.
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const files = await new Bun.Archive(await Bun.file("input.tar").bytes()).files();
           console.log(JSON.stringify(Object.fromEntries([...files].map(([name, file]) => [name, file.lastModified]))));`,
        ],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

      expect(stderr).toBe("");
      expect(JSON.parse(stdout)).toEqual({
        "huge.txt": 2 ** 62 * 1000,
        "negative.txt": -1000,
        "epoch.txt": 0,
      });
      expect(exitCode).toBe(0);
    });

    test("throws with non-string glob argument", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      await expect(async () => {
        // @ts-expect-error - testing runtime behavior
        await archive.files(123);
      }).toThrow();
    });

    test("works with gzipped archive source", async () => {
      const sourceArchive = new Bun.Archive(
        {
          "hello.txt": "Hello from gzip!",
        },
        { compress: "gzip" },
      );

      const gzippedBlob = await sourceArchive.blob();
      const archive = new Bun.Archive(gzippedBlob);

      const files = await archive.files();
      expect(files.size).toBe(1);
      expect(await files.get("hello.txt")!.text()).toBe("Hello from gzip!");
    });

    test("concurrent files() operations work correctly", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      const [files1, files2, files3] = await Promise.all([archive.files(), archive.files(), archive.files()]);

      expect(files1.size).toBe(1);
      expect(files2.size).toBe(1);
      expect(files3.size).toBe(1);
    });

    test("files() works even if archive is not referenced (GC safety)", async () => {
      const promise = new Bun.Archive({
        "test.txt": "GC test content",
      }).files();

      Bun.gc(true);
      Bun.gc(true);

      const files = await promise;
      expect(files).toBeInstanceOf(Map);
      expect(files.size).toBe(1);
      expect(await files.get("test.txt")!.text()).toBe("GC test content");
    });

    // As `tar --ignore-zeros`: `cat a.tar b.tar` is read as one archive.
    test.each([1, 2, 20])("reads the entries behind %d zero blocks", async blocks => {
      const archive = new Bun.Archive(
        Buffer.concat([
          ustarEntry("a.txt", Buffer.from("first")),
          Buffer.alloc(blocks * 512),
          ustarEntry("b.txt", Buffer.from("second")),
          Buffer.alloc(1024),
        ]),
      );
      const files = await archive.files();
      expect(await Promise.all([...files].map(async ([name, file]) => [name, await file.text()]))).toEqual([
        ["a.txt", "first"],
        ["b.txt", "second"],
      ]);

      using dir = tempDir("archive-zero-blocks", {});
      expect(await archive.extract(String(dir))).toBe(2);
      expect(readdirSync(String(dir)).sort()).toEqual(["a.txt", "b.txt"]);
    });
  });

  describe("sparse files", () => {
    // Files with runs of zeros, archived with GNU tar --sparse. The runs were
    // not holes on disk, so tar stored each file whole (typeflag '0'): these
    // cover a plain member. "sparse members" below has members with a map.
    const fixturesDir = join(import.meta.dir, "fixtures", "sparse-tars");

    test("extracts sparse file with small hole (< 1 tar block)", async () => {
      using dir = tempDir("sparse-small", {});

      const tarData = await Bun.file(join(fixturesDir, "small-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "small-hole.bin")).bytes();

      // File structure: 64 bytes 'A', 256 bytes hole, 64 bytes 'B'
      expect(extracted.length).toBe(384);
      expect(extracted.slice(0, 64)).toEqual(new Uint8Array(64).fill(0x41));
      expect(extracted.slice(64, 320)).toEqual(new Uint8Array(256).fill(0));
      expect(extracted.slice(320, 384)).toEqual(new Uint8Array(64).fill(0x42));
    });

    test("extracts sparse file with 1 tar block hole (512 bytes)", async () => {
      using dir = tempDir("sparse-1block", {});

      const tarData = await Bun.file(join(fixturesDir, "one-block-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "one-block-hole.bin")).bytes();

      // File structure: 100 bytes 'C', 512 bytes hole, 100 bytes 'D'
      expect(extracted.length).toBe(712);
      expect(extracted.slice(0, 100)).toEqual(new Uint8Array(100).fill(0x43));
      expect(extracted.slice(100, 612)).toEqual(new Uint8Array(512).fill(0));
      expect(extracted.slice(612, 712)).toEqual(new Uint8Array(100).fill(0x44));
    });

    test("extracts sparse file with multi-block hole (5 tar blocks)", async () => {
      using dir = tempDir("sparse-multi", {});

      const tarData = await Bun.file(join(fixturesDir, "multi-block-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "multi-block-hole.bin")).bytes();

      // File structure: 128 bytes random, 2560 bytes hole, 128 bytes random
      expect(extracted.length).toBe(2816);
      // Verify the hole is zeros
      expect(extracted.slice(128, 2688)).toEqual(new Uint8Array(2560).fill(0));
    });

    test("extracts sparse file with leading hole", async () => {
      using dir = tempDir("sparse-leading", {});

      const tarData = await Bun.file(join(fixturesDir, "leading-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "leading-hole.bin")).bytes();

      // File structure: 2048 bytes hole, 512 bytes 'Y'
      expect(extracted.length).toBe(2560);
      expect(extracted.slice(0, 2048)).toEqual(new Uint8Array(2048).fill(0));
      expect(extracted.slice(2048, 2560)).toEqual(new Uint8Array(512).fill(0x59));
    });

    test("extracts sparse file with trailing hole", async () => {
      using dir = tempDir("sparse-trailing", {});

      const tarData = await Bun.file(join(fixturesDir, "trailing-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "trailing-hole.bin")).bytes();

      // File structure: 256 bytes 'X', 5120 bytes hole
      expect(extracted.length).toBe(5376);
      expect(extracted.slice(0, 256)).toEqual(new Uint8Array(256).fill(0x58));
      expect(extracted.slice(256, 5376)).toEqual(new Uint8Array(5120).fill(0));
    });

    test("extracts sparse file with large hole (64KB)", async () => {
      using dir = tempDir("sparse-large", {});

      const tarData = await Bun.file(join(fixturesDir, "large-hole.tar")).bytes();
      const archive = new Bun.Archive(tarData);
      await archive.extract(String(dir));

      const extracted = await Bun.file(join(String(dir), "large-hole.bin")).bytes();

      // File structure: 1024 bytes random, 64KB hole, 1024 bytes random
      expect(extracted.length).toBe(67584);
      // Verify the 64KB hole is zeros
      expect(extracted.slice(1024, 66560)).toEqual(new Uint8Array(65536).fill(0));
    });
  });

  describe("sparse members", () => {
    // Both formats, every layout, below and above the size from which
    // extraction used to preallocate the output file (1 MB).
    const layouts = (size: number): Record<string, SparseChunk[]> => {
      const lastBlock = Math.floor((size - 1) / 512) * 512;
      return {
        "data-hole": [{ offset: 0, data: Buffer.alloc(512, 0x41) }],
        "hole-data": [{ offset: lastBlock, data: Buffer.alloc(size - lastBlock, 0x42) }],
        "data-hole-data-hole": [
          { offset: 0, data: Buffer.alloc(512, 0x43) },
          { offset: Math.floor(size / 2 / 512) * 512, data: Buffer.alloc(1024, 0x44) },
        ],
        "data-hole-data": [
          { offset: 0, data: Buffer.alloc(512, 0x45) },
          { offset: lastBlock, data: Buffer.alloc(size - lastBlock, 0x46) },
        ],
        "hole": [],
      };
    };
    const members: { name: string; size: number; chunks: SparseChunk[] }[] = [];
    const parts: Buffer[] = [];
    for (const [format, build] of [
      ["gnu", oldGnuSparseEntry],
      ["pax", paxSparseEntry],
    ] as const) {
      for (const size of [300_000, 3_000_000]) {
        for (const [layout, chunks] of Object.entries(layouts(size))) {
          const name = `${format}-${layout}-${size}.bin`;
          parts.push(build(name, size, chunks));
          members.push({ name, size, chunks });
        }
      }
    }
    parts.push(Buffer.alloc(1024));
    const bytes = new Uint8Array(Buffer.concat(parts));

    test.each([
      ["without a glob", undefined],
      ["with a glob", { glob: "**" }],
    ] as const)("extract() writes each member whole and leaves its holes unallocated (%s)", async (_, options) => {
      using dir = tempDir("sparse-members", {});
      expect(await new Bun.Archive(bytes).extract(String(dir), options)).toBe(members.length);

      const wrong: { name: string; length: number }[] = [];
      let allocated = 0;
      for (const { name, size, chunks } of members) {
        const expected = Buffer.alloc(size, 0);
        for (const c of chunks) c.data.copy(expected, c.offset);
        const got = readFileSync(join(String(dir), name));
        if (!got.equals(expected)) wrong.push({ name, length: got.length });
        allocated += statSync(join(String(dir), name)).blocks * 512;
      }
      // The length of a member comes from the end of its data, not from the
      // last block that was written: a member that ends in a hole is whole.
      expect(wrong).toEqual([]);
      // 33 MB of file for 24 chunks of data. A hole takes no disk where the
      // file system has sparse files and reports them: every Linux CI file
      // system, and NTFS, which rounds a chunk up to 64 KiB.
      const chunkCount = members.reduce((n, m) => n + m.chunks.length, 0);
      if (isLinux || isWindows) expect(allocated).toBeLessThan(chunkCount * 64 * 1024 + 1024 * 1024);
    });

    test("files() returns each member whole, as extract() writes it", async () => {
      using dir = tempDir("sparse-members-files", {});
      await new Bun.Archive(bytes).extract(String(dir));
      const files = await new Bun.Archive(bytes).files();

      const wrong: { name: string; length?: number }[] = [];
      for (const { name, size, chunks } of members) {
        const expected = Buffer.alloc(size, 0);
        for (const c of chunks) c.data.copy(expected, c.offset);
        const got = await files.get(name)?.bytes();
        if (!got || !expected.equals(got) || !readFileSync(join(String(dir), name)).equals(got)) {
          wrong.push({ name, length: got?.length });
        }
      }
      expect(wrong).toEqual([]);
    });

    // Old tar writers repeat the size of the file in the header of a hard link, which has no body.
    test("files() and extract() read no bytes for a hard link whose header states a size", async () => {
      const archive = new Uint8Array(
        Buffer.concat([
          ustarEntry("a.txt", Buffer.from("AAAA")),
          ustarHardLink("link", "a.txt", 5000),
          // It names no file, and is passed over.
          ustarHeader("nameless", 5000, "1"),
          ustarEntry("z.txt", Buffer.from("ZZ")),
          Buffer.alloc(1024),
        ]),
      );
      const sizes = [
        ["a.txt", 4],
        ["link", 4],
        ["z.txt", 2],
      ];
      const files = await new Bun.Archive(archive).files();
      expect([...files].map(([name, file]) => [name, file.size])).toEqual(sizes);

      using dir = tempDir("archive-hard-link-size", {});
      expect(await new Bun.Archive(archive).extract(String(dir))).toBe(3);
      expect(readdirSync(String(dir)).sort()).toEqual(["a.txt", "link", "z.txt"]);
      expect(sizes.map(([name]) => [name, statSync(join(String(dir), String(name))).size])).toEqual(sizes);
    });

    test("extract() does not size a file from a header that declares more than the archive holds", async () => {
      // The header declares 16 MiB. The archive ends 100 bytes into the body.
      const lying = new Uint8Array(
        Buffer.concat([
          ustarHeader("big.bin", 16 * 1024 * 1024),
          Buffer.alloc(100, 0x78),
          Buffer.alloc(412),
          Buffer.alloc(1024),
        ]),
      );
      using dir = tempDir("sparse-lying-header", {});
      await expect(async () => {
        await new Bun.Archive(lying).extract(String(dir));
      }).toThrow("ReadError");

      // What stays is the part of the body that was there.
      const left = join(String(dir), "big.bin");
      const stat = existsSync(left) ? statSync(left) : { size: 0, blocks: 0 };
      expect(stat.size).toBeLessThan(64 * 1024);
      expect(stat.blocks * 512).toBeLessThan(64 * 1024);
    });

    // A sparse map can put a chunk where the file system cannot seek: ext4
    // stops at 16 TiB. The child runs with a file size limit, so a build that
    // writes zeros up to the offset stops at the limit and not at a full disk.
    test.skipIf(isWindows)("extract() writes nothing to reach an offset the file system cannot seek to", async () => {
      const offset = 17 * 2 ** 40;
      using dir = tempDir("sparse-far-offset", {
        "far.tar": Buffer.concat([
          paxSparseEntry("far.bin", offset + 512, [{ offset, data: Buffer.alloc(512, 0x41) }]),
          Buffer.alloc(1024),
        ]),
        "extract.mjs": `
          import { existsSync, statSync } from "node:fs";
          const settled = await new Bun.Archive(await Bun.file("far.tar").bytes()).extract(".").then(
            () => "resolved",
            () => "rejected",
          );
          const stat = existsSync("far.bin") ? statSync("far.bin") : { blocks: 0 };
          console.log(JSON.stringify({ settled, allocated: stat.blocks * 512 }));
        `,
      });

      await using proc = Bun.spawn({
        // A write past the limit raises SIGXFSZ, which must not end the child.
        // Without the limit the child must not run.
        cmd: ["sh", "-c", `trap '' XFSZ; ulimit -f 65536 && exec "$@"`, "sh", bunExe(), "extract.mjs"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

      // The limit is below the offset, so no file system can place the chunk.
      expect(JSON.parse(stdout)).toEqual({ settled: "rejected", allocated: 0 });
      expect(exitCode).toBe(0);
    });

    // Holes are the only bytes of a member that the archive does not hold, so
    // a member of any size takes a few hundred bytes of archive. In memory
    // they are zeros that have to be written. On disk they are nothing.
    // 1,024 times the size of the archive, but not less than 64 MiB or more than 1 GiB.
    describe("more holes than files() reads", () => {
      const limit = 64 * 2 ** 20;
      const data = Buffer.alloc(512, 0x41);
      const member = (build: typeof paxSparseEntry, name: string, holes: number) =>
        build(name, data.length + holes, [{ offset: 0, data }]);
      const tooLarge = (limit: number) =>
        `The holes of sparse files add up to more than ${limit} bytes, the most that is read into memory from an archive of this size`;
      const message = tooLarge(limit);

      test.each([
        ["gnu", oldGnuSparseEntry],
        ["pax", paxSparseEntry],
      ] as const)("files() rejects them in one member (%s)", async (_, build) => {
        const bytes = Buffer.concat([member(build, "big.bin", limit + 1), Buffer.alloc(1024)]);
        expect(await new Bun.Archive(bytes).files().catch(e => e.message)).toBe(message);
      });

      test("files() rejects them in all members together", async () => {
        const first = 2 ** 20;
        const bytes = Buffer.concat([
          member(paxSparseEntry, "small.bin", first),
          member(paxSparseEntry, "big.bin", limit - first + 1),
          Buffer.alloc(1024),
        ]);
        expect(await new Bun.Archive(bytes).files().catch(e => e.message)).toBe(message);
        // A member that is not read does not count.
        const files = await new Bun.Archive(bytes).files("small.bin");
        expect([...files].map(([name, file]) => [name, file.size])).toEqual([["small.bin", data.length + first]]);
      });

      test("how many of them files() reads depends on the size of the archive", async () => {
        const sizes = async (padding: number, holes: (length: number) => number) => {
          const archive = (holes: number) =>
            Buffer.concat([
              ustarEntry("padding.bin", Buffer.alloc(padding)),
              member(paxSparseEntry, "big.bin", holes),
              Buffer.alloc(1024),
            ]);
          const files = await new Bun.Archive(archive(holes(archive(limit).length))).files("big.bin");
          return [...files].map(([, file]) => file.size - data.length);
        };
        const length = 68 * 1024;
        expect({
          "8 MiB, 4 KiB of archive": await sizes(0, () => 8 * 2 ** 20),
          "1,024 times an archive of 68 KiB": await sizes(64 * 1024, length => length * 1024),
          "and 1 byte": await sizes(64 * 1024, length => length * 1024 + 1).catch(e => e.message),
          "1 GiB and 1 byte, 2 MiB of archive": await sizes(2 * 2 ** 20, () => 2 ** 30 + 1).catch(e => e.message),
        }).toEqual({
          "8 MiB, 4 KiB of archive": [8 * 2 ** 20],
          "1,024 times an archive of 68 KiB": [length * 1024],
          "and 1 byte": tooLarge(length * 1024),
          "1 GiB and 1 byte, 2 MiB of archive": tooLarge(2 ** 30),
        });
      });

      test.each([
        ["without a glob", undefined],
        ["with a glob", { glob: "**" }],
      ] as const)("extract() writes them (%s)", async (_, options) => {
        using dir = tempDir("sparse-many-holes", {});
        const holes = 2 ** 30 + 1;
        const bytes = Buffer.concat([member(paxSparseEntry, "big.bin", holes), Buffer.alloc(1024)]);
        expect(await new Bun.Archive(bytes).extract(String(dir), options)).toBe(1);
        const stat = statSync(join(String(dir), "big.bin"));
        expect(stat.size).toBe(data.length + holes);
        if (isLinux || isWindows) expect(stat.blocks * 512).toBeLessThan(1024 * 1024);
      });
    });
  });

  // A full disk, a quota or a file size limit refuses a write in the middle of
  // a file. The write loop then went on with `write()` at the start of the
  // file: the file was cut, its first bytes were those of the refused block,
  // and extract() resolved.
  test.skipIf(isWindows)("extract() rejects when the file system refuses a write in the middle of a file", async () => {
    // 6,000,000 bytes where no file can grow past 4 MiB. Gzip, so that the
    // member arrives in many blocks: the first ones fit.
    const data = randomBytes(6_000_000);
    using dir = tempDir("archive-refused-write", {
      "big.tar.gz": Buffer.from(Bun.gzipSync(Buffer.concat([ustarEntry("big.bin", data), Buffer.alloc(1024)]))),
      "extract.mjs": `
        const archive = new Bun.Archive(await Bun.file("big.tar.gz").bytes());
        console.log(await archive.extract("out").then(() => "resolved", e => "rejected " + e.code + " " + e.path));
      `,
    });

    await using proc = Bun.spawn({
      // 8192 blocks of 512 bytes; the sh of macOS (bash 3.2) counts blocks of 1024.
      // A write past the limit raises SIGXFSZ, which must not end the child.
      // Without the limit the child must not run.
      cmd: ["sh", "-c", `trap '' XFSZ; ulimit -f ${isMacOS ? 4096 : 8192} && exec "$@"`, "sh", bunExe(), "extract.mjs"],
      env: bunEnv,
      cwd: String(dir),
      stdout: "pipe",
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    expect(stdout.trim()).toBe("rejected EFBIG big.bin");
    expect(readdirSync(join(String(dir), "out"))).toEqual([]);
    expect(exitCode).toBe(0);
  });

  describe("hard links", () => {
    const bytes = (...entries: Buffer[]) => Buffer.concat([...entries, Buffer.alloc(1024)]);
    const tar = (...entries: Buffer[]) => new Bun.Archive(bytes(...entries));
    const file = (name: string, data: string = name) => ustarEntry(name, Buffer.from(data));
    const padded = (body: Buffer) => Buffer.concat([body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
    // The GNU header for a name ("L") or a link name ("K") that the next header has no room for.
    const gnuLong = (type: "L" | "K", value: string) => {
      const body = Buffer.from(value + "\0");
      return Buffer.concat([ustarHeader("././@LongLink", body.length, type), padded(body)]);
    };
    // The pax header for the entry behind it.
    const pax = (records: Record<string, string>) => {
      const body = Buffer.concat(
        Object.entries(records).map(([key, value]) => {
          const rest = Buffer.from(` ${key}=${value}\n`);
          let length = rest.length + 1;
          while (String(length).length + rest.length !== length) length++;
          return Buffer.concat([Buffer.from(String(length)), rest]);
        }),
      );
      return Buffer.concat([ustarHeader("PaxHeaders/x", body.length, "x"), padded(body)]);
    };
    // Each of `names` with the first of them that is the same file, or with null if there is none.
    const sameFiles = (dir: unknown, names: string[]) => {
      const first = new Map<string, string>();
      return Object.fromEntries(
        names.map(name => {
          const stat = lstatSync(join(String(dir), name), { bigint: true, throwIfNoEntry: false });
          if (!stat) return [name, null];
          const key = `${stat.dev}:${stat.ino}`;
          if (!first.has(key)) first.set(key, name);
          return [name, first.get(key)];
        }),
      );
    };
    const texts = async (files: Map<string, File>) =>
      Object.fromEntries(await Promise.all([...files].map(async ([name, file]) => [name, await file.text()])));
    const read = (dir: unknown, names: string[]) =>
      Object.fromEntries(names.map(name => [name, readFileSync(join(String(dir), name), "utf8")]));
    const inspected = (archive: Bun.Archive) => Number(/files: (\d+)/.exec(Bun.inspect(archive))?.[1]);

    test("extract() makes one, files() returns it, and Bun.inspect counts it", async () => {
      // What GNU tar makes of a file with two names and a symlink to one of them.
      const archive = tar(
        ustarHeader("./", 0, "5"),
        ustarSymlink("./link", "hard"),
        file("./a", "hi\n"),
        ustarHardLink("./hard", "./a"),
      );
      using dir = tempDir("archive-hard-link", {});
      expect(await archive.extract(String(dir))).toBe(isWindows ? 2 : 3);
      expect(sameFiles(dir, ["a", "hard"])).toEqual({ a: "a", hard: "a" });
      expect(statSync(join(String(dir), "a")).nlink).toBe(2);
      expect(readFileSync(join(String(dir), "hard"), "utf8")).toBe("hi\n");
      if (!isWindows) expect(readFileSync(join(String(dir), "link"), "utf8")).toBe("hi\n");

      expect(await texts(await archive.files())).toEqual({ "./a": "hi\n", "./hard": "hi\n" });
      expect(inspected(archive)).toBe(2);
    });

    test("one can be in another directory than its file, and its header can state the size again", async () => {
      const archive = tar(
        file("lib/a"),
        // Old writers give the size of the file in the header of the hard link.
        ustarHardLink("bin/deep/hard", "lib/a", 5000),
        // The type of the file can be in the mode.
        ustarHardLink("typed", "lib/a", 0, Buffer.from("0100644\0")),
        file("z"),
        file("empty", ""),
        ustarHardLink("empty2", "empty"),
        ustarHardLink("empty3", "empty2"),
      );
      using dir = tempDir("archive-hard-link-nested", {});
      expect(await archive.extract(String(dir))).toBe(7);
      const names = ["lib/a", "bin/deep/hard", "typed", "z", "empty", "empty2", "empty3"];
      const text = {
        "lib/a": "lib/a",
        "bin/deep/hard": "lib/a",
        typed: "lib/a",
        z: "z",
        empty: "",
        empty2: "",
        empty3: "",
      };
      expect(sameFiles(dir, names)).toEqual({
        "lib/a": "lib/a",
        "bin/deep/hard": "lib/a",
        typed: "lib/a",
        z: "z",
        empty: "empty",
        empty2: "empty",
        empty3: "empty",
      });
      expect(read(dir, names)).toEqual(text);
      expect(await texts(await archive.files())).toEqual(text);
      expect(inspected(archive)).toBe(7);
    });

    test.each([
      ["an empty directory", {}],
      ["a directory with files", { old: "old", kept: "kept" }],
    ])("there is none to what extract() has not written as a file, into %s", async (_, before) => {
      const archive = tar(
        ustarHeader("dir/", 0, "5"),
        ustarHardLink("forward", "later"),
        file("later"),
        ustarHardLink("ok", "later"),
        ustarHardLink("missing", "nothing"),
        ustarHardLink("of-directory", "dir"),
        ustarSymlink("symlink", "later"),
        ustarHardLink("of-symlink", "symlink"),
        // The archive did not bring this file.
        ustarHardLink("of-old", "old"),
        // What is in the place of one that is not made stays.
        ustarHardLink("kept", "nothing"),
        ustarHardLink("later", "./later"),
        ustarHardLink("", "later"),
        // Without a name for its file, it is nothing, whatever size it states.
        ustarHeader("nameless", 0, "1"),
        ustarHeader("nameless-sized", 5000, "1"),
      );
      using dir = tempDir("archive-hard-link-none", before);
      expect(await archive.extract(String(dir))).toBe(isWindows ? 3 : 4);
      const made = isWindows ? ["dir", "later", "ok"] : ["dir", "later", "ok", "symlink"];
      expect(readdirSync(String(dir)).sort()).toEqual([...Object.keys(before), ...made].sort());
      expect(read(dir, [...Object.keys(before), "later", "ok"])).toEqual({ ...before, later: "later", ok: "later" });
      expect(sameFiles(dir, [...Object.keys(before), "later", "ok"])).toEqual({
        ...Object.fromEntries(Object.keys(before).map(name => [name, name])),
        later: "later",
        ok: "later",
      });

      expect(await texts(await archive.files())).toEqual({ later: "later", ok: "later" });
      expect(inspected(archive)).toBe(2);
    });

    test("one stays with the bytes of its file, and the next one can be to it", async () => {
      const archive = tar(
        file("a", "first"),
        file("b"),
        ustarHardLink("h1", "a"),
        ustarHardLink("h2", "h1"),
        // Takes the place of a file.
        ustarHardLink("b", "h2"),
        ustarHardLink("h3", "b"),
        // The names that it had keep what it was.
        file("a", "second"),
        ustarHardLink("h4", "a"),
        // Again, over itself.
        ustarHardLink("h4", "a"),
      );
      using dir = tempDir("archive-hard-link-chain", {});
      const names = ["a", "b", "h1", "h2", "h3", "h4"];
      const same = { a: "a", b: "b", h1: "b", h2: "b", h3: "b", h4: "a" };
      const text = { a: "second", b: "first", h1: "first", h2: "first", h3: "first", h4: "second" };
      // Again over what the first time has left.
      for (let i = 0; i < 2; i++) {
        expect(await archive.extract(String(dir))).toBe(9);
        expect(sameFiles(dir, names)).toEqual(same);
        expect(read(dir, names)).toEqual(text);
      }
      expect(statSync(join(String(dir), "b")).nlink).toBe(4);
      // A name has what the last entry with it has.
      expect(await texts(await archive.files())).toEqual(text);
      expect(inspected(archive)).toBe(9);
    });

    test("one to a name that the file system takes for its own leaves the file", async () => {
      using dir = tempDir("archive-hard-link-case", {});
      const archive = tar(file("name", "kept"), ustarHardLink("NAME", "name"), ustarHardLink("other", "name"));
      for (let i = 0; i < 2; i++) {
        await archive.extract(String(dir));
        expect(read(dir, ["name", "NAME", "other"])).toEqual({ name: "kept", NAME: "kept", other: "kept" });
        expect(sameFiles(dir, ["name", "NAME", "other"])).toEqual({ name: "name", NAME: "name", other: "name" });
      }
    });

    // What node-tar made a hard link to a file outside of the destination for.
    test.each([
      [
        "an absolute path (GHSA-8qq5-rm4j-mr97)",
        (outside: string) => [gnuLong("K", outside), ustarHardLink("h", "short")],
      ],
      [
        "a path with .. (GHSA-34x7-hfp2-rc4v)",
        () => [ustarHardLink("h", "../secret"), ustarHardLink("a/b/h", "../../../secret")],
      ],
      [
        "a path through symlinks (GHSA-83g3-92jg-28cx)",
        () => [
          ustarSymlink("a/b/c/up", "../.."),
          ustarSymlink("a/b/escape", "c/up/../.."),
          ustarHardLink("h", "a/b/escape/secret"),
        ],
      ],
      ["a path on a drive (GHSA-qffp-2rhf-9h96)", () => [ustarHardLink("h", "C:../secret")]],
    ])("there is none to a file outside of the destination by %s", async (_, entries) => {
      using dir = tempDir("archive-hard-link-outside", { "secret": "outside", "out": {} });
      const [out, secret] = [join(String(dir), "out"), join(String(dir), "secret")];
      const archive = tar(file("secret", "inside"), ...entries(secret), file("ok"), ustarHardLink("ok2", "ok"));
      // The second time, the symlinks of the first are there.
      for (let i = 0; i < 2; i++) {
        await archive.extract(out);
        expect(sameFiles(out, ["ok", "ok2"])).toEqual({ ok: "ok", ok2: "ok" });
        expect({ text: readFileSync(secret, "utf8"), nlink: statSync(secret).nlink }).toEqual({
          text: "outside",
          nlink: 1,
        });
      }
    });

    test.skipIf(isWindows)("no symlink that was in the destination leads to the file", async () => {
      using dir = tempDir("archive-hard-link-symlink", { "real": {} });
      symlinkSync("real", join(String(dir), "via"));
      const archive = tar(
        file("via/a"),
        ustarHardLink("through", "via/a"),
        ustarHardLink("direct", "real/a"),
        file("b"),
        ustarHardLink("hb", "b"),
      );
      expect(await archive.extract(String(dir))).toBe(3);
      expect(sameFiles(dir, ["real/a", "through", "direct", "b", "hb"])).toEqual({
        "real/a": "real/a",
        through: null,
        direct: null,
        b: "b",
        hb: "b",
      });
    });

    test.skipIf(isWindows)("one that is not made does not count as an entry that went through a symlink", async () => {
      using dir = tempDir("archive-hard-link-detour", { "real": {}, "old": "old", "new": "new" });
      symlinkSync("real", join(String(dir), "alias"));
      symlinkSync("old", join(String(dir), "s"));
      const archive = tar(
        ustarHardLink("alias/h", "nothing"),
        ustarSymlink("s", "new"),
        file("a"),
        ustarHardLink("h", "a"),
      );
      expect(await archive.extract(String(dir), { glob: "**" })).toBe(3);
      expect(readlinkSync(join(String(dir), "s"))).toBe("new");
      expect(readdirSync(join(String(dir), "real"))).toEqual([]);
    });

    test("only one that is made can fail for its path", async () => {
      const deep = "d/".repeat(300) + "h";
      using dir = tempDir("archive-hard-link-deep", {});
      const skipped = tar(file("a"), ustarHardLink("h", "a"), gnuLong("L", deep), ustarHardLink("short", "nothing"));
      expect(await skipped.extract(String(dir))).toBe(2);
      const made = tar(file("a"), gnuLong("L", deep), ustarHardLink("short", "a"));
      expect(await made.extract(String(dir)).catch(e => e.code)).toBe("ENAMETOOLONG");
    });

    // A hard link that is made is a file.
    test.each([
      ["a directory in its place", (entry: (name: string) => Buffer) => [entry("l"), ustarHeader("l/", 0, "5")]],
      ["a file in it", (entry: (name: string) => Buffer) => [entry("l"), file("l/x")]],
      ["a place in its own file", (entry: (name: string) => Buffer) => [entry("a/b")]],
      ["the place of a directory", (entry: (name: string) => Buffer) => [ustarHeader("l/", 0, "5"), entry("l")]],
    ])("extract() rejects for %s the way it does for a file", async (_, entries) => {
      const failure = async (entry: (name: string) => Buffer) => {
        using dir = tempDir("archive-hard-link-file", {});
        return await tar(file("a"), ...entries(entry))
          .extract(String(dir))
          .then(
            count => ({ count }),
            e => ({ code: e.code, path: e.path }),
          );
      };
      const asFile = await failure(name => file(name));
      expect(asFile).toEqual({ code: expect.any(String), path: expect.any(String) });
      expect(await failure(name => ustarHardLink(name, "a"))).toEqual(asFile);
    });

    test.each([
      ["hard", {}, {}],
      ["a", { a: "a" }, { a: "a" }],
      ["!a", { x: "x", y: "y" }, { x: "x", y: "y" }],
      [["a", "hard"], { a: "a", hard: "a" }, { a: "a", hard: "a" }],
      [["a", "hard", "again"], { a: "a", hard: "a", again: "a" }, { a: "a", hard: "a", again: "a" }],
      [["a", "again"], { a: "a" }, { a: "a" }],
      ["*", { x: "x", a: "a", y: "y", hard: "a", again: "a" }, { x: "x", a: "a", y: "y", hard: "a", again: "a" }],
    ])("the glob %p has to select the file too", async (glob, written, returned) => {
      const archive = tar(file("x"), file("a"), file("y"), ustarHardLink("hard", "a"), ustarHardLink("again", "hard"));
      using dir = tempDir("archive-hard-link-glob", {});
      expect(await archive.extract(String(dir), { glob })).toBe(Object.keys(written).length);
      expect(read(dir, readdirSync(String(dir)))).toEqual(written);
      const linked = Object.entries(written as Record<string, string>).flatMap(([name, text]) =>
        text === "a" ? [name] : [],
      );
      expect(sameFiles(dir, linked)).toEqual(Object.fromEntries(linked.map(name => [name, "a"])));
      expect(await texts(await archive.files(glob))).toEqual(returned);
    });

    test.each([
      [
        "GNU headers",
        (path?: string, link?: string) =>
          Buffer.concat([...(link ? [gnuLong("K", link)] : []), ...(path ? [gnuLong("L", path)] : [])]),
      ],
      [
        "pax records",
        (path?: string, linkpath?: string) => pax({ ...(path && { path }), ...(linkpath && { linkpath }) }),
      ],
    ])("long and composed names in %s", async (_, named) => {
      const long = "long/" + Buffer.alloc(120, "n").toString() + "/file";
      const composed = "e\u0301/o\u0308";
      const archive = tar(
        named(long),
        file("short", "long"),
        named(undefined, long),
        ustarHardLink("of-long", "short"),
        named(long + "-link", long),
        ustarHardLink("short", "short"),
        named(composed),
        file("short", "composed"),
        named(composed + "-link", composed),
        ustarHardLink("short", "short"),
      );
      using dir = tempDir("archive-hard-link-names", {});
      expect(await archive.extract(String(dir))).toBe(5);
      const [a, b] = readdirSync(String(dir)).filter(name => name !== "long" && name !== "of-long");
      expect(b).toBeUndefined();
      const inComposed = readdirSync(join(String(dir), a)).sort();
      const names = [long, "of-long", long + "-link", ...inComposed.map(name => join(a, name))];
      expect(sameFiles(dir, names)).toEqual({
        [long]: long,
        "of-long": long,
        [long + "-link"]: long,
        [names[3]]: names[3],
        [names[4]]: names[3],
      });
      const files = await archive.files();
      expect([...files.keys()].slice(0, 3)).toEqual([long, "of-long", long + "-link"]);
      expect(await Promise.all([...files.values()].map(file => file.text()))).toEqual([
        "long",
        "long",
        "long",
        "composed",
        "composed",
      ]);
      expect(inspected(archive)).toBe(5);
    });

    // GNU tar writes a pax record for a path that is not ASCII, and not for the path of a hard link to it.
    test.each([
      [
        "the path a pax record and the link a header field",
        (path: string) => [pax({ path }), file("p", "x")],
        ustarHardLink,
      ],
      [
        "the link a pax record and the path a header field",
        (path: string) => [file(path, "x")],
        (name: string, linkpath: string) => Buffer.concat([pax({ linkpath }), ustarHardLink(name, "p")]),
      ],
    ])("a name that is not ASCII, %s", async (_, entry, link) => {
      for (const name of ["caf\u00e9", "cafe\u0301"]) {
        const archive = tar(...entry(name), link("hard", name));
        using dir = tempDir("archive-hard-link-pax", {});
        expect(await archive.extract(String(dir))).toBe(2);
        const other = readdirSync(String(dir)).find(it => it !== "hard")!;
        expect(sameFiles(dir, [other, "hard"])).toEqual({ [other]: other, hard: other });
        expect((await archive.files()).size).toBe(2);
        expect(inspected(archive)).toBe(2);
      }
    });

    test("a name in the prefix field", async () => {
      const prefixed = (header: Buffer, prefix: string) => {
        header.write(prefix, 345);
        header.write("        ", 148);
        let sum = 0;
        for (let i = 0; i < 512; i++) sum += header[i];
        header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
        return header;
      };
      const archive = tar(
        prefixed(ustarHeader("a", 1), "in/a/prefix"),
        padded(Buffer.from("x")),
        prefixed(ustarHardLink("h", "in/a/prefix/a"), "other"),
      );
      using dir = tempDir("archive-hard-link-prefix", {});
      expect(await archive.extract(String(dir))).toBe(2);
      expect(sameFiles(dir, ["in/a/prefix/a", "other/h"])).toEqual({
        "in/a/prefix/a": "in/a/prefix/a",
        "other/h": "in/a/prefix/a",
      });
      expect([...(await archive.files()).keys()]).toEqual(["in/a/prefix/a", "other/h"]);
    });

    test.skipIf(isWindows)("symlinks tell the files of the archive from what was there", async () => {
      using dir = tempDir("archive-hard-link-written", { s: "old", keep: "old" });
      const archive = tar(
        file("a"),
        file("x"),
        ustarHardLink("h", "a"),
        ustarSymlink("s", "a"),
        ustarSymlink("x", "a"),
        ustarSymlink("h", "x"),
      );
      expect(await archive.extract(String(dir))).toBe(4);
      expect(readlinkSync(join(String(dir), "s"))).toBe("a");
      expect(sameFiles(dir, ["a", "x", "h", "keep"])).toEqual({ a: "a", x: "x", h: "a", keep: "keep" });
    });

    test("files() gives one the bytes of its file without a copy", async () => {
      const data = Buffer.alloc(4 * 1024 * 1024, "x");
      const archive = tar(ustarEntry("big", data), ustarHardLink("hard", "big"), ustarHardLink("again", "hard"));
      const files = await archive.files();
      expect([...files.keys()]).toEqual(["big", "hard", "again"]);
      for (const name of ["hard", "again"]) {
        const hard = files.get(name)!;
        expect({ name: hard.name, size: hard.size }).toEqual({ name, size: data.length });
        expect(data.equals(await hard.bytes())).toBe(true);
        expect(estimateShallowMemoryUsageOf(hard)).toBeLessThan(1024);
      }
      expect(estimateShallowMemoryUsageOf(files.get("big"))).toBeGreaterThanOrEqual(data.length);
    });

    // On Windows, the name of a file that another extraction is removing stays taken until that has closed it,
    // and `extract()` rejects with EPERM for the file or the hard link that it then cannot put there.
    test.skipIf(isWindows)(
      "extractions into one directory at the same time do not fail for each other's files",
      async () => {
        const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
        const archive = bytes(
          ...names.map(name => file(name)),
          ...names.map(name => ustarHardLink("h" + name, name)),
          ...names.map(name => ustarHardLink("d/h" + name, "h" + name)),
        );
        using dir = tempDir("archive-hard-link-concurrent", {});
        for (let round = 0; round < 5; round++) {
          const results = await Promise.allSettled(
            Array.from({ length: 6 }, () => new Bun.Archive(archive).extract(String(dir))),
          );
          expect(results.filter(result => result.status === "rejected").map(result => String(result.reason))).toEqual(
            [],
          );
        }
        // One alone, over what they left.
        expect(await new Bun.Archive(archive).extract(String(dir))).toBe(600);
        expect(sameFiles(dir, ["f7", "hf7", "d/hf7"])).toEqual({ f7: "f7", hf7: "f7", "d/hf7": "f7" });
      },
    );

    // A file system that has no hard links, or no more for a file.
    const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
    describe.skipIf(!isGlibc || !cc)("where the file system does not make one", () => {
      // With LINKAT_ERRNO, no hard link is made. Without it, a symlink takes the place of "out/a" before the
      // hard link "b" is made, and with LINKAT_BY_NAME no open file is linked.
      const shimSource = `
        #define _GNU_SOURCE
        #include <dlfcn.h>
        #include <errno.h>
        #include <stdlib.h>
        #include <string.h>
        #include <unistd.h>
        int linkat(int from, const char *target, int to, const char *path, int flags) {
          static int (*real)(int, const char *, int, const char *, int);
          static int swapped;
          if (getenv("LINKAT_ERRNO")) {
            errno = atoi(getenv("LINKAT_ERRNO"));
            return -1;
          }
          if (!real) real = dlsym(RTLD_NEXT, "linkat");
          int by_name = target[0] != 0 && strncmp(target, "/proc/", 6) != 0;
          if (!by_name && getenv("LINKAT_BY_NAME")) {
            errno = ENOENT;
            return -1;
          }
          if (!swapped && strcmp(path, "b") == 0) {
            swapped = 1;
            unlink("out/a");
            symlink("../outside", "out/a");
          }
          return real(from, target, to, path, flags);
        }
      `;
      let shims: ReturnType<typeof tempDir> | undefined;
      beforeAll(async () => {
        if (!isGlibc || !cc) return;
        shims = tempDir("archive-hard-link-shim", { "shim.c": shimSource });
        await using proc = Bun.spawn({
          cmd: [cc, "-shared", "-fPIC", "-o", join(String(shims), "shim.so"), join(String(shims), "shim.c"), "-ldl"],
          env: bunEnv,
          stdout: "ignore",
          stderr: "pipe",
        });
        const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited]);
        expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
      });
      afterAll(() => shims?.[Symbol.dispose]());

      const fixture = {
        "extract.ts": `
          import { readFileSync, readdirSync, statSync } from "node:fs";
          const count = await new Bun.Archive(readFileSync("archive.tar"))
            .extract("out")
            .catch(e => (e.code ? e.code + " " + e.path + ": " : "") + e.message);
          const files = Object.fromEntries(
            readdirSync("out", { recursive: true })
              .sort()
              .map(name => [name, statSync("out/" + name)])
              .filter(([, stat]) => stat.isFile())
              .map(([name, stat]) => [
                name,
                [stat.nlink, (stat.mode & 0o777).toString(8), stat.size, Math.round(stat.mtimeMs / 1000)],
              ]),
          );
          console.log(JSON.stringify({ count, files, a: files.a[2] < 100 ? readFileSync("out/a", "utf8") : "" }));
        `,
      };
      async function extractWith(dir: string, env: Record<string, string>, archive: Buffer) {
        const shim = join(String(shims), "shim.so");
        writeFileSync(join(dir, "archive.tar"), archive);
        await using proc = Bun.spawn({
          cmd: [bunExe(), "extract.ts"],
          env: {
            ...bunEnv,
            LD_PRELOAD: [shim, bunEnv.LD_PRELOAD].filter(Boolean).join(":"),
            ...env,
          },
          cwd: dir,
          stdout: "pipe",
          stderr: "pipe",
        });
        const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
        expect({ stdout: stdout.slice(0, 1), stderr, exitCode }).toEqual({ stdout: "{", stderr: "", exitCode: 0 });
        return JSON.parse(stdout);
      }
      const extractWithout = (dir: string, errno: number, archive: Buffer) =>
        extractWith(dir, { LINKAT_ERRNO: String(errno) }, archive);
      const header = (name: string, type: string, mtime: number) =>
        ustarHeader(name, type === "0" ? 1 : 0, type, {
          mode: Buffer.from("0000640\0"),
          mtime: Buffer.from(mtime.toString(8).padStart(11, "0") + "\0"),
        });
      const link = (name: string, target: string, mtime: number) => {
        const h = header(name, "1", mtime);
        h.write(target, 157);
        h.write("        ", 148);
        let sum = 0;
        for (let i = 0; i < 512; i++) sum += h[i];
        h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
        return h;
      };

      // EXDEV, EACCES, EPERM, EOPNOTSUPP, ENOSYS, EMLINK
      test.concurrent.each([18, 13, 1, 95, 38, 31])("it is a copy after errno %d", async errno => {
        using dir = tempDir("archive-hard-link-copy", fixture);
        const archive = bytes(
          header("a", "0", 1_000_000),
          padded(Buffer.from("x")),
          link("h", "a", 2_000_000),
          link("d/h", "h", 3_000_000),
        );
        expect(await extractWithout(String(dir), errno, archive)).toEqual({
          count: 3,
          files: { a: [1, "640", 1, 1_000_000], "d/h": [1, "640", 1, 3_000_000], h: [1, "640", 1, 2_000_000] },
          a: "x",
        });
      });

      // EIO
      test("extract() rejects after another errno", async () => {
        using dir = tempDir("archive-hard-link-eio", fixture);
        const archive = bytes(file("a"), ustarHardLink("h", "a"));
        expect(await extractWithout(String(dir), 5, archive)).toEqual({
          count: expect.stringMatching(/^EIO h: /),
          files: { a: [1, "644", 1, 0] },
          a: "a",
        });
      });

      test("the copies add up to no more than the archive can hold", async () => {
        using dir = tempDir("archive-hard-link-budget", fixture);
        // 33 MiB of nothing, three times, from 3 KiB: 64 MiB is the least that an archive can hold.
        const archive = bytes(
          oldGnuSparseEntry("a", 33 * 1024 * 1024, []),
          ustarHardLink("h1", "a"),
          ustarHardLink("h2", "a"),
        );
        const { count, files } = await extractWithout(String(dir), 95, archive);
        expect({ count, files: Object.keys(files) }).toEqual({
          count: "The archive has too many hard links",
          files: ["a", "h1"],
        });
      });

      // Somebody else who writes to the destination puts a symlink in the place of a file, between the look
      // at the file and the hard link to it. A kernel makes a hard link to a symlink.
      test.concurrent.each([
        // Linux links the file that it has open, whatever its name has become.
        ["the open file", {}, { count: 5, b: "file x", same: true }],
        // Without `/proc` and the capability, and on other systems, the link is by name.
        ["its name", { LINKAT_BY_NAME: "1" }, { count: 4, b: "none", same: false }],
      ])(
        "no symlink that takes the place of the file gets another name, with a link to %s",
        async (_, env, expected) => {
          using dir = tempDir("archive-hard-link-swap", {
            "outside": "outside",
            "extract.ts": `
            import { lstatSync, readFileSync, readlinkSync } from "node:fs";
            const count = await new Bun.Archive(readFileSync("archive.tar")).extract("out");
            const stat = name => lstatSync("out/" + name, { throwIfNoEntry: false });
            const b = stat("b");
            console.log(JSON.stringify({
              count,
              a: readlinkSync("out/a"),
              b: !b ? "none" : b.isSymbolicLink() ? "symlink" : "file " + readFileSync("out/b", "utf8"),
              same: b?.ino === stat("keep").ino,
              ok: stat("ok").nlink,
              outside: lstatSync("outside").nlink,
            }));
          `,
          });
          const archive = bytes(
            file("a", "x"),
            ustarHardLink("keep", "a"),
            ustarHardLink("b", "a"),
            file("ok"),
            ustarHardLink("ok2", "ok"),
          );
          expect(await extractWith(String(dir), env, archive)).toEqual({
            ...expected,
            a: "../outside",
            ok: 2,
            outside: 1,
          });
        },
      );
    });

    // It takes 260 MiB, and seconds where every byte of them is checked.
    test.skipIf(isDebug || isASAN)("there is a limit to the paths of the files that one can be to", async () => {
      // A megabyte of path each, of which 128 MiB are kept. Each entry is a gzip member of its own.
      const path = (index: number) => String(index).padStart(4, "0") + Buffer.alloc(1024 * 1024 - 64, "n").toString();
      const member = (...parts: Buffer[]) => Bun.gzipSync(Buffer.concat(parts));
      const files = Array.from({ length: 130 }, (_, index) => member(pax({ path: path(index) }), file("short", "")));
      const archive = (...entries: Buffer[]) =>
        new Bun.Archive(Buffer.concat([...files, ...entries, member(Buffer.alloc(1024))]));

      // One to a file whose path was kept is still made.
      const kept = archive(member(pax({ linkpath: path(0) }), ustarHardLink("h", "short")));
      expect((await kept.files()).size).toBe(131);

      // One that can be to a file whose path was not kept is not passed over.
      const left = archive(member(ustarHardLink("h", "nothing")), member(file("last", "")));
      expect(await left.files().catch(e => e.message)).toBe("The archive has too many hard links");
      // Then `Bun.inspect` counts the files, also those behind the hard link.
      expect(inspected(left)).toBe(131);
    });
  });

  describe("extract with glob patterns", () => {
    test("extracts only files matching glob pattern", async () => {
      const archive = new Bun.Archive({
        "src/index.ts": "export {}",
        "src/utils.ts": "export {}",
        "src/types.d.ts": "declare {}",
        "test/index.test.ts": "test()",
        "README.md": "# Hello",
        "package.json": "{}",
      });

      using dir = tempDir("archive-glob-pattern", {});
      const count = await archive.extract(String(dir), { glob: "**/*.ts" });

      // Should extract 4 .ts files (including .d.ts and .test.ts)
      expect(count).toBe(4);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/utils.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/types.d.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "test/index.test.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "README.md")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "package.json")).exists()).toBe(false);
    });

    test("extracts files matching any of multiple glob patterns", async () => {
      const archive = new Bun.Archive({
        "src/index.ts": "export {}",
        "lib/utils.js": "module.exports = {}",
        "test/test.ts": "test()",
        "README.md": "# Hello",
      });

      using dir = tempDir("archive-multi-glob", {});
      const count = await archive.extract(String(dir), { glob: ["src/**", "lib/**"] });

      expect(count).toBe(2);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "lib/utils.js")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "test/test.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "README.md")).exists()).toBe(false);
    });

    test("excludes files matching negative pattern", async () => {
      const archive = new Bun.Archive({
        "src/index.ts": "export {}",
        "src/index.test.ts": "test()",
        "src/utils.ts": "export {}",
        "src/utils.test.ts": "test()",
      });

      using dir = tempDir("archive-negative-pattern", {});
      // Use negative pattern to exclude test files
      const count = await archive.extract(String(dir), { glob: ["**", "!**/*.test.ts"] });

      expect(count).toBe(2);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/utils.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/index.test.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "src/utils.test.ts")).exists()).toBe(false);
    });

    test("excludes files matching any of multiple negative patterns", async () => {
      const archive = new Bun.Archive({
        "src/index.ts": "export {}",
        "src/index.test.ts": "test()",
        "__tests__/helper.ts": "helper",
        "node_modules/pkg/index.js": "module",
      });

      using dir = tempDir("archive-multi-negative", {});
      const count = await archive.extract(String(dir), {
        glob: ["**", "!**/*.test.ts", "!__tests__/**", "!node_modules/**"],
      });

      expect(count).toBe(1);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/index.test.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "__tests__/helper.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "node_modules/pkg/index.js")).exists()).toBe(false);
    });

    test("combines positive and negative glob patterns", async () => {
      const archive = new Bun.Archive({
        "src/index.ts": "export {}",
        "src/index.test.ts": "test()",
        "src/utils.ts": "export {}",
        "lib/helper.ts": "helper",
        "lib/helper.test.ts": "test()",
        "README.md": "# Hello",
      });

      using dir = tempDir("archive-glob-and-negative", {});
      const count = await archive.extract(String(dir), {
        glob: ["src/**", "lib/**", "!**/*.test.ts"],
      });

      expect(count).toBe(3);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/utils.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "lib/helper.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "src/index.test.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "lib/helper.test.ts")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "README.md")).exists()).toBe(false);
    });

    test("negative patterns apply to entries stored with a leading ./ or repeated separators", async () => {
      const tar = buildTarball([
        { name: "./node_modules/pkg/index.js", data: "module" },
        { name: "src//utils.test.ts", data: "test()" },
        { name: "src/index.ts", data: "export {}" },
      ]);

      using dir = tempDir("archive-glob-normalized-entry-paths", {});
      const count = await new Bun.Archive(tar).extract(String(dir), {
        glob: ["**", "!node_modules/**", "!**/*.test.ts"],
      });

      expect(count).toBe(1);
      expect(await Bun.file(join(String(dir), "src/index.ts")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "node_modules/pkg/index.js")).exists()).toBe(false);
      expect(await Bun.file(join(String(dir), "src/utils.test.ts")).exists()).toBe(false);
    });

    test.each([
      ["lib/**", ["./lib/a", "/lib/b", "x/../lib/c", "lib/../d"], ["lib/a", "lib/b", "lib/c"]],
      ["./lib/*", ["./lib/a", "/lib/b", "x/../lib/c"], ["lib/a", "lib/b", "lib/c"]],
      ["/lib/*", ["/lib/b"], []],
      ["!lib/**", ["lib/../d"], ["d"]],
      ["!././lib/*", ["lib/../d"], ["d"]],
      ["!x/**", ["./lib/a", "/lib/b", "x/../lib/c", "lib/../d"], ["d", "lib/a", "lib/b", "lib/c"]],
      ["!*/*/*", ["./lib/a", "/lib/b", "x/../lib/c", "lib/../d"], ["d", "lib/a", "lib/b", "lib/c"]],
      [
        ["lib/**", "!**/.*", "!**/.*/**"],
        ["./lib/a", "/lib/b", "x/../lib/c"],
        ["lib/a", "lib/b", "lib/c"],
      ],
      ["d", ["lib/../d"], ["d"]],
      ["./", [], []],
    ])("files() returns all that extract() writes with %p", async (glob, keys, written) => {
      const names = ["./lib/a", "/lib/b", "x/../lib/c", "lib/../d"];
      const archive = new Bun.Archive(buildTarball(names.map(name => ({ name, data: "" }))));
      using dir = tempDir("archive-glob-both", {});
      expect([...(await archive.files(glob)).keys()]).toEqual(keys);
      expect(await archive.extract(String(dir), { glob })).toBe(written.length);
      expect([...new Bun.Glob("**").scanSync(String(dir))].sort()).toEqual(written.map(it => join(it)));
    });

    test("extracts all files when no patterns are provided", async () => {
      const archive = new Bun.Archive({
        "file1.txt": "content1",
        "file2.txt": "content2",
      });

      using dir = tempDir("archive-no-patterns", {});
      const count = await archive.extract(String(dir), {});

      expect(count).toBe(2);
      expect(await Bun.file(join(String(dir), "file1.txt")).exists()).toBe(true);
      expect(await Bun.file(join(String(dir), "file2.txt")).exists()).toBe(true);
    });

    test("returns 0 when no files match glob pattern", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
        "other.md": "markdown",
      });

      using dir = tempDir("archive-no-match", {});
      const count = await archive.extract(String(dir), { glob: "**/*.ts" });

      expect(count).toBe(0);
    });
  });

  describe("concurrent operations", () => {
    test("multiple extract operations run correctly", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      using dir1 = tempDir("archive-concurrent-1", {});
      using dir2 = tempDir("archive-concurrent-2", {});
      using dir3 = tempDir("archive-concurrent-3", {});

      const [count1, count2, count3] = await Promise.all([
        archive.extract(String(dir1)),
        archive.extract(String(dir2)),
        archive.extract(String(dir3)),
      ]);

      expect(count1).toBeGreaterThan(0);
      expect(count2).toBeGreaterThan(0);
      expect(count3).toBeGreaterThan(0);

      expect(await Bun.file(join(String(dir1), "file.txt")).text()).toBe("content");
      expect(await Bun.file(join(String(dir2), "file.txt")).text()).toBe("content");
      expect(await Bun.file(join(String(dir3), "file.txt")).text()).toBe("content");
    });

    test("multiple blob operations run correctly", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      const [blob1, blob2, blob3] = await Promise.all([archive.blob(), archive.blob(), archive.blob()]);

      expect(blob1.size).toBe(blob2.size);
      expect(blob2.size).toBe(blob3.size);
    });

    test("mixed operations run correctly", async () => {
      const archive = new Bun.Archive({
        "file.txt": "content",
      });

      using dir = tempDir("archive-concurrent-mixed", {});

      const [blob, bytes, count] = await Promise.all([archive.blob(), archive.bytes(), archive.extract(String(dir))]);

      expect(blob).toBeInstanceOf(Blob);
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(count).toBeGreaterThan(0);
    });
  });

  describe("Bun.write with Archive", () => {
    test("writes archive to local file", async () => {
      const archive = new Bun.Archive({
        "hello.txt": "Hello, World!",
        "data.json": JSON.stringify({ foo: "bar" }),
      });

      using dir = tempDir("archive-bunwrite", {});
      const tarPath = join(String(dir), "test.tar");

      const bytesWritten = await Bun.write(tarPath, archive);
      expect(bytesWritten).toBeGreaterThan(0);

      // Verify the file was written
      expect(await Bun.file(tarPath).exists()).toBe(true);

      // Read it back and verify contents
      const readArchive = new Bun.Archive(await Bun.file(tarPath).bytes());
      const files = await readArchive.files();
      expect(files.size).toBe(2);
      expect(files.get("hello.txt")).toBeDefined();
      expect(await files.get("hello.txt")!.text()).toBe("Hello, World!");
      expect(await files.get("data.json")!.text()).toBe(JSON.stringify({ foo: "bar" }));
    });

    test("writes archive with nested directories", async () => {
      const archive = new Bun.Archive({
        "root.txt": "root file",
        "dir1/file1.txt": "file in dir1",
        "dir1/dir2/file2.txt": "file in dir1/dir2",
      });

      using dir = tempDir("archive-bunwrite-nested", {});
      const tarPath = join(String(dir), "nested.tar");

      await Bun.write(tarPath, archive);

      // Read it back
      const readArchive = new Bun.Archive(await Bun.file(tarPath).bytes());
      const files = await readArchive.files();
      expect(files.size).toBe(3);
      expect(await files.get("dir1/dir2/file2.txt")!.text()).toBe("file in dir1/dir2");
    });

    test("writes archive with binary content", async () => {
      const binaryData = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0xfe, 0xfd]);
      const archive = new Bun.Archive({
        "binary.bin": binaryData,
      });

      using dir = tempDir("archive-bunwrite-binary", {});
      const tarPath = join(String(dir), "binary.tar");

      await Bun.write(tarPath, archive);

      // Read it back
      const readArchive = new Bun.Archive(await Bun.file(tarPath).bytes());
      const files = await readArchive.files();
      const extractedBinary = await files.get("binary.bin")!.bytes();
      expect(extractedBinary).toEqual(binaryData);
    });

    test("writes archive to Bun.file()", async () => {
      const archive = new Bun.Archive({
        "test.txt": "test content",
      });

      using dir = tempDir("archive-bunwrite-file", {});
      const tarPath = join(String(dir), "test.tar");
      const bunFile = Bun.file(tarPath);

      await Bun.write(bunFile, archive);

      expect(await bunFile.exists()).toBe(true);
      const readArchive = new Bun.Archive(await bunFile.bytes());
      const files = await readArchive.files();
      expect(await files.get("test.txt")!.text()).toBe("test content");
    });
  });

  describe.concurrent("a slice of a Blob", () => {
    const tar = (name: string) => Buffer.concat([ustarEntry(name, Buffer.from(name)), Buffer.alloc(1024)]);
    const [before, inside, after] = ["before", "inside", "after"].map(tar);
    const slice = () => new Blob([before, inside, after]).slice(before.length, before.length + inside.length);
    const names = (bytes: Uint8Array) =>
      Buffer.from(bytes)
        .toString("latin1")
        .match(/before|inside|after/g);

    test.each([
      ["blob.slice()", async () => slice()],
      ["a slice of a slice", async () => new Blob([before, inside, after]).slice(1, -1).slice(2047, -2047)],
      ["new Blob([slice])", async () => new Blob([slice()])],
      ["new File([slice])", async () => new File([slice()], "a.tar")],
      ["new Response(slice).blob()", () => new Response(slice()).blob()],
    ])("%s is all that the archive holds", async (_, make) => {
      using dir = tempDir("archive-slice", {});
      const at = (name: string) => join(String(dir), name);
      const blob = await make();
      const archive = new Bun.Archive(blob);
      const gzipped = new Bun.Archive(blob, { compress: "gzip" });
      await Promise.all([
        Bun.Archive.write(at("blob"), blob),
        Bun.Archive.write(at("blob.gz"), blob, { compress: "gzip" }),
        Bun.Archive.write(at("archive"), archive),
        Bun.Archive.write(at("archive.gz"), gzipped),
        Bun.write(at("bun-write"), archive),
      ]);
      const written = {
        "bytes()": await archive.bytes(),
        "blob()": await (await archive.blob()).bytes(),
        "bytes(), gzip": Bun.gunzipSync(await gzipped.bytes()),
        "blob(), gzip": Bun.gunzipSync(await (await gzipped.blob()).bytes()),
        "write(blob)": readFileSync(at("blob")),
        "write(blob), gzip": Bun.gunzipSync(readFileSync(at("blob.gz"))),
        "write(archive)": readFileSync(at("archive")),
        "write(archive), gzip": Bun.gunzipSync(readFileSync(at("archive.gz"))),
        "Bun.write()": readFileSync(at("bun-write")),
      };
      expect(Object.entries(written).map(([how, bytes]) => [how, inside.equals(bytes) || names(bytes)])).toEqual(
        Object.keys(written).map(how => [how, true]),
      );
      expect({
        files: [...(await archive.files()).keys()],
        extract: [await archive.extract(at("all")), readdirSync(at("all"))],
        glob: [await archive.extract(at("glob"), { glob: "**" }), readdirSync(at("glob"))],
        inspect: Bun.inspect(archive),
      }).toEqual({
        files: ["inside"],
        extract: [1, ["inside"]],
        glob: [1, ["inside"]],
        inspect: Bun.inspect(new Bun.Archive(inside)),
      });
    });

    test.each([
      ["an empty slice", new Blob([inside]).slice(5, 5)],
      ["no bytes", new Uint8Array(0)],
    ])("an archive of %s is empty, and so is one of its blob()", async (_, data) => {
      using dir = tempDir("archive-empty", {});
      const archive = new Bun.Archive(data);
      const blob = await archive.blob();
      await Bun.Archive.write(join(String(dir), "written"), blob);
      expect({
        bytes: (await archive.bytes()).length,
        blob: blob.size,
        again: (await new Bun.Archive(blob).bytes()).length,
        written: readFileSync(join(String(dir), "written")).length,
      }).toEqual({ bytes: 0, blob: 0, again: 0, written: 0 });
    });

    test("of a file stays one in blob()", async () => {
      using dir = tempDir("archive-file-slice", { all: Buffer.concat([before, inside, after]) });
      const file = Bun.file(join(String(dir), "all")).slice(before.length, before.length + inside.length);
      expect(names(await (await new Bun.Archive(file).blob()).bytes())).toEqual(names(inside));
    });

    test("is all that goes to S3", async () => {
      const uploads: Uint8Array[] = [];
      await using bucket = Bun.serve({
        port: 0,
        async fetch(request) {
          uploads.push(await request.bytes());
          return new Response("", { headers: { etag: '"e"' } });
        },
      });
      const s3 = new Bun.S3Client({ accessKeyId: "t", secretAccessKey: "t", endpoint: bucket.url.href, bucket: "b" });
      const counts = [
        await Bun.write(s3.file("k"), new Bun.Archive(slice())),
        await Bun.write(s3.file("k"), slice()),
        await Bun.write(s3.file("k"), new Response(slice())),
        await s3.write("k", slice()),
      ];
      expect({ counts, uploads: uploads.map(bytes => inside.equals(bytes) || names(bytes)) }).toEqual({
        counts: Array(4).fill(inside.length),
        uploads: Array(4).fill(true),
      });
    });
  });

  // 1,032 times the size of the archive, which is as far as one layer goes, but not less than 64 MiB.
  describe.concurrent("gzip inside gzip", () => {
    const MiB = 2 ** 20;
    const floor = 64 * MiB;
    const gzip = (bytes: Uint8Array) => Buffer.from(Bun.gzipSync(bytes));
    const tooLarge = (limit: number) =>
      `The gzip layers inside the first one decompress to more than ${limit} bytes, the most that is read from an archive of this size`;
    // A file, then zeros up to `length`. One member to a MiB, as compressing them all takes long.
    const zeros = gzip(Buffer.alloc(MiB));
    function gzippedTar(length: number) {
      const file = ustarEntry("file", Buffer.from("x"));
      const rest = length - file.length;
      return Buffer.concat([gzip(file), ...Array(Math.floor(rest / MiB)).fill(zeros), gzip(Buffer.alloc(rest % MiB))]);
    }
    const files = (bytes: Uint8Array) =>
      new Bun.Archive(bytes).files().then(
        files => [...files.keys()],
        e => e.message,
      );

    test("is read up to 64 MiB", async () => {
      expect(await Promise.all([floor, floor + 1].map(length => files(gzip(gzippedTar(length)))))).toEqual([
        ["file"],
        tooLarge(floor),
      ]);
    });

    test("is read further in a longer archive", async () => {
      const size = 129 * 512;
      // What follows the outer layer is not read, but it is part of the archive.
      const padded = (bytes: Buffer) => Buffer.concat([bytes, Buffer.alloc(size - bytes.length, "-")]);
      const lengths = [size * 1032, size * 1032 + 1];
      expect(await Promise.all(lengths.map(length => files(padded(gzip(gzippedTar(length))))))).toEqual([
        ["file"],
        tooLarge(size * 1032),
      ]);
    });

    // The longest extra field there is.
    function withExtraField(member: Buffer) {
      const header = Buffer.from(member.subarray(0, 10)).fill(4, 3, 4);
      return Buffer.concat([header, Buffer.from([0xff, 0xff]), Buffer.alloc(0xffff), member.subarray(10)]);
    }

    test.each([
      ["behind the tar", ustarEntry("file", Buffer.from("x")), Infinity],
      ["inside the header of the next layer", withExtraField(gzippedTar(2048)), 0x10000],
    ])("counts the layers in the middle (%s)", async (_, contents, at) => {
      const emptyMembers = Array(floor / 0x10000).fill(gzip(withExtraField(gzip(Buffer.alloc(0)))));
      const [before, after] = [contents.subarray(0, at), contents.subarray(at)].map(part => gzip(gzip(part)));
      expect(await files(gzip(Buffer.concat([before, ...emptyMembers, after])))).toBe(tooLarge(floor));
    });

    test.each([
      ["without a glob", undefined],
      ["with a glob", { glob: "**" }],
    ] as const)("extract() stops there too (%s)", async (_, options) => {
      using dir = tempDir("archive-inner-layers", {});
      const archive = new Bun.Archive(gzip(gzippedTar(floor + 512)));
      expect(await archive.extract(String(dir), options).catch(e => e.message)).toBe("ReadError");
    });

    test("one layer has no such limit", async () => {
      expect(await files(gzippedTar(floor + 512))).toEqual(["file"]);
    });
  });

  describe("TypeScript types", () => {
    test("valid archive options", () => {
      const files = { "hello.txt": "Hello, World!" };

      // Valid: no options (no compression)
      new Bun.Archive(files);

      // Valid: empty options (also no compression)
      new Bun.Archive(files, {});

      // Valid: explicit gzip compression
      new Bun.Archive(files, { compress: "gzip" });

      // Valid: gzip with level
      new Bun.Archive(files, { compress: "gzip", level: 9 });
    });

    test("invalid archive options throw TypeScript errors", () => {
      // This test verifies that invalid options produce TypeScript errors
      // The @ts-expect-error directives are checked at compile time
      // We use a never-executed function to avoid runtime errors for "zstd"
      const _typeCheck = () => {
        const files = { "hello.txt": "Hello, World!" };
        // @ts-expect-error - invalid compression type (this throws at runtime)
        new Bun.Archive(files, { compress: "zstd", level: 9 });
      };
      // Just verify the type checks pass - don't actually run the code
      expect(_typeCheck).toBeDefined();
    });

    test("level without compress is TypeScript error but no runtime error", async () => {
      const files = { "hello.txt": "Hello, World!" };

      const archive = new Bun.Archive(files, { level: 9 });

      // Should not throw at runtime - level is silently ignored, no compression used
      expect(archive).toBeInstanceOf(Bun.Archive);

      // Verify it produces uncompressed output (same as empty options)
      const uncompressedArchive = new Bun.Archive(files, {});
      const bytes = await archive.bytes();
      const uncompressedBytes = await uncompressedArchive.bytes();
      expect(bytes.length).toBe(uncompressedBytes.length);
    });
  });
});
