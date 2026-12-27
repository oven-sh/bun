import { dlopen } from "bun:ffi";
import { estimateShallowMemoryUsageOf } from "bun:jsc";
import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import {
  bunEnv,
  bunExe,
  bunRun,
  gc,
  getMaxFD,
  isASAN,
  isDebug,
  isFreeBSD,
  isGlibc,
  isIntelMacOS,
  isLinux,
  isMacOS,
  isPosix,
  isWindows,
  MAX_PATH_BYTES,
  tempDir,
  tempDirWithFiles,
  tmpdirSync,
} from "harness";
import { once } from "node:events";
import fs, {
  closeSync,
  constants,
  copyFileSync,
  createReadStream,
  createWriteStream,
  Dir,
  Dirent,
  existsSync,
  fdatasync,
  fdatasyncSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  mkdtemp,
  mkdtempSync,
  openAsBlob,
  openSync,
  promises,
  readdirSync,
  readFile,
  readFileSync,
  readlinkSync,
  readSync,
  readvSync,
  realpathSync,
  renameSync,
  rmdir,
  rmdirSync,
  rmSync,
  statfsSync,
  Stats,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
  writevSync,
} from "node:fs";
import * as os from "node:os";
import path, { basename, dirname, relative, resolve } from "node:path";
import { getDefaultHighWaterMark, setDefaultHighWaterMark } from "node:stream";
import { inspect, promisify } from "node:util";

import _promises, { type FileHandle } from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnSync } from "bun";
import { mkfifo } from "mkfifo";
import { ReadStream as ReadStream_, WriteStream as WriteStream_ } from "./export-from.js";
import { ReadStream as ReadStreamStar_, WriteStream as WriteStreamStar_ } from "./export-star-from.js";
import { traceOf, rows as utf8StreamCallOrders } from "./fs-utf8stream-call-orders-fixture.cjs";

const Buffer = globalThis.Buffer || Uint8Array;

if (!import.meta.dir) {
  //@ts-expect-error
  import.meta.dir = ".";
}

function mkdirForce(path: string) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
}

function tmpdirTestMkdir(): string {
  const now = Date.now().toString() + Math.random().toString(16).slice(2, 10);
  const tempdir = `${tmpdir()}/fs.test.ts/${now}/1234/hi`;
  expect(existsSync(tempdir), `tempdir ${tempdir} should not exist`).toBe(false);
  const res = mkdirSync(tempdir, { recursive: true });
  if (!res?.includes(now)) {
    expect(res).toInclude("fs.test.ts");
  }
  // res is the first directory created (the ${now} segment). Check the last
  // path segment rather than a "1234" substring, which can occur in Date.now().
  expect(path.basename(res!)).not.toBe("1234");
  expect(path.basename(res!)).not.toBe("hi");
  expect(existsSync(tempdir)).toBe(true);
  return tempdir;
}

it("fs.statSync reads a Uint8Array path that is transferred while options are read", () => {
  using dir = tempDir("fs-statsync-typed-array-path", { "target.txt": "bun" });
  const encoded = new TextEncoder().encode(join(String(dir), "target.txt"));
  const pathBuffer = Buffer.from(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  const arrayBuffer = pathBuffer.buffer as ArrayBuffer;
  const stats = statSync(pathBuffer, {
    get throwIfNoEntry() {
      new Uint8Array(arrayBuffer.transfer()).fill(0);
      return true;
    },
  });
  expect(arrayBuffer.detached).toBe(true);
  expect(stats!.isFile()).toBe(true);
});

it.skipIf(isWindows)("fs.chmodSync applies mode bits above 0o777", () => {
  using dir = tempDir("fs-chmod-special-bits", {});
  const dirPath = join(String(dir), "subdir");
  mkdirSync(dirPath);
  fs.chmodSync(dirPath, 0o1777);
  expect(statSync(dirPath).mode & 0o7777).toBe(0o1777);
  fs.chmodSync(dirPath, "1755");
  expect(statSync(dirPath).mode & 0o7777).toBe(0o1755);
});

it.concurrent("fs.writeFile(1, data) should work when its inherited", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "fs-writeFile-1-fixture.js"), "1"],
    env: bunEnv,
    stdio: ["inherit", "pipe", "inherit"],
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  if (exitCode !== 0) throw new Error("Command failed:\n" + stdout);
  expect(exitCode).toBe(0);
});

it.concurrent("fs.writeFile(2, data) should work when its inherited", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "fs-writeFile-1-fixture.js"), "2"],
    env: bunEnv,
    stdio: ["inherit", "pipe", "inherit"],
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  if (exitCode !== 0) throw new Error("Command failed:\n" + stdout);
  expect(exitCode).toBe(0);
});

it.concurrent("fs.writeFile(/dev/null, data) should work", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "fs-writeFile-1-fixture.js"), os.devNull],
    env: bunEnv,
    stdio: ["inherit", "pipe", "inherit"],
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  if (exitCode !== 0) throw new Error("Command failed:\n" + stdout);
  expect(exitCode).toBe(0);
});

it("fs.openAsBlob", async () => {
  expect((await openAsBlob(import.meta.path)).size).toBe(statSync(import.meta.path).size);
});

it("writing to 1, 2 are possible", () => {
  expect(fs.writeSync(1, Buffer.from("\nhello-stdout-test\n"))).toBe(19);
  expect(fs.writeSync(2, Buffer.from("\nhello-stderr-test\n"))).toBe(19);
});

describe("test-fs-assert-encoding-error", () => {
  const testPath = join(tmpdirSync(), "assert-encoding-error");
  const options: any = "test";
  const expectedError = expect.objectContaining({
    code: "ERR_INVALID_ARG_VALUE",
    name: "TypeError",
  });

  it("readFile throws on invalid encoding", () => {
    expect(() => {
      fs.readFile(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("readFileSync throws on invalid encoding", () => {
    expect(() => {
      fs.readFileSync(testPath, options);
    }).toThrow(expectedError);
  });

  it("readdir throws on invalid encoding", () => {
    expect(() => {
      fs.readdir(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("readdirSync throws on invalid encoding", () => {
    expect(() => {
      fs.readdirSync(testPath, options);
    }).toThrow(expectedError);
  });

  it("readlink throws on invalid encoding", () => {
    expect(() => {
      fs.readlink(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("readlinkSync throws on invalid encoding", () => {
    expect(() => {
      fs.readlinkSync(testPath, options);
    }).toThrow(expectedError);
  });

  it("writeFile throws on invalid encoding", () => {
    expect(() => {
      fs.writeFile(testPath, "data", options, () => {});
    }).toThrow(expectedError);
  });

  it("writeFileSync throws on invalid encoding", () => {
    expect(() => {
      fs.writeFileSync(testPath, "data", options);
    }).toThrow(expectedError);
  });

  it("appendFile throws on invalid encoding", () => {
    expect(() => {
      fs.appendFile(testPath, "data", options, () => {});
    }).toThrow(expectedError);
  });

  it("appendFileSync throws on invalid encoding", () => {
    expect(() => {
      fs.appendFileSync(testPath, "data", options);
    }).toThrow(expectedError);
  });

  it("watch throws on invalid encoding", () => {
    expect(() => {
      fs.watch(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("realpath throws on invalid encoding", () => {
    expect(() => {
      fs.realpath(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("realpathSync throws on invalid encoding", () => {
    expect(() => {
      fs.realpathSync(testPath, options);
    }).toThrow(expectedError);
  });

  it("mkdtemp throws on invalid encoding", () => {
    expect(() => {
      fs.mkdtemp(testPath, options, () => {});
    }).toThrow(expectedError);
  });

  it("mkdtempSync throws on invalid encoding", () => {
    expect(() => {
      fs.mkdtempSync(testPath, options);
    }).toThrow(expectedError);
  });

  it("ReadStream throws on invalid encoding", () => {
    expect(() => {
      // @ts-expect-error
      fs.ReadStream(testPath, options);
    }).toThrow(expectedError);
  });

  it("WriteStream throws on invalid encoding", () => {
    expect(() => {
      // @ts-expect-error
      fs.WriteStream(testPath, options);
    }).toThrow(expectedError);
  });
});

it("fs.readv returns object", async done => {
  const fd = await promisify(fs.open)(import.meta.path, "r");
  const buffers = [Buffer.alloc(10), Buffer.alloc(10)];
  fs.readv(fd, buffers, 0, (err, bytesRead, output) => {
    promisify(fs.close)(fd);
    if (err) {
      done(err);
      return;
    }

    expect(bytesRead).toBe(20);
    expect(output).toEqual(buffers);
    done();
  });
});

it("fs.writev returns object", async done => {
  await using outpath = tempDir("fswritevtest", { "a.txt": "b" });
  const fd = await promisify(fs.open)(join(String(outpath), "b.txt"), "w");
  const buffers = [Buffer.alloc(10), Buffer.alloc(10)];
  fs.writev(fd, buffers, 0, (err, bytesWritten, output) => {
    promisify(fs.close)(fd);
    if (err) {
      done(err);
      return;
    }

    expect(bytesWritten).toBe(20);
    expect(output).toEqual(buffers);
    done();
  });
});

describe("FileHandle", () => {
  it("FileHandle#read returns object", async () => {
    await using fd = await fs.promises.open(__filename);
    const buf = Buffer.alloc(10);
    expect(await fd.read(buf, 0, 10, 0)).toEqual({ bytesRead: 10, buffer: buf });
  });

  it("FileHandle#readv returns object", async () => {
    await using fd = await fs.promises.open(__filename);
    const buffers = [Buffer.alloc(10), Buffer.alloc(10)];
    expect(await fd.readv(buffers, 0)).toEqual({ bytesRead: 20, buffers });
  });

  it("FileHandle#write throws EBADF when closed", async () => {
    let handle: FileHandle;
    let spy;
    {
      await using fd = await fs.promises.open(__filename);
      handle = fd;
      spy = spyOn(handle, "close");
      const buffers = [Buffer.alloc(10), Buffer.alloc(10)];
      expect(await fd.readv(buffers, 0)).toEqual({ bytesRead: 20, buffers });
    }
    expect(handle.close).toHaveBeenCalled();
    expect(async () => await handle.read(Buffer.alloc(10))).toThrow("file closed");
  });

  it("FileHandle#write returns object", async () => {
    await using fd = await fs.promises.open(`${tmpdir()}/${Date.now()}.writeFile.txt`, "w");
    const buf = Buffer.from("test");
    expect(await fd.write(buf, 0, 4, 0)).toEqual({ bytesWritten: 4, buffer: buf });
  });

  it("FileHandle#writev returns object", async () => {
    await using fd = await fs.promises.open(`${tmpdir()}/${Date.now()}.writeFile.txt`, "w");
    const buffers = [Buffer.from("test"), Buffer.from("test")];
    expect(await fd.writev(buffers, 0)).toEqual({ bytesWritten: 8, buffers });
  });

  it("FileHandle#readFile returns buffer", async () => {
    await using fd = await fs.promises.open(__filename);
    const buf = await fd.readFile();
    expect(buf instanceof Buffer).toBe(true);
  });

  it("FileHandle#readableWebStream", async () => {
    await using fd = await fs.promises.open(__filename);
    const stream = fd.readableWebStream();
    const reader = stream.getReader();
    const chunk = await reader.read();
    expect(chunk.value instanceof Uint8Array).toBe(true);
    reader.releaseLock();
  });

  it("FileHandle#createReadStream", async () => {
    await using fd = await fs.promises.open(__filename);
    const readable = fd.createReadStream();
    const data = await new Promise(resolve => {
      let data = "";
      readable.on("data", chunk => {
        data += chunk;
      });
      readable.on("end", () => {
        resolve(data);
      });
    });

    expect(data).toBe(readFileSync(__filename, "utf8"));
  });

  it("FileHandle#writeFile", async () => {
    const path = `${tmpdir()}/${Date.now()}.writeFile.txt`;
    await using fd = await fs.promises.open(path, "w");
    await fd.writeFile("File written successfully");
    expect(readFileSync(path, "utf8")).toBe("File written successfully");
  });

  it("FileHandle#createWriteStream", async () => {
    const path = `${tmpdir()}/${Date.now()}.createWriteStream.txt`;
    {
      await using fd = await fs.promises.open(path, "w");
      const stream = fd.createWriteStream();

      await new Promise((resolve, reject) => {
        stream.on("error", e => {
          reject(e);
        });

        stream.on("finish", () => {
          resolve(true);
        });

        stream.write("Test file written successfully");
        stream.end();
      });
    }

    expect(readFileSync(path, "utf8")).toBe("Test file written successfully");
  });

  it("FileHandle#createWriteStream fixture 2", async () => {
    const path = `${tmpdir()}/${Date.now()}.createWriteStream.txt`;
    {
      await using fd = await fs.promises.open(path, "w");
      const stream = fd.createWriteStream();

      await new Promise((resolve, reject) => {
        stream.on("error", e => {
          reject(e);
        });

        stream.on("close", () => {
          resolve(true);
        });

        stream.write("Test file written successfully");
        stream.end();
      });
    }

    expect(readFileSync(path, "utf8")).toBe("Test file written successfully");
  });

  // Node.js closes a FileHandle's fd in its native finalizer and raises
  // ERR_INVALID_STATE (DEP0137 end-of-life) when the handle is collected
  // without close(). Bun must reclaim the fd and surface the same diagnostic.
  it.concurrent.skipIf(isWindows)(
    "FileHandle collected without close() closes the fd and raises ERR_INVALID_STATE",
    async () => {
      const fixture = /* js */ `
        const fsp = require("node:fs/promises");
        const fs = require("node:fs");
        const os = require("node:os");
        const path = require("node:path");
        const fdDir = process.platform === "darwin" ? "/dev/fd" : "/proc/self/fd";
        const nfds = () => fs.readdirSync(fdDir).length;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fh-gc-"));
        const N = 50;
        const diags = [];
        process.on("uncaughtException", e => diags.push({ code: e.code, message: e.message }));

        (async () => {
          const before = nfds();
          await (async () => {
            for (let i = 0; i < N; i++) await fsp.open(path.join(dir, "f" + i), "w");
          })();
          // force GC until every leaked fd is reclaimed and every diagnostic lands
          for (let i = 0; i < 40 && (nfds() - before > 0 || diags.length < N); i++) {
            Bun.gc(true);
            await new Promise(r => setTimeout(r, 25));
          }
          const afterGC = nfds();
          const sample = diags[0] ?? {};

          // properly closed handles must not trip the finalizer
          const marker = diags.length;
          await (async () => {
            for (let i = 0; i < N; i++) await (await fsp.open(path.join(dir, "g" + i), "w")).close();
          })();
          for (let i = 0; i < 10; i++) {
            Bun.gc(true);
            await new Promise(r => setTimeout(r, 25));
          }

          console.log(JSON.stringify({
            leakedAfterGC: afterGC - before,
            diagCount: diags.length,
            sampleCode: sample.code,
            sampleHasFd: typeof sample.message === "string" && sample.message.includes("File descriptor: "),
            falsePositives: diags.length - marker,
          }));
          fs.rmSync(dir, { recursive: true, force: true });
        })();
      `;
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", fixture],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ result: JSON.parse(stdout.trim()), stderr, exitCode }).toEqual({
        result: {
          leakedAfterGC: 0,
          diagCount: 50,
          sampleCode: "ERR_INVALID_STATE",
          sampleHasFd: true,
          falsePositives: 0,
        },
        stderr: expect.not.stringContaining("error"),
        exitCode: 0,
      });
    },
  );
});

it("fdatasyncSync", () => {
  const temp = tmpdir();
  const fd = openSync(join(temp, "test.blob"), "w", 0o664);
  fdatasyncSync(fd);
  closeSync(fd);
});

it("fdatasync", done => {
  const temp = tmpdir();
  const fd = openSync(join(temp, "test.blob"), "w", 0o664);
  fdatasync(fd, function () {
    done(...arguments);
    closeSync(fd);
  });
});

it("Dirent.name setter", () => {
  const dirent = Object.create(Dirent.prototype);
  expect(dirent.name).toBeUndefined();
  dirent.name = "hello";
  expect(dirent.name).toBe("hello");
});

it("writeFileSync should correctly resolve ../..", () => {
  const base = tmpdirSync();
  const path = join(base, "foo", "bar");
  mkdirSync(path, { recursive: true });
  const cwd = process.cwd();
  process.chdir(path);
  writeFileSync("../../test.txt", "hello");
  expect(readFileSync(join(base, "test.txt"), "utf8")).toBe("hello");
  process.chdir(cwd);
});

it("writeFileSync in append should not truncate the file", () => {
  const path = join(tmpdirSync(), "should-not-append.txt");
  var str = "";
  writeFileSync(path, "---BEGIN---");
  str += "---BEGIN---";
  for (let i = 0; i < 10; i++) {
    const line = "Line #" + i;
    str += line;
    writeFileSync(path, line, { flag: "a" });
  }
  expect(readFileSync(path, "utf8")).toBe(str);
});

describe("append with flag a+ writes at end of file", () => {
  const seed = "0123456789";
  const expected = "0123456789AB";

  it("writeFileSync", () => {
    const path = join(tmpdirSync(), "a-plus.txt");
    writeFileSync(path, seed);
    writeFileSync(path, "AB", { flag: "a+" });
    expect(readFileSync(path, "utf8")).toBe(expected);
  });

  it("promises.writeFile", async () => {
    const path = join(tmpdirSync(), "a-plus.txt");
    writeFileSync(path, seed);
    await promises.writeFile(path, "AB", { flag: "a+" });
    expect(readFileSync(path, "utf8")).toBe(expected);
  });

  it("appendFileSync", () => {
    const path = join(tmpdirSync(), "a-plus.txt");
    writeFileSync(path, seed);
    fs.appendFileSync(path, "AB", { flag: "a+" });
    expect(readFileSync(path, "utf8")).toBe(expected);
  });

  it("openSync + writeSync", () => {
    const path = join(tmpdirSync(), "a-plus.txt");
    writeFileSync(path, seed);
    const fd = openSync(path, "a+");
    try {
      writeSync(fd, "AB");
      // a+ (unlike a) also grants read access.
      const buf = Buffer.alloc(expected.length);
      expect(readSync(fd, buf, 0, buf.length, 0)).toBe(expected.length);
      expect(buf.toString()).toBe(expected);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(path, "utf8")).toBe(expected);
  });
});

it.concurrent("await readdir #3931", async () => {
  await using proc = Bun.spawn({
    cmd: [bunExe(), join(import.meta.dir, "./repro-3931.js")],
    env: bunEnv,
    cwd: import.meta.dir,
  });
  const exitCode = await proc.exited;
  expect(exitCode).toBe(0);
});

it("writeFileSync NOT in append SHOULD truncate the file", () => {
  const path = join(tmpdirSync(), "should-not-append.txt");

  for (let options of [{ flag: "w" }, { flag: undefined }, {}, undefined]) {
    writeFileSync(path, "---BEGIN---", options);
    var str = "---BEGIN---";
    expect(readFileSync(path, "utf8")).toBe(str);
    for (let i = 0; i < 10; i++) {
      const line = "Line #" + i;
      str = line;
      writeFileSync(path, line, options);
      expect(readFileSync(path, "utf8")).toBe(str);
    }
  }
});

// On Windows `fs.writeFileSync(path, ...)` opens via bun_sys::openat
// (NtCreateFile), so this exercises the O_CREAT/O_EXCL/O_TRUNC -> create
// disposition mapping in openat_windows_impl directly. On POSIX it is the
// plain openat(2) flag behavior. Every row matches Node.
describe("writeFileSync numeric open-flag matrix", () => {
  const { O_WRONLY, O_RDWR, O_CREAT, O_EXCL, O_TRUNC, O_APPEND } = constants;

  type Outcome = "ZZ23456789" | "ZZ" | "0123456789ZZ" | "ENOENT" | "EEXIST";
  const cases: [number, string, { exists: Outcome; missing: Outcome }][] = [
    // access | disposition flags ...           label                          over existing   over missing
    [O_WRONLY, "WRONLY", { exists: "ZZ23456789", missing: "ENOENT" }],
    [O_WRONLY | O_CREAT, "WRONLY|CREAT", { exists: "ZZ23456789", missing: "ZZ" }],
    [O_WRONLY | O_TRUNC, "WRONLY|TRUNC", { exists: "ZZ", missing: "ENOENT" }],
    [O_WRONLY | O_CREAT | O_TRUNC, "WRONLY|CREAT|TRUNC", { exists: "ZZ", missing: "ZZ" }],
    [O_WRONLY | O_CREAT | O_EXCL, "WRONLY|CREAT|EXCL", { exists: "EEXIST", missing: "ZZ" }],
    [O_WRONLY | O_CREAT | O_EXCL | O_TRUNC, "WRONLY|CREAT|EXCL|TRUNC", { exists: "EEXIST", missing: "ZZ" }],
    [O_RDWR, "RDWR", { exists: "ZZ23456789", missing: "ENOENT" }],
    [O_RDWR | O_CREAT, "RDWR|CREAT", { exists: "ZZ23456789", missing: "ZZ" }],
    [O_RDWR | O_TRUNC, "RDWR|TRUNC", { exists: "ZZ", missing: "ENOENT" }],
    [O_RDWR | O_CREAT | O_TRUNC, "RDWR|CREAT|TRUNC", { exists: "ZZ", missing: "ZZ" }],
    [O_RDWR | O_CREAT | O_EXCL, "RDWR|CREAT|EXCL", { exists: "EEXIST", missing: "ZZ" }],
    [O_RDWR | O_CREAT | O_EXCL | O_TRUNC, "RDWR|CREAT|EXCL|TRUNC", { exists: "EEXIST", missing: "ZZ" }],
    [O_WRONLY | O_APPEND, "WRONLY|APPEND", { exists: "0123456789ZZ", missing: "ENOENT" }],
    [O_WRONLY | O_CREAT | O_APPEND, "WRONLY|CREAT|APPEND", { exists: "0123456789ZZ", missing: "ZZ" }],
    [O_WRONLY | O_APPEND | O_TRUNC, "WRONLY|APPEND|TRUNC", { exists: "ZZ", missing: "ENOENT" }],
    [O_WRONLY | O_CREAT | O_APPEND | O_TRUNC, "WRONLY|CREAT|APPEND|TRUNC", { exists: "ZZ", missing: "ZZ" }],
  ];

  function probe(flag: number, seeded: boolean): string {
    using dir = tempDir("wf-flag-matrix", seeded ? { "f.txt": "0123456789" } : {});
    const p = join(String(dir), "f.txt");
    try {
      writeFileSync(p, "ZZ", { flag } as any);
      return readFileSync(p, "utf8");
    } catch (e: any) {
      return e.code;
    }
  }

  for (const [flag, name, expected] of cases) {
    it(`${name} (O_${name.replace(/\|/g, " | O_")})`, () => {
      expect({ exists: probe(flag, true), missing: probe(flag, false) }).toEqual(expected);
    });
  }
});

describe("writeFile with a non-truncating flag", () => {
  const flags = ["r+", "rs+", constants.O_RDWR];

  it.each(flags)("writeFileSync with flag %p overwrites in place", flag => {
    const path = join(tmpdirSync(), "in-place.txt");
    writeFileSync(path, "0123456789");
    writeFileSync(path, "ZZ", { flag } as any);
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  it.each(flags)("promises.writeFile with flag %p overwrites in place", async flag => {
    const path = join(tmpdirSync(), "in-place.txt");
    writeFileSync(path, "0123456789");
    await promises.writeFile(path, "ZZ", { flag });
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  it.each(flags)("fs.writeFile with flag %p overwrites in place", async flag => {
    const path = join(tmpdirSync(), "in-place.txt");
    writeFileSync(path, "0123456789");
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    fs.writeFile(path, "ZZ", { flag } as any, err => (err ? reject(err) : resolve()));
    await promise;
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  // An iterable `data` takes a separate slow path in fs.promises.
  it.each(["r+", "rs+"])("promises.writeFile of an async iterable with flag %p overwrites in place", async flag => {
    const path = join(tmpdirSync(), "in-place-async-iter.txt");
    writeFileSync(path, "0123456789");
    await promises.writeFile(
      path,
      (async function* () {
        yield "ZZ";
      })(),
      { flag },
    );
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  it.each(["r+", "rs+"])("promises.writeFile of a sync iterable with flag %p overwrites in place", async flag => {
    const path = join(tmpdirSync(), "in-place-sync-iter.txt");
    writeFileSync(path, "0123456789");
    await promises.writeFile(
      path,
      (function* () {
        yield "ZZ";
      })(),
      { flag },
    );
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  it.each(["w", "w+"])("promises.writeFile of an async iterable with flag %p still truncates", async flag => {
    const path = join(tmpdirSync(), "truncating-async-iter.txt");
    writeFileSync(path, "0123456789");
    await promises.writeFile(
      path,
      (async function* () {
        yield "ZZ";
      })(),
      { flag },
    );
    expect(readFileSync(path, "utf8")).toBe("ZZ");
  });

  it("writeFileSync on a file descriptor does not truncate", () => {
    const path = join(tmpdirSync(), "in-place-fd.txt");
    writeFileSync(path, "0123456789");
    const fd = openSync(path, "r+");
    try {
      writeFileSync(fd, "ZZ");
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(path, "utf8")).toBe("ZZ23456789");
  });

  it.each(["w", "w+"])("writeFileSync with flag %p still truncates", flag => {
    const path = join(tmpdirSync(), "truncating.txt");
    writeFileSync(path, "0123456789");
    writeFileSync(path, "ZZ", { flag });
    expect(readFileSync(path, "utf8")).toBe("ZZ");
  });
});

describe("appendFile honors an exclusive append flag", () => {
  it("appendFileSync with flag 'ax' fails with EEXIST on an existing file", () => {
    const path = join(tmpdirSync(), "exclusive.txt");
    writeFileSync(path, "0123456789");
    let err: any;
    try {
      fs.appendFileSync(path, "ZZ", { flag: "ax" });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("EEXIST");
    expect(err.syscall).toBe("open");
    expect(readFileSync(path, "utf8")).toBe("0123456789");
  });

  it("fs.appendFile with flag 'ax+' fails with EEXIST on an existing file", async () => {
    const path = join(tmpdirSync(), "exclusive-callback.txt");
    writeFileSync(path, "0123456789");
    const { promise, resolve } = Promise.withResolvers<any>();
    fs.appendFile(path, "ZZ", { flag: "ax+" }, err => resolve(err));
    const err = await promise;
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe("EEXIST");
    expect(err.syscall).toBe("open");
    expect(readFileSync(path, "utf8")).toBe("0123456789");
  });

  it("promises.appendFile with flag 'ax' rejects with EEXIST on an existing file", async () => {
    const path = join(tmpdirSync(), "exclusive-promise.txt");
    writeFileSync(path, "0123456789");
    await expect(promises.appendFile(path, "ZZ", { flag: "ax" })).rejects.toMatchObject({
      code: "EEXIST",
      syscall: "open",
    });
    expect(readFileSync(path, "utf8")).toBe("0123456789");
  });
});

describe("appendFile honors an explicit 'w' flag", () => {
  // Node: `if (!options.flag || isFd(path)) options.flag = 'a'`. An explicit
  // 'w'/'w+' must truncate; only the unset default becomes 'a'.
  it("appendFileSync with flag 'w' truncates instead of appending", () => {
    const path = join(tmpdirSync(), "append-w.txt");
    writeFileSync(path, "abc");
    fs.appendFileSync(path, "d", { flag: "w" });
    expect(readFileSync(path, "utf8")).toBe("d");
  });

  it("fs.appendFile with flag 'w' truncates instead of appending", async () => {
    const path = join(tmpdirSync(), "append-w-cb.txt");
    writeFileSync(path, "abc");
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException | null>();
    fs.appendFile(path, "d", { flag: "w" }, resolve);
    expect(await promise).toBeNull();
    expect(readFileSync(path, "utf8")).toBe("d");
  });

  it("promises.appendFile with flag 'w' truncates instead of appending", async () => {
    const path = join(tmpdirSync(), "append-w-promise.txt");
    writeFileSync(path, "abc");
    await promises.appendFile(path, "d", { flag: "w" });
    expect(readFileSync(path, "utf8")).toBe("d");
  });

  it("appendFileSync without a flag still defaults to appending", () => {
    const path = join(tmpdirSync(), "append-default.txt");
    writeFileSync(path, "abc");
    fs.appendFileSync(path, "d");
    expect(readFileSync(path, "utf8")).toBe("abcd");
    fs.appendFileSync(path, "e", {});
    expect(readFileSync(path, "utf8")).toBe("abcde");
  });
});

// A write that dies partway through must not leave the old tail sitting behind
// the bytes that did land. `ulimit -f 1` gives the child a 512 byte RLIMIT_FSIZE,
// and Linux's generic_write_checks() then clamps the write to the limit and fails
// the next one with EFBIG. Linux-only: BSD kernels reject the whole write instead,
// so the byte split is not portable.
describe.skipIf(!isLinux)("writeFileSync when the write fails partway", () => {
  const fixture = join(import.meta.dir, "fs-writeFile-write-error-fixture.js");

  async function runUnderFileSizeLimit(path: string, flag: string) {
    writeFileSync(path, Buffer.alloc(2000, "B"));
    await using proc = Bun.spawn({
      cmd: ["/bin/sh", "-c", `ulimit -f 1; exec "$0" "$1" "$2" "$3"`, bunExe(), fixture, path, flag],
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stderrHasError: stderr.includes("error:"), exitCode }).toEqual({ stderrHasError: false, exitCode: 0 });
    return JSON.parse(stdout);
  }

  it.each(["default", "w", "w+"])("with flag %p the file holds only what was written", async flag => {
    const path = join(tmpdirSync(), "write-error.bin");
    const { code, size, written, stale } = await runUnderFileSizeLimit(path, flag);
    expect({ code, stale, sizeIsOnlyWrittenBytes: size === written }).toEqual({
      code: "EFBIG",
      stale: 0,
      sizeIsOnlyWrittenBytes: true,
    });
  });

  // 512 new bytes over the head, the other 1488 untouched, and no resize.
  it("with flag 'r+' the rest of the file survives", async () => {
    const path = join(tmpdirSync(), "write-error-in-place.bin");
    const { code, size, written, stale } = await runUnderFileSizeLimit(path, "r+");
    expect({ code, size, written, stale }).toEqual({ code: "EFBIG", size: 2000, written: 512, stale: 1488 });
  });
});

// Writes at or above the preallocate threshold take the fallocate() path, which
// grows the file before the data lands. O_APPEND then writes past the grown end,
// leaving a hole of zeroes where the data belongs.
describe("writeFile with a preallocate-sized buffer", () => {
  const big = Buffer.alloc(3 * 1024 * 1024, "A");

  it("appends with flag 'a'", () => {
    const path = join(tmpdirSync(), "append-big.bin");
    writeFileSync(path, "HEADER");
    writeFileSync(path, big, { flag: "a" });
    const out = readFileSync(path);
    expect(out.subarray(0, 6).toString()).toBe("HEADER");
    expect(out.indexOf(0)).toBe(-1);
    expect(out.length).toBe(6 + big.length);
  });

  it("appends through a file descriptor opened with 'a'", () => {
    const path = join(tmpdirSync(), "append-big-fd.bin");
    writeFileSync(path, "HEADER");
    const fd = openSync(path, "a");
    try {
      writeFileSync(fd, big);
    } finally {
      closeSync(fd);
    }
    const out = readFileSync(path);
    expect(out.subarray(0, 6).toString()).toBe("HEADER");
    expect(out.indexOf(0)).toBe(-1);
    expect(out.length).toBe(6 + big.length);
  });

  it("keeps the tail of a larger file with flag 'r+'", () => {
    const path = join(tmpdirSync(), "in-place-big.bin");
    writeFileSync(path, Buffer.alloc(4 * 1024 * 1024, "B"));
    writeFileSync(path, big, { flag: "r+" });
    const out = readFileSync(path);
    expect(out.subarray(0, big.length).equals(big)).toBe(true);
    expect(out.indexOf("B")).toBe(big.length);
    expect(out.length).toBe(4 * 1024 * 1024);
  });

  it("truncates a larger file with the default flag", () => {
    const path = join(tmpdirSync(), "truncating-big.bin");
    writeFileSync(path, Buffer.alloc(4 * 1024 * 1024, "B"));
    writeFileSync(path, big);
    const out = readFileSync(path);
    expect(out.equals(big)).toBe(true);
  });
});

describe("copyFileSync", () => {
  it("should work for files < 128 KB", () => {
    const tempdir = tmpdirTestMkdir();

    // that don't exist
    copyFileSync(import.meta.path, tempdir + "/copyFileSync.js");
    expect(existsSync(tempdir + "/copyFileSync.js")).toBe(true);
    expect(readFileSync(tempdir + "/copyFileSync.js", "utf-8")).toBe(readFileSync(import.meta.path, "utf-8"));

    // that do exist
    copyFileSync(tempdir + "/copyFileSync.js", tempdir + "/copyFileSync.js1");
    writeFileSync(tempdir + "/copyFileSync.js1", "hello");
    copyFileSync(tempdir + "/copyFileSync.js1", tempdir + "/copyFileSync.js");

    expect(readFileSync(tempdir + "/copyFileSync.js", "utf-8")).toBe("hello");
  });

  it("should work for files > 128 KB ", () => {
    const tempdir = tmpdirTestMkdir();
    var buffer = new Int32Array(128 * 1024);
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = i % 256;
    }

    const hash = Bun.hash(buffer.buffer);
    writeFileSync(tempdir + "/copyFileSync.src.blob", buffer.buffer as any);

    expect(existsSync(tempdir + "/copyFileSync.dest.blob")).toBe(false);
    expect(existsSync(tempdir + "/copyFileSync.src.blob")).toBe(true);
    copyFileSync(tempdir + "/copyFileSync.src.blob", tempdir + "/copyFileSync.dest.blob");

    expect(Bun.hash(readFileSync(tempdir + "/copyFileSync.dest.blob"))).toBe(hash);
    buffer[0] = 255;
    writeFileSync(tempdir + "/copyFileSync.src.blob", buffer.buffer as any);
    copyFileSync(tempdir + "/copyFileSync.src.blob", tempdir + "/copyFileSync.dest.blob");
    expect(Bun.hash(readFileSync(tempdir + "/copyFileSync.dest.blob"))).toBe(Bun.hash(buffer.buffer));
  });

  it("constants are right", () => {
    expect(fs.constants.COPYFILE_EXCL).toBe(1);
    expect(fs.constants.COPYFILE_FICLONE).toBe(2);
    expect(fs.constants.COPYFILE_FICLONE_FORCE).toBe(4);
  });

  it("FICLONE option does not error ever", () => {
    const tempdir = tmpdirTestMkdir();

    // that don't exist
    copyFileSync(import.meta.path, tempdir + "/copyFileSync.js", fs.constants.COPYFILE_FICLONE);
    copyFileSync(import.meta.path, tempdir + "/copyFileSync.js", fs.constants.COPYFILE_FICLONE);
    copyFileSync(import.meta.path, tempdir + "/copyFileSync.js", fs.constants.COPYFILE_FICLONE);
  });

  it("COPYFILE_EXCL works", () => {
    const tempdir = tmpdirTestMkdir();

    // that don't exist
    copyFileSync(import.meta.path, tempdir + "/copyFileSync.js", fs.constants.COPYFILE_EXCL);
    expect(() => {
      copyFileSync(import.meta.path, tempdir + "/copyFileSync.js", fs.constants.COPYFILE_EXCL);
    }).toThrow();
  });

  it("throws ENOENT with syscall, path and dest for a destination in a missing directory", async () => {
    const tempdir = tmpdirTestMkdir();
    const src = import.meta.path;
    const dest = join(tempdir, "does-not-exist", "copyFileSync.js");
    const expected = expect.objectContaining({ code: "ENOENT", syscall: "copyfile", path: src, dest });
    expect(() => copyFileSync(src, dest)).toThrow(expected);
    await expect(promisify(fs.copyFile)(src, dest)).rejects.toThrow(expected);
    await expect(fs.promises.copyFile(src, dest)).rejects.toThrow(expected);
  });

  // CopyFileW fails with ERROR_BAD_NET_NAME (or ERROR_BAD_NETPATH); neither is
  // in the Win32→errno table, so this is the UNKNOWN path.
  it.if(isWindows)("throws for a destination on a nonexistent UNC share", async () => {
    const src = import.meta.path;
    const dest = "\\\\localhost\\bun-test-no-such-share$\\copyFileSync.js";
    const expected = expect.objectContaining({ code: "EUNKNOWN", syscall: "copyfile", errno: -4094, path: src, dest });
    expect(() => copyFileSync(src, dest)).toThrow(expected);
    await expect(promisify(fs.copyFile)(src, dest)).rejects.toThrow(expected);
    await expect(fs.promises.copyFile(src, dest)).rejects.toThrow(expected);
  });

  if (process.platform === "linux") {
    describe("should work when copyFileRange is not available", () => {
      it("on large files", () => {
        const tempdir = tmpdirTestMkdir();
        var buffer = new Int32Array(128 * 1024);
        for (let i = 0; i < buffer.length; i++) {
          buffer[i] = i % 256;
        }

        const hash = Bun.hash(buffer.buffer);
        const src = tempdir + "/copyFileSync.src.blob";
        const dest = tempdir + "/copyFileSync.dest.blob";

        writeFileSync(src, buffer.buffer as any);
        try {
          expect(existsSync(dest)).toBe(false);

          const { exitCode } = spawnSync({
            stdio: ["inherit", "inherit", "inherit"],
            cmd: [bunExe(), join(import.meta.dir, "./fs-fixture-copyFile-no-copy_file_range.js"), src, dest],
            env: {
              ...bunEnv,
              BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
            },
          });
          expect(exitCode).toBe(0);

          expect(Bun.hash(readFileSync(dest))).toBe(hash);
        } finally {
          rmSync(src, { force: true });
          rmSync(dest, { force: true });
        }
      });

      it("on small files", () => {
        const tempdir = tmpdirTestMkdir();
        var buffer = new Int32Array(1 * 1024);
        for (let i = 0; i < buffer.length; i++) {
          buffer[i] = i % 256;
        }

        const hash = Bun.hash(buffer.buffer);
        const src = tempdir + "/copyFileSync.src.blob";
        const dest = tempdir + "/copyFileSync.dest.blob";

        try {
          writeFileSync(src, buffer.buffer as any);

          expect(existsSync(dest)).toBe(false);

          const { exitCode } = spawnSync({
            stdio: ["inherit", "inherit", "inherit"],
            cmd: [bunExe(), join(import.meta.dir, "./fs-fixture-copyFile-no-copy_file_range.js"), src, dest],
            env: {
              ...bunEnv,
              BUN_CONFIG_DISABLE_COPY_FILE_RANGE: "1",
            },
          });
          expect(exitCode).toBe(0);

          expect(Bun.hash(readFileSync(dest))).toBe(hash);
        } finally {
          rmSync(src, { force: true });
          rmSync(dest, { force: true });
        }
      });
    });
  }
});

// On Windows, each work-pool thread converts the destination path in its own buffer, so each new thread is another
// chance to crash. The child raises the thread cap and follows every copy with a 1 MiB read to keep the pool
// spawning threads.
it.concurrent("copyFile to an empty destination path fails with ENOENT in the promise and callback APIs", async () => {
  using dir = tempDir("fs-copyfile-empty-dest", { "src.txt": "x", "srcdir/.keep": "" });
  const script = `
    const fs = require("fs");
    fs.writeFileSync("big.bin", Buffer.alloc(1 << 20));
    const busy = [];
    const code = promise => {
      busy.push(fs.promises.readFile("big.bin"));
      return promise.then(() => "resolved", e => e.code);
    };
    const codes = [];
    for (let i = 0; i < 32; i++) {
      codes.push(code(fs.promises.copyFile("src.txt", "")));
      codes.push(code(new Promise((resolve, reject) => fs.copyFile("src.txt", "", e => (e ? reject(e) : resolve())))));
    }
    console.log([...new Set(await Promise.all(codes))].join());
    console.log(await code(fs.promises.copyFile("srcdir", "")));
    await Promise.all(busy);
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, UV_THREADPOOL_SIZE: "32" },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
  // An error for the source is still reported first.
  expect(stdout).toBe(`ENOENT\n${isWindows ? "EPERM" : "ENOTSUP"}\n`);
  expect(exitCode).toBe(0);
});

describe("mkdirSync", () => {
  it.each([".", "./", ".."])("accepts %j, which exists, when recursive", path => {
    expect(mkdirSync(path, { recursive: true })).toBeUndefined();
  });

  it("should create a directory", () => {
    const now = Date.now().toString();
    const base = join(now, ".mkdirSync", "1234", "hi");
    const tempdir = `${tmpdir()}/${base}`;
    expect(existsSync(tempdir)).toBe(false);

    const res = mkdirSync(tempdir, { recursive: true });
    expect(res).toInclude(now);
    expect(res).not.toInclude(".mkdirSync");
    expect(existsSync(tempdir)).toBe(true);
  });

  it("should throw ENOENT for empty string", () => {
    expect(() => mkdirSync("", { recursive: true })).toThrow("no such file or directory");
    expect(() => mkdirSync("")).toThrow("no such file or directory");
  });

  it("throws for invalid options", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir2/foo/bar`;

    expect(() =>
      mkdirSync(
        path,
        // @ts-expect-error
        { recursive: "lalala" },
      ),
    ).toThrow("The \"options.recursive\" property must be of type boolean. Received type string ('lalala')");
  });
});

it("readdirSync on import.meta.dir", () => {
  const dirs = readdirSync(import.meta.dir);
  expect(dirs.length > 0).toBe(true);
  var match = false;
  gc(true);
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i] === import.meta.file) {
      match = true;
    }
  }
  gc(true);
  expect(match).toBe(true);
});

it("Dirent has the expected fields", () => {
  const dir = tmpdirSync();
  writeFileSync(join(dir, "file.txt"), "");
  const dirs = readdirSync(dir, { withFileTypes: true });
  expect(dirs.length).toBe(1);
  expect(dirs[0].name).toBe("file.txt");
  expect((dirs[0] as any).path).toBe(dir);
  expect(dirs[0].parentPath).toBe(dir);
});

it("promises.readdir on a large folder", async () => {
  const huge = tmpdirSync();
  for (let i = 0; i < 128; i++) {
    writeFileSync(join(huge, "file-" + i), "");
  }
  for (let j = 0; j < 4; j++) {
    const promises = await Promise.all([
      fs.promises.readdir(huge),
      fs.promises.readdir(huge),
      fs.promises.readdir(huge),
      fs.promises.readdir(huge),
    ]);

    for (let chunk of promises) {
      expect(chunk).toHaveLength(128);
      chunk.sort();

      let count = 0;
      for (let i = 0; i < 128; i++) {
        const current = chunk[i];
        if (!current.startsWith("file-")) {
          throw new Error("invalid file name");
        }

        const num = parseInt(current.slice(5));
        // @ts-expect-error
        count += !!(num >= 0 && num < 128);
      }

      expect(count).toBe(128);
    }
  }
  rmSync(huge, { force: true, recursive: true });
});

it("promises.readFile", async () => {
  expect(await fs.promises.readFile(import.meta.path, "utf-8")).toEqual(readFileSync(import.meta.path, "utf-8"));
  expect(await fs.promises.readFile(import.meta.path, { encoding: "latin1" })).toEqual(
    readFileSync(import.meta.path, { encoding: "latin1" }),
  );

  // We do this 20 times to check for any GC issues.
  for (let i = 0; i < 20; i++) {
    try {
      await fs.promises.readFile("/i-dont-exist", "utf-8");
      expect.unreachable();
    } catch (e: any) {
      expect(e).toBeInstanceOf(Error);
      expect(e.message).toBe("ENOENT: no such file or directory, open '/i-dont-exist'");
      expect(e.code).toBe("ENOENT");
      expect(e.errno).toBe(process.binding("uv").UV_ENOENT);
      expect(e.path).toBe("/i-dont-exist");
    }
  }
});

describe("promises.readFile", async () => {
  const nodeOutput = [
    {
      "encoding": "utf8",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [97, 115, 99, 105, 105],
      },
      "out": "ascii",
    },
    {
      "encoding": "utf8",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [
          117, 116, 102, 49, 54, 32, 240, 159, 141, 135, 32, 240, 159, 141, 136, 32, 240, 159, 141, 137, 32, 240, 159,
          141, 138, 32, 240, 159, 141, 139,
        ],
      },
      "out": "utf16 🍇 🍈 🍉 🍊 🍋",
    },
    {
      "encoding": "utf8",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [240, 159, 145, 141],
      },
      "out": "👍",
    },
    {
      "encoding": "utf-8",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [97, 115, 99, 105, 105],
      },
      "out": "ascii",
    },
    {
      "encoding": "utf-8",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [
          117, 116, 102, 49, 54, 32, 240, 159, 141, 135, 32, 240, 159, 141, 136, 32, 240, 159, 141, 137, 32, 240, 159,
          141, 138, 32, 240, 159, 141, 139,
        ],
      },
      "out": "utf16 🍇 🍈 🍉 🍊 🍋",
    },
    {
      "encoding": "utf-8",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [240, 159, 145, 141],
      },
      "out": "👍",
    },
    {
      "encoding": "utf16le",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [97, 0, 115, 0, 99, 0, 105, 0, 105, 0],
      },
      "out": "ascii",
    },
    {
      "encoding": "utf16le",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [
          117, 0, 116, 0, 102, 0, 49, 0, 54, 0, 32, 0, 60, 216, 71, 223, 32, 0, 60, 216, 72, 223, 32, 0, 60, 216, 73,
          223, 32, 0, 60, 216, 74, 223, 32, 0, 60, 216, 75, 223,
        ],
      },
      "out": "utf16 🍇 🍈 🍉 🍊 🍋",
    },
    {
      "encoding": "utf16le",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [61, 216, 77, 220],
      },
      "out": "👍",
    },
    {
      "encoding": "latin1",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [97, 115, 99, 105, 105],
      },
      "out": "ascii",
    },
    {
      "encoding": "latin1",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [117, 116, 102, 49, 54, 32, 60, 71, 32, 60, 72, 32, 60, 73, 32, 60, 74, 32, 60, 75],
      },
      "out": "utf16 <G <H <I <J <K",
    },
    {
      "encoding": "latin1",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [61, 77],
      },
      "out": "=M",
    },
    {
      "encoding": "binary",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [97, 115, 99, 105, 105],
      },
      "out": "ascii",
    },
    {
      "encoding": "binary",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [117, 116, 102, 49, 54, 32, 60, 71, 32, 60, 72, 32, 60, 73, 32, 60, 74, 32, 60, 75],
      },
      "out": "utf16 <G <H <I <J <K",
    },
    {
      "encoding": "binary",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [61, 77],
      },
      "out": "=M",
    },
    {
      "encoding": "base64",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [106, 199, 34],
      },
      "out": "asci",
    },
    {
      "encoding": "base64",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [186, 215, 245, 232, 97, 200, 36],
      },
      "out": "utf16GHIJA==",
    },
    {
      "encoding": "base64",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [],
      },
      "out": "",
    },
    {
      "encoding": "base64url",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [106, 199, 34],
      },
      "out": "asci",
    },
    {
      "encoding": "base64url",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [186, 215, 245, 232, 97, 200, 36],
      },
      "out": "utf16GHIJA",
    },
    {
      "encoding": "base64url",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [],
      },
      "out": "",
    },
    {
      "encoding": "hex",
      "text": "ascii",
      "correct": {
        "type": "Buffer",
        "data": [],
      },
      "out": "",
    },
    {
      "encoding": "hex",
      "text": "utf16 🍇 🍈 🍉 🍊 🍋",
      "correct": {
        "type": "Buffer",
        "data": [],
      },
      "out": "",
    },
    {
      "encoding": "hex",
      "text": "👍",
      "correct": {
        "type": "Buffer",
        "data": [],
      },
      "out": "",
    },
  ];

  it("& fs.promises.writefile encodes & decodes", async () => {
    const results: { encoding: BufferEncoding; text: string; correct: Buffer; out: string }[] = [];
    for (let encoding of ["utf8", "utf-8", "utf16le", "latin1", "binary", "base64", "base64url", "hex"] as const) {
      for (let text of ["ascii", "utf16 🍇 🍈 🍉 🍊 🍋", "👍"]) {
        const correct = Buffer.from(text, encoding);
        const outfile = join(
          tmpdir(),
          "promises.readFile-" + Date.now() + "-" + Math.random().toString(32) + "-" + encoding + ".txt",
        );
        writeFileSync(outfile, correct);
        const out = await fs.promises.readFile(outfile, encoding);
        {
          const { promise, resolve, reject } = Promise.withResolvers();

          fs.readFile(outfile, encoding, (err, data) => {
            if (err) reject(err);
            else resolve(data);
          });

          expect(await promise).toEqual(out);
        }

        expect(fs.readFileSync(outfile, encoding)).toEqual(out);
        await promises.rm(outfile, { force: true });

        expect(await promises.writeFile(outfile, text, encoding)).toBeUndefined();
        expect(await promises.readFile(outfile, encoding)).toEqual(out);
        promises.rm(outfile, { force: true });

        results.push({
          encoding,
          text,
          correct,
          out,
        });
      }
    }

    expect(JSON.parse(JSON.stringify(results, null, 2))).toEqual(nodeOutput);
  });
});

it("promises.readFile - UTF16 file path", async () => {
  const filename = `superduperduperdupduperdupersuperduperduperduperduperduperdupersuperduperduperduperduperduperdupersuperduperduperdupe-Bun-👍-${Date.now()}-${
    (Math.random() * 1024000) | 0
  }.txt`;
  const dest = join(tmpdir(), filename);
  await fs.promises.copyFile(import.meta.path, dest);
  const expected = readFileSync(import.meta.path, "utf-8");
  Bun.gc(true);
  for (let i = 0; i < 100; i++) {
    expect(await fs.promises.readFile(dest, "utf-8")).toEqual(expected);
  }
  Bun.gc(true);
});

it("promises.readFile - atomized file path", async () => {
  const filename = `superduperduperdupduperdupersuperduperduperduperduperduperdupersuperduperduperduperduperduperdupersuperduperduperdupe-Bun-👍-${Date.now()}-${
    (Math.random() * 1024000) | 0
  }.txt`;
  const destInput = join(tmpdir(), filename);
  // Force it to become an atomized string by making it a property access
  const dest: string = (
    {
      [destInput]: destInput,
      boop: 123,
    } as const
  )[destInput] as string;
  await fs.promises.copyFile(import.meta.path, dest);
  const expected = readFileSync(import.meta.path, "utf-8");
  Bun.gc(true);
  for (let i = 0; i < 100; i++) {
    expect(await fs.promises.readFile(dest, "utf-8")).toEqual(expected);
  }
  Bun.gc(true);
});

it("promises.readFile with buffer as file path", async () => {
  for (let i = 0; i < 10; i++)
    expect(await fs.promises.readFile(Buffer.from(import.meta.path), "utf-8")).toEqual(
      readFileSync(import.meta.path, "utf-8"),
    );
});

it("promises.readdir on a large folder withFileTypes", async () => {
  const huge = tmpdirSync();
  let withFileTypes = { withFileTypes: true } as const;
  for (let i = 0; i < 128; i++) {
    writeFileSync(join(huge, "file-" + i), "");
  }
  for (let j = 0; j < 4; j++) {
    const promises = await Promise.all([
      fs.promises.readdir(huge, withFileTypes),
      fs.promises.readdir(huge, withFileTypes),
      fs.promises.readdir(huge, withFileTypes),
      fs.promises.readdir(huge, withFileTypes),
    ]);

    for (let chunk of promises) {
      expect(chunk).toHaveLength(128);
      chunk.sort();

      let count = 0;
      for (let i = 0; i < 128; i++) {
        const current = chunk[i].name;
        if (!current.startsWith("file-")) {
          throw new Error("invalid file name");
        }

        const num = parseInt(current.slice(5));
        // @ts-expect-error
        count += !!(num >= 0 && num < 128);
      }

      expect(count).toBe(128);
    }
  }
  rmSync(huge, { force: true, recursive: true });
});

it.each([0, 1, null, "", "false"])("a non-boolean throwIfNoEntry counts as true: %p", async throwIfNoEntry => {
  using dir = tempDir("stat-no-entry", {});
  for (const fn of [statSync, lstatSync, promises.stat, promises.lstat, promisify(fs.stat), promisify(fs.lstat)]) {
    const stat = async (name: string) => (fn as Function)(join(String(dir), name), { throwIfNoEntry });
    expect((await stat(".")).isDirectory()).toBe(true);
    await expect(stat("missing")).rejects.toMatchObject({ code: "ENOENT" });
  }
});

it("statSync throwIfNoEntry", () => {
  const path = join(tmpdirSync(), "does", "not", "exist");
  expect(statSync(path, { throwIfNoEntry: false })).toBeUndefined();
  expect(lstatSync(path, { throwIfNoEntry: false })).toBeUndefined();
});

it.skipIf(isWindows)("throwIfNoEntry: false covers ENOTDIR for stat, and not for lstat", async () => {
  const path = join(import.meta.path, "x");
  const options = { throwIfNoEntry: false };
  expect(statSync(path, options)).toBeUndefined();
  expect(statSync(path, { ...options, bigint: true })).toBeUndefined();
  expect(await promises.stat(path, options)).toBeUndefined();
  expect(await promisify(fs.stat)(path, options)).toBeUndefined();
  expect(() => statSync(path)).toThrow(expect.objectContaining({ code: "ENOTDIR" }));
  expect(() => lstatSync(path, options)).toThrow(expect.objectContaining({ code: "ENOTDIR" }));
});

it.each([false, true])("only the asynchronous lstat ignores throwIfNoEntry (bigint: %p)", async bigint => {
  using dir = tempDir("lstat-no-entry", {});
  const path = join(String(dir), "missing");
  const options = { throwIfNoEntry: false, bigint };
  const error = { code: "ENOENT", syscall: "lstat", path };
  await expect(promises.lstat(path, options)).rejects.toMatchObject(error);
  await expect(promisify(fs.lstat)(path, options)).rejects.toMatchObject(error);
  expect(lstatSync(path, options)).toBeUndefined();
  expect(await promises.stat(path, options)).toBeUndefined();
  expect(await promisify(fs.stat)(path, options)).toBeUndefined();
});

it("statSync throwIfNoEntry: true", () => {
  const path = join(tmpdirSync(), "does", "not", "exist");
  expect(() => statSync(path, { throwIfNoEntry: true })).toThrow("no such file or directory");
  expect(() => statSync(path)).toThrow("no such file or directory");
  expect(() => lstatSync(path, { throwIfNoEntry: true })).toThrow("no such file or directory");
  expect(() => lstatSync(path)).toThrow("no such file or directory");
});

it("stat == statSync", async () => {
  const sync = statSync(import.meta.path);
  const async = await promises.stat(import.meta.path);
  expect(Object.entries(sync)).toEqual(Object.entries(async));
});

// https://github.com/oven-sh/bun/issues/1887
it("mkdtempSync, readdirSync, rmdirSync and unlinkSync with non-ascii", () => {
  const tempdir = mkdtempSync(`${tmpdir()}/emoji-fruit-🍇 🍈 🍉 🍊 🍋`);
  expect(existsSync(tempdir)).toBe(true);
  writeFileSync(tempdir + "/non-ascii-👍.txt", "hello");
  const dirs = readdirSync(tempdir);
  expect(dirs.length > 0).toBe(true);
  var match = false;
  gc(true);
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i].endsWith("non-ascii-👍.txt")) {
      match = true;
      break;
    }
  }
  gc(true);
  expect(match).toBe(true);
  unlinkSync(tempdir + "/non-ascii-👍.txt");
  expect(existsSync(tempdir + "/non-ascii-👍.txt")).toBe(false);
  rmdirSync(tempdir);
  expect(existsSync(tempdir)).toBe(false);
});

it("mkdtempSync() empty name", () => {
  const tempdir = mkdtempSync(os.tmpdir());
  expect(existsSync(tempdir)).toBe(true);
  writeFileSync(tempdir + "/non-ascii-👍.txt", "hello");
  const dirs = readdirSync(tempdir);
  expect(dirs.length > 0).toBe(true);
  var match = false;
  gc(true);
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i].endsWith("non-ascii-👍.txt")) {
      match = true;
      break;
    }
  }
  gc(true);
  expect(match).toBe(true);
  unlinkSync(tempdir + "/non-ascii-👍.txt");
  expect(existsSync(tempdir + "/non-ascii-👍.txt")).toBe(false);
  rmdirSync(tempdir);
  expect(existsSync(tempdir)).toBe(false);
});

it("mkdtempSync() non-exist dir #2568", () => {
  const path = join(tmpdirSync(), "does", "not", "exist");
  try {
    expect(mkdtempSync(path)).toBeFalsy();
  } catch (err: any) {
    expect(err?.errno).toBe(process.binding("uv").UV_ENOENT);
  }
});

it("only mkdtempSync() names the template in its error where libc has changed it", async () => {
  using dir = tempDir("mkdtemp-error-path", {});
  const prefix = join(String(dir), "missing", "a-");
  expect(() => mkdtempSync(prefix)).toThrow(
    expect.objectContaining({
      code: "ENOENT",
      path: prefix + "XXXXXX",
      message: `ENOENT: no such file or directory, mkdtemp '${prefix}XXXXXX'`,
    }),
  );
  for (const mkdtempAsync of [promisify(mkdtemp), promises.mkdtemp]) {
    const { code, syscall, path } = await mkdtempAsync(prefix).catch(e => e);
    expect({ code, syscall, prefix: path.slice(0, -6) }).toEqual({ code: "ENOENT", syscall: "mkdtemp", prefix });
    if (isGlibc) expect(path).not.toEndWith("XXXXXX");
  }
});

// Windows refuses a path long before it has that many bytes.
it.skipIf(isWindows)("mkdtemp does not cut a prefix that is too long", async () => {
  using dir = tempDir("mkdtemp-long-prefix", {});
  const base = String(dir) + "/";
  const prefixOf = (bytes: number) => base + Buffer.alloc(bytes - Buffer.byteLength(base), "a/").toString();
  const longest = MAX_PATH_BYTES - "XXXXXX\0".length;
  expect(() => mkdtempSync(prefixOf(longest))).toThrow(expect.objectContaining({ code: "ENOENT" }));
  for (const prefix of [prefixOf(longest + 1), prefixOf(MAX_PATH_BYTES - 1)]) {
    const tooLong = { code: "ENAMETOOLONG", syscall: "mkdtemp" };
    expect(() => mkdtempSync(prefix)).toThrow(expect.objectContaining({ ...tooLong, path: prefix + "XXXXXX" }));
    await expect(promises.mkdtemp(prefix)).rejects.toMatchObject(tooLong);
  }
});

it("mkdtemp() non-exist dir #2568", done => {
  const path = join(tmpdirSync(), "does", "not", "exist");
  mkdtemp(path, (err, folder) => {
    try {
      expect(err?.errno).toBe(process.binding("uv").UV_ENOENT);
      expect(folder).toBeUndefined();
      done();
    } catch (e) {
      done(e);
    }
  });
});

describe("mkdtemp empty prefix", () => {
  // Node.js rejects an empty prefix with EINVAL; previously Bun would create
  // a bare six-random-character directory in the process cwd.
  it("mkdtempSync('') throws EINVAL", () => {
    expect(() => mkdtempSync("")).toThrow(expect.objectContaining({ code: "EINVAL", syscall: "mkdtemp" }));
  });

  it("mkdtemp('') callback receives EINVAL", async () => {
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException | null>();
    mkdtemp("", (err, folder) => resolve(err));
    const err = await promise;
    expect(err).toMatchObject({ code: "EINVAL", syscall: "mkdtemp" });
  });

  it("fs.promises.mkdtemp('') rejects with EINVAL", async () => {
    await expect(promises.mkdtemp("")).rejects.toMatchObject({ code: "EINVAL", syscall: "mkdtemp" });
  });
});

describe("mkdtemp encoding option", () => {
  const base = tmpdirSync();
  const prefix = join(base, "mkenc-dé-");
  const prefixBytes = Buffer.from(prefix, "utf8");

  it("sync: 'buffer' returns a Buffer of the path bytes", () => {
    const result = mkdtempSync(prefix, { encoding: "buffer" });
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.subarray(0, prefixBytes.length).equals(prefixBytes)).toBe(true);
    expect(result.length).toBe(prefixBytes.length + 6);
    expect(existsSync(result)).toBe(true);
  });

  it("sync: string shorthand 'buffer'", () => {
    const result = mkdtempSync(prefix, "buffer");
    expect(Buffer.isBuffer(result)).toBe(true);
  });

  it.each(["hex", "base64", "base64url", "latin1"] as const)("sync: '%s' re-encodes the path", encoding => {
    const result = mkdtempSync(prefix, { encoding });
    expect(typeof result).toBe("string");
    const decoded = Buffer.from(result, encoding);
    expect(decoded.subarray(0, prefixBytes.length).equals(prefixBytes)).toBe(true);
    expect(decoded.length).toBe(prefixBytes.length + 6);
    expect(existsSync(decoded)).toBe(true);
  });

  it("sync: default utf8 still returns a string", () => {
    const result = mkdtempSync(prefix);
    expect(typeof result).toBe("string");
    expect(result.startsWith(prefix)).toBe(true);
    expect(existsSync(result)).toBe(true);
  });

  it("callback: 'buffer' returns a Buffer", async () => {
    const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
    mkdtemp(prefix, { encoding: "buffer" }, (err, folder) => (err ? reject(err) : resolve(folder)));
    const result = await promise;
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(existsSync(result)).toBe(true);
  });

  it("promises: 'hex' re-encodes the path", async () => {
    const result = await promises.mkdtemp(prefix, "hex");
    expect(typeof result).toBe("string");
    const decoded = Buffer.from(result, "hex");
    expect(decoded.subarray(0, prefixBytes.length).equals(prefixBytes)).toBe(true);
    expect(existsSync(decoded)).toBe(true);
  });

  it("promises: 'buffer' returns a Buffer", async () => {
    const result = await promises.mkdtemp(prefix, { encoding: "buffer" });
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(existsSync(result)).toBe(true);
  });
});

it("readdirSync on import.meta.dir with trailing slash", () => {
  const dirs = readdirSync(import.meta.dir + "/");
  expect(dirs.length > 0).toBe(true);
  // this file should exist in it
  var match = false;
  for (let i = 0; i < dirs.length; i++) {
    if (dirs[i] === import.meta.file) {
      match = true;
    }
  }
  expect(match).toBe(true);
});

it("readdirSync works on empty directories", () => {
  const path = tmpdirSync();
  expect(readdirSync(path).length).toBe(0);
});

it("readdirSync works on directories with under 32 files", () => {
  const path = tmpdirSync();
  writeFileSync(`${path}/a`, "a");
  const results = readdirSync(path);
  expect(results.length).toBe(1);
  expect(results[0]).toBe("a");
});

// NTFS counts UTF-16 units, so a name can be three times as long in UTF-8.
it.if(isWindows).each([180, 255])("lists and removes a name of %d three-byte characters", async length => {
  const name = Buffer.alloc(3 * length, "あ").toString();
  using dir = tempDir("long-name", { tree: { [name]: { [name]: "" } } });
  const tree = join(String(dir), "tree");
  expect(readdirSync(tree, { recursive: true })).toEqual([name, join(name, name)]);
  expect((await promises.readdir(tree, { recursive: true })).sort()).toEqual([name, join(name, name)]);
  expect(readdirSync(tree, { encoding: "buffer" })).toEqual([Buffer.from(name)]);
  rmSync(tree, { recursive: true });
  expect(existsSync(tree)).toBe(false);
});

it.skipIf(isWindows)("readdir sorts by the bytes of the names", async () => {
  const names = [
    "10",
    "9",
    "Z",
    "a",
    "a-long-common-prefix-1",
    "a-long-common-prefix-10",
    "a-long-common-prefix-2",
    "é",
  ];
  using dir = tempDir("readdir-sorted", Object.fromEntries(names.toReversed().map(name => [name, ""])));
  for (const recursive of [false, true]) {
    expect(readdirSync(String(dir), { recursive })).toEqual(names);
    expect(await promises.readdir(String(dir), { recursive })).toEqual(names);
    expect(readdirSync(String(dir), { recursive, withFileTypes: true }).map(entry => entry.name)).toEqual(names);
  }
});

it("readdirSync throws when given a file path", () => {
  try {
    readdirSync(import.meta.path);
    throw new Error("should not get here");
  } catch (exception: any) {
    expect(exception.name).toBe("Error");
    expect(exception.code).toBe("ENOTDIR");
  }
});

it("readdirSync throws when given a path that doesn't exist", () => {
  try {
    readdirSync(import.meta.path + "/does-not-exist/really");
    throw new Error("should not get here");
  } catch (exception: any) {
    // the correct error to return in this case is actually ENOENT (which we do on windows),
    // but on posix we return ENOTDIR
    expect(exception.name).toBe("Error");
    expect(exception.code).toMatch(/ENOTDIR|ENOENT/);
  }
});

it.skipIf(!isWindows)("readdirSync of a device path lists a directory and creates nothing", () => {
  using dir = tempDir("readdir-device-path", { "a.txt": "" });
  expect(() => readdirSync(`\\\\.\\${dir}\\missing`)).toThrow(expect.objectContaining({ code: "ENOENT" }));
  expect(() => readdirSync(`\\\\.\\${dir}\\a.txt`)).toThrow(expect.objectContaining({ code: "ENOTDIR" }));
  expect(readdirSync(`\\\\.\\${dir}`)).toEqual(["a.txt"]);
});

it("readdirSync throws when given a file path with trailing slash", () => {
  try {
    readdirSync(import.meta.path + "/");
    throw new Error("should not get here");
  } catch (exception: any) {
    expect(exception.name).toBe("Error");
    expect(exception.code).toBe("ENOTDIR");
  }
});

// Node returns Buffer[] for { encoding: "buffer" }, not Uint8Array[].
it("readdir with { encoding: 'buffer' } returns Buffer entries", async () => {
  using dir = tempDir("readdir-buffer-entries", { "a.txt": "", "b.txt": "" });
  const summarize = (entries: Buffer[]) =>
    entries.map(entry => [Buffer.isBuffer(entry), entry.toString("utf8")]).sort((a, b) => (a[1] < b[1] ? -1 : 1));
  const expected = [
    [true, "a.txt"],
    [true, "b.txt"],
  ];
  expect(summarize(readdirSync(String(dir), { encoding: "buffer" }))).toEqual(expected);
  expect(summarize(readdirSync(String(dir), { encoding: "buffer", recursive: true }))).toEqual(expected);
  expect(summarize(await promises.readdir(String(dir), { encoding: "buffer" }))).toEqual(expected);
  expect(
    summarize((await promisify(fs.readdir)(String(dir), { encoding: "buffer" } as const)) as unknown as Buffer[]),
  ).toEqual(expected);
});

it("readdir({ recursive: true }) follows links to directories, also the one that it is given", async () => {
  using dir = tempDir("readdir-recursive-links", { "target/inner/file": "", "root/gone": {} });
  const at = (...names: string[]) => join(String(dir), ...names);
  symlinkSync(at("target"), at("root", "link"), "junction");
  symlinkSync(at("root", "gone"), at("root", "dangling"), "junction");
  rmdirSync(at("root", "gone"));
  symlinkSync(at("root"), at("link-to-root"), "junction");
  const expected = ["dangling", "link", join("link", "inner"), join("link", "inner", "file")];
  for (const root of [at("root"), at("link-to-root")]) {
    expect(readdirSync(root, { recursive: true })).toEqual(expected);
    expect(await promises.readdir(root, { recursive: true })).toEqual(expected);
  }
});

describe("a recursive listing ends at a link to a directory that it is inside of", () => {
  const paths = (root: string, entries: Dirent[]) => entries.map(it => relative(root, join(it.parentPath, it.name)));
  const recursive = true;
  const followers = {
    readdirSync: (root: string) => readdirSync(root, { recursive }),
    "readdirSync withFileTypes": (root: string) => paths(root, readdirSync(root, { recursive, withFileTypes: true })),
    readdir: (root: string) => promisify(fs.readdir)(root, { recursive } as any),
    "promises.readdir": (root: string) => promises.readdir(root, { recursive }),
    "promises.readdir withFileTypes": async (root: string) =>
      paths(root, await promises.readdir(root, { recursive, withFileTypes: true })),
  };
  function cycles() {
    const dir = tempDir("readdir-recursive-cycles", { "a/b": {}, "c": {} });
    const link = (from: string, to: string) => symlinkSync(join(String(dir), to), join(String(dir), from), "junction");
    link("a/b/root", "");
    link("a/b/up", "a");
    link("a/to-c", "c");
    link("c/to-a", "a");
    return dir;
  }
  const withoutFollowing = ["a", "c", "a/b", "a/to-c", "c/to-a", "a/b/root", "a/b/up"];
  const sorted = (entries: unknown) => (entries as string[]).map(it => it.replaceAll("\\", "/")).sort();

  it.each(Object.entries(followers))("%s", async (_, list) => {
    using dir = cycles();
    expect(sorted(await list(String(dir)))).toEqual(
      sorted([...withoutFollowing, ...["a/to-c/to-a", "c/to-a/b", "c/to-a/to-c", "c/to-a/b/root", "c/to-a/b/up"]]),
    );
  });

  it("opendir does not follow links", async () => {
    using dir = cycles();
    const root = String(dir);
    const entries = await Array.fromAsync(await promises.opendir(root, { recursive }));
    expect(sorted(paths(root, entries))).toEqual(sorted(withoutFollowing));
    const handle = fs.opendirSync(root, { recursive });
    entries.length = 0;
    for (let entry; (entry = handle.readSync());) entries.push(entry);
    handle.closeSync();
    expect(sorted(paths(root, entries))).toEqual(sorted(withoutFollowing));
  });

  it.if(isWindows).each(Object.entries(followers))("%s lists a link to itself", async (_, list) => {
    using dir = tempDir("readdir-recursive-self", {});
    symlinkSync(join(String(dir), "self"), join(String(dir), "self"), "junction");
    expect(await list(String(dir))).toEqual(["self"]);
  });
});

it.if(isWindows).each(["aux.log", "td."])("writeFile opens the same %j with the flag as", async name => {
  using dir = tempDir("write-file-sync-name", {});
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", `for (const flag of ["a", "as"]) fs.writeFileSync("${name}", flag, { flag });`],
    cwd: String(dir),
    env: bunEnv,
    stderr: "inherit",
  });
  expect(await proc.exited).toBe(0);
  expect(readdirSync(String(dir))).toEqual([name]);
  expect(readFileSync(join(String(dir), name), "utf8")).toBe("aas");
});

it.if(isWindows)("writeFile opens the file as open does when the flags ask for more", async () => {
  using dir = tempDir("write-file-flags", {});
  const file = join(String(dir), "file");
  const { O_APPEND, O_CREAT, O_DIRECT, O_DSYNC, O_SYNC, O_TRUNC, O_WRONLY } = constants;
  const refused = O_WRONLY | O_CREAT | O_APPEND | O_DIRECT;
  const EINVAL = expect.objectContaining({ code: "EINVAL", syscall: "open" });
  expect(() => openSync(file, refused)).toThrow(EINVAL);
  expect(() => writeFileSync(file, "x", { flag: refused as any })).toThrow(EINVAL);
  expect(await promises.writeFile(file, "x", { flag: refused }).catch(error => error)).toEqual(EINVAL);
  writeFileSync(file, "longer");
  for (const sync of [O_SYNC, O_DSYNC]) writeFileSync(file, "a", { flag: (O_WRONLY | O_TRUNC | sync) as any });
  writeFileSync(file, "b", { flag: "as" });
  expect(readFileSync(file, "utf8")).toBe("ab");
});

// The error cleanup path previously called MarkedArrayBuffer.destroy() on
// structs stored by-value inside the entries ArrayList, which passed interior
// ArrayList pointers to the allocator (freeing entries.items.ptr for index 0 and
// then freeing it again in entries.deinit()). A self-referential symlink makes
// the recursive walk fail with ELOOP after entries have been collected, exercising
// that cleanup path.
it.skipIf(isWindows)(
  "readdirSync({encoding: 'buffer', recursive: true}) frees entries safely when a subdir fails to open",
  async () => {
    using dir = tempDir("readdir-buffer-error", {
      "a.txt": "a",
      "b.txt": "b",
      "c.txt": "c",
    });
    fs.symlinkSync("loop", join(String(dir), "loop"));

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const fs = require("fs");
          let code;
          for (let i = 0; i < 2; i++) {
            try {
              fs.readdirSync(${JSON.stringify(String(dir))}, { encoding: "buffer", recursive: true });
              throw new Error("expected readdirSync to throw");
            } catch (e) {
              code = e.code;
            }
          }
          console.log(code);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect({ stdout: stdout.trim(), exitCode }).toEqual({ stdout: "ELOOP", exitCode: 0 });
  },
);

// The per-task pending_err mutex was acquired via `lock()` (returns `()`) instead of
// `lock_guard()`, so it was never released: the next failing subtask on the same worker
// panicked "Deadlock detected" (debug) or blocked forever and the promise never settled.
it.skipIf(isWindows)("promises.readdir({recursive: true}) settles when multiple subtasks fail", async () => {
  using dir = tempDir("readdir-recursive-multi-error", {
    "keep.txt": "x",
  });
  // Self-referencing symlinks: opening one with O_DIRECTORY fails with
  // ELOOP, which is not swallowed by the recursive walker, so every
  // enqueued subtask hits the pending_err path.
  for (let i = 0; i < 64; i++) {
    const link = join(String(dir), `loop${i}`);
    fs.symlinkSync(link, link);
  }

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
          const fs = require("fs");
          fs.promises.readdir(${JSON.stringify(String(dir))}, { recursive: true }).then(
            r => console.log("resolved", r.length),
            e => console.log("rejected", e.code),
          );
        `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "inherit",
    timeout: 10_000,
  });

  const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

  expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: "rejected ELOOP",
    exitCode: 0,
    signalCode: null,
  });
});

// After the first subtask failed, the walker kept scheduling a subtask for every
// directory it found and only settled once that frontier drained. Two symlinks
// back to the root make the frontier 2^41 directories (the kernel follows 40
// symlinks before ELOOP), so the promise and the callback never settled.
it.skipIf(isWindows)(
  "readdir({recursive: true}) settles with the first error while symlink loops are still being walked",
  async () => {
    using dir = tempDir("readdir-recursive-loop", {
      "a/b/keep.txt": "x",
    });
    const root = String(dir);
    // Opening this one with O_DIRECTORY fails with ELOOP at once.
    fs.symlinkSync(join(root, "bad"), join(root, "bad"));
    fs.symlinkSync(".", join(root, "loop1"));
    fs.symlinkSync(".", join(root, "loop2"));

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
          const fs = require("fs");
          const root = ${JSON.stringify(root)};
          const viaPromise = await fs.promises.readdir(root, { recursive: true }).then(
            r => "resolved " + r.length,
            e => "rejected " + e.code,
          );
          console.log("promise", viaPromise);
          const { promise, resolve } = Promise.withResolvers();
          fs.readdir(root, { recursive: true }, (e, r) => resolve(e ? "rejected " + e.code : "resolved " + r.length));
          console.log("callback", await promise);
        `,
      ],
      env: bunEnv,
      stdout: "pipe",
      stderr: "inherit",
      timeout: 10_000,
    });

    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);

    expect({ stdout: stdout.trim(), exitCode, signalCode: proc.signalCode }).toEqual({
      stdout: "promise rejected ELOOP\ncallback rejected ELOOP",
      exitCode: 0,
      signalCode: null,
    });
  },
);

describe("readSync", () => {
  it("rejects the read when the length argument detaches the destination buffer during coercion", () => {
    const fd = openSync(import.meta.dir + "/readFileSync.txt", "r");
    try {
      // A plain numeric length still works.
      const ok = new Uint8Array(4);
      expect(readSync(fd, ok, 0, 4, 0)).toBe(4);

      // Coercing a non-numeric length argument re-enters JavaScript. If that
      // re-entry detaches the destination buffer, the call must be rejected
      // instead of reading into the previously captured backing store.
      const ab = new ArrayBuffer(65536);
      const buf = new Uint8Array(ab);
      // Keep the transferred ArrayBuffer reachable so its memory stays alive
      // for the duration of the call.
      let moved: ArrayBuffer | undefined;
      expect(() =>
        readSync(
          fd,
          buf,
          0,
          {
            valueOf() {
              moved = ab.transfer();
              return 65536;
            },
          } as any,
          0,
        ),
      ).toThrow();
      // The coercion side effect really ran: the destination view is detached
      // and its bytes now live in the transferred ArrayBuffer.
      expect(buf.byteLength).toBe(0);
      expect(moved?.byteLength).toBe(65536);
    } finally {
      closeSync(fd);
    }
  });

  const firstFourBytes = new Uint32Array(new TextEncoder().encode("File").buffer)[0];

  it("works on large files", () => {
    const dest = join(tmpdir(), "readSync-large-file.txt");
    rmSync(dest, { force: true });

    const writefd = openSync(dest, "w");
    writeSync(writefd, Buffer.from([0x10]), 0, 1, 4_900_000_000);
    closeSync(writefd);

    const fd = openSync(dest, "r");
    const out = Buffer.alloc(1);
    const bytes = readSync(fd, out, 0, 1, 4_900_000_000);
    expect(bytes).toBe(1);
    expect(out[0]).toBe(0x10);
    closeSync(fd);
    rmSync(dest, { force: true });
  });

  it("works with bigint on read", () => {
    const dest = join(tmpdir(), "readSync-large-file-bigint.txt");
    rmSync(dest, { force: true });

    const writefd = openSync(dest, "w");
    writeSync(writefd, Buffer.from([0x10]), 0, 1, 400);
    closeSync(writefd);

    const fd = openSync(dest, "r");
    const out = Buffer.alloc(1);
    const bytes = readSync(fd, out, 0, 1, 400n as any);
    expect(bytes).toBe(1);
    expect(out[0]).toBe(0x10);
    closeSync(fd);
    rmSync(dest, { force: true });
  });

  it("works with a position set to 0", () => {
    const fd = openSync(import.meta.dir + "/readFileSync.txt", "r");
    const four = new Uint8Array(4);

    {
      const count = readSync(fd, four, 0, 4, 0);
      const u32 = new Uint32Array(four.buffer)[0];
      expect(u32).toBe(firstFourBytes);
      expect(count).toBe(4);
    }
    closeSync(fd);
  });

  it("works with offset + length passed but not position", () => {
    const fd = openSync(import.meta.dir + "/readFileSync.txt", "r");
    const four = new Uint8Array(4);
    {
      const count = (readSync as any)(fd, four, 0, 4);
      const u32 = new Uint32Array(four.buffer)[0];
      expect(u32).toBe(firstFourBytes);
      expect(count).toBe(4);
    }
    closeSync(fd);
  });

  it("works without position set", () => {
    const fd = openSync(import.meta.dir + "/readFileSync.txt", "r");
    const four = new Uint8Array(4);
    {
      const count = readSync(fd, four);
      const u32 = new Uint32Array(four.buffer)[0];
      expect(u32).toBe(firstFourBytes);
      expect(count).toBe(4);
    }
    closeSync(fd);
  });

  it("works with invalid fd but zero length", () => {
    expect(readSync(2147483640, Buffer.alloc(0))).toBe(0);
    expect(readSync(2147483640, Buffer.alloc(10), 0, 0, 0)).toBe(0);
  });
});

it("writevSync", () => {
  var fd = openSync(`${tmpdir()}/writevSync.txt`, "w");
  fs.ftruncateSync(fd, 0);
  const buffers = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]), new Uint8Array([7, 8, 9])];
  const result = writevSync(fd, buffers);
  expect(result).toBe(9);
  closeSync(fd);

  fd = openSync(`${tmpdir()}/writevSync.txt`, "r");
  const buf = new Uint8Array(9);
  readSync(fd, buf, 0, 9, 0);
  expect(buf).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
});

it("pwritevSync", () => {
  var fd = openSync(`${tmpdir()}/pwritevSync.txt`, "w");
  fs.ftruncateSync(fd, 0);
  writeSync(fd, "lalalala", 0);
  const buffers = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6]), new Uint8Array([7, 8, 9])];
  const result = writevSync(fd, buffers, "lalalala".length);
  expect(result).toBe(9);
  closeSync(fd);

  const out = readFileSync(`${tmpdir()}/pwritevSync.txt`);
  expect(out.slice(0, "lalalala".length).toString()).toBe("lalalala");
  expect(out.slice("lalalala".length)).toEqual<Uint8Array>(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
});

it("readvSync", () => {
  var fd = openSync(`${tmpdir()}/readv.txt`, "w");
  fs.ftruncateSync(fd, 0);

  const buf = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  writeSync(fd, buf, 0, 9, 0);
  closeSync(fd);

  var fd = openSync(`${tmpdir()}/readv.txt`, "r");
  const buffers = [new Uint8Array(3), new Uint8Array(3), new Uint8Array(3)];
  const result = readvSync(fd, buffers);
  expect(result).toBe(9);
  expect(buffers[0]).toEqual(new Uint8Array([1, 2, 3]));
  expect(buffers[1]).toEqual(new Uint8Array([4, 5, 6]));
  expect(buffers[2]).toEqual(new Uint8Array([7, 8, 9]));
  closeSync(fd);
});

it("preadv", () => {
  var fd = openSync(join(tmpdir(), "preadv.txt"), "w");
  fs.ftruncateSync(fd, 0);

  const buf = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  writeSync(fd, buf, 0, buf.byteLength, 0);
  closeSync(fd);

  var fd = openSync(`${tmpdir()}/preadv.txt`, "r");
  const buffers = [new Uint8Array(3), new Uint8Array(3), new Uint8Array(3)];
  const result = readvSync(fd, buffers, 3);
  expect(result).toBe(9);
  expect(buffers[0]).toEqual(new Uint8Array([4, 5, 6]));
  expect(buffers[1]).toEqual(new Uint8Array([7, 8, 9]));
  expect(buffers[2]).toEqual(new Uint8Array([10, 11, 12]));
});

// Node defaults an explicit `undefined` len to 0 on every truncate entry point
// (`if (len === undefined) len = 0` in truncateSync, `len = 0` default params
// elsewhere), while `null` still fails validateInteger.
describe.concurrent("truncate with an undefined len", () => {
  const file = (name: string, dir: string) => {
    const p = join(dir, name);
    writeFileSync(p, "hello world");
    return p;
  };

  it("truncateSync(path, undefined) truncates to 0", () => {
    using dir = tempDir("fs-truncate-undefined", {});
    const p = file("sync.txt", String(dir));
    fs.truncateSync(p, undefined);
    expect(statSync(p).size).toBe(0);
  });

  it("promises.truncate(path, undefined) truncates to 0", async () => {
    using dir = tempDir("fs-truncate-undefined", {});
    const p = file("promise.txt", String(dir));
    await _promises.truncate(p, undefined);
    expect(statSync(p).size).toBe(0);
  });

  it("truncate(path, undefined, cb) truncates to 0", async () => {
    using dir = tempDir("fs-truncate-undefined", {});
    const p = file("callback.txt", String(dir));
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    fs.truncate(p, undefined, err => (err ? reject(err) : resolve()));
    await promise;
    expect(statSync(p).size).toBe(0);
  });

  it("ftruncateSync(fd, undefined) truncates to 0", () => {
    using dir = tempDir("fs-truncate-undefined", {});
    const p = file("fsync.txt", String(dir));
    const fd = openSync(p, "r+");
    try {
      ftruncateSync(fd, undefined);
      expect(fstatSync(fd).size).toBe(0);
    } finally {
      closeSync(fd);
    }
  });

  it("null is still rejected with ERR_INVALID_ARG_TYPE", async () => {
    using dir = tempDir("fs-truncate-null", {});
    const p = file("null.txt", String(dir));
    expect(() => fs.truncateSync(p, null as any)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    await expect(() => _promises.truncate(p, null as any)).toThrowWithCodeAsync(TypeError, "ERR_INVALID_ARG_TYPE");
    const fd = openSync(p, "r+");
    try {
      expect(() => ftruncateSync(fd, null as any)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("hello world");
  });
});

// The `fs.*Sync` functions bound straight to the native binding parse their
// arguments in Rust (`args::*::from_js` in node_fs.rs), where an absent argument
// and an explicit `undefined` arrive differently. Node treats them the same for
// every optional argument, so each row must produce the same outcome both ways.
describe("explicit undefined behaves like an absent optional argument", () => {
  type Ctx = {
    dir: string;
    file: () => string;
    fresh: (prefix: string) => string;
    withFd: <T>(flags: string, f: (fd: number) => T) => T;
  };
  const makeCtx = (dir: string): Ctx => {
    let n = 0;
    const fresh = (prefix: string) => join(dir, `${prefix}${n++}`);
    const file = () => {
      const p = fresh("f");
      writeFileSync(p, "hello world");
      return p;
    };
    const withFd = <T>(flags: string, f: (fd: number) => T): T => {
      const fd = openSync(file(), flags);
      try {
        return f(fd);
      } finally {
        closeSync(fd);
      }
    };
    return { dir, file, fresh, withFd };
  };
  // Strings (fresh paths from mkdtempSync, readlinkSync) differ between the two
  // calls by construction, so only their type is compared.
  const outcome = (f: () => unknown) => {
    try {
      const v = f();
      return { ok: typeof v === "string" ? "string" : v };
    } catch (e: any) {
      return { code: e.code };
    }
  };

  const rows: [string, (c: Ctx) => unknown, (c: Ctx) => unknown][] = [
    ["accessSync(path[, mode])", c => fs.accessSync(c.file()), c => fs.accessSync(c.file(), undefined)],
    [
      "appendFileSync(path, data[, options])",
      c => fs.appendFileSync(c.file(), "x"),
      c => fs.appendFileSync(c.file(), "x", undefined),
    ],
    [
      "copyFileSync(src, dest[, mode])",
      c => copyFileSync(c.file(), c.fresh("c")),
      c => copyFileSync(c.file(), c.fresh("c"), undefined),
    ],
    [
      "cpSync(src, dest[, options])",
      c => fs.cpSync(c.file(), c.fresh("cp")),
      c => fs.cpSync(c.file(), c.fresh("cp"), undefined),
    ],
    ["existsSync(path)", c => existsSync(c.file()), c => (existsSync as any)(c.file(), undefined as any)],
    [
      "fstatSync(fd[, options]).size",
      c => c.withFd("r", fd => fstatSync(fd).size),
      c => c.withFd("r", fd => fstatSync(fd, undefined).size),
    ],
    [
      "ftruncateSync(fd[, len])",
      c =>
        c.withFd("r+", fd => {
          ftruncateSync(fd);
          return fstatSync(fd).size;
        }),
      c =>
        c.withFd("r+", fd => {
          ftruncateSync(fd, undefined);
          return fstatSync(fd).size;
        }),
    ],
    ["lstatSync(path[, options]).size", c => lstatSync(c.file()).size, c => lstatSync(c.file(), undefined).size],
    ["mkdirSync(path[, options])", c => mkdirSync(c.fresh("m")), c => mkdirSync(c.fresh("m"), undefined)],
    ["mkdtempSync(prefix[, options])", c => mkdtempSync(c.fresh("t")), c => mkdtempSync(c.fresh("t"), undefined)],
    [
      "opendirSync(path[, options])",
      c => fs.opendirSync(c.dir).closeSync(),
      c => fs.opendirSync(c.dir, undefined).closeSync(),
    ],
    // @ts-expect-error @types/node requires flags
    ["openSync(path[, flags])", c => closeSync(openSync(c.file())), c => closeSync(openSync(c.file(), undefined))],
    [
      "openSync(path, flags[, mode])",
      c => closeSync(openSync(c.file(), "r")),
      c => closeSync(openSync(c.file(), "r", undefined)),
    ],
    ["readdirSync(path[, options]).length", c => readdirSync(c.dir).length, c => readdirSync(c.dir, undefined).length],
    [
      "readFileSync(path[, options]).length",
      c => readFileSync(c.file()).length,
      c => readFileSync(c.file(), undefined).length,
    ],
    [
      "readlinkSync(path[, options])",
      c => {
        const l = c.fresh("l");
        symlinkSync(c.file(), l);
        return readlinkSync(l);
      },
      c => {
        const l = c.fresh("l");
        symlinkSync(c.file(), l);
        return readlinkSync(l, undefined);
      },
    ],
    [
      "readSync(fd, buffer[, options])",
      c => c.withFd("r", fd => readSync(fd, Buffer.alloc(2))),
      c => c.withFd("r", fd => readSync(fd, Buffer.alloc(2), undefined)),
    ],
    [
      "readSync(fd, buffer, offset, length[, position])",
      c => c.withFd("r", fd => (readSync as any)(fd, Buffer.alloc(2), 0, 2)),
      c => c.withFd("r", fd => readSync(fd, Buffer.alloc(2), 0, 2, undefined as any)),
    ],
    [
      "readvSync(fd, buffers[, position])",
      c => c.withFd("r", fd => readvSync(fd, [Buffer.alloc(2)])),
      c => c.withFd("r", fd => readvSync(fd, [Buffer.alloc(2)], undefined)),
    ],
    ["realpathSync(path[, options])", c => realpathSync(c.dir), c => realpathSync(c.dir, undefined)],
    [
      "realpathSync.native(path[, options])",
      c => realpathSync.native(c.dir),
      c => realpathSync.native(c.dir, undefined),
    ],
    [
      "rmdirSync(path[, options])",
      c => {
        const d = c.fresh("d");
        mkdirSync(d);
        return rmdirSync(d);
      },
      c => {
        const d = c.fresh("d");
        mkdirSync(d);
        return (rmdirSync as any)(d, undefined);
      },
    ],
    ["rmSync(path[, options])", c => rmSync(c.file()), c => rmSync(c.file(), undefined)],
    ["statSync(path[, options]).size", c => statSync(c.file()).size, c => statSync(c.file(), undefined).size],
    [
      "statfsSync(path[, options]).bsize",
      c => typeof statfsSync(c.dir).bsize,
      c => typeof statfsSync(c.dir, undefined).bsize,
    ],
    [
      "symlinkSync(target, path[, type])",
      c => symlinkSync(c.file(), c.fresh("s")),
      c => symlinkSync(c.file(), c.fresh("s"), undefined),
    ],
    [
      "truncateSync(path[, len])",
      c => {
        const p = c.file();
        fs.truncateSync(p);
        return statSync(p).size;
      },
      c => {
        const p = c.file();
        fs.truncateSync(p, undefined);
        return statSync(p).size;
      },
    ],
    [
      "writeFileSync(path, data[, options])",
      c => writeFileSync(c.file(), "x"),
      c => writeFileSync(c.file(), "x", undefined),
    ],
    [
      "writeSync(fd, buffer[, offset])",
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"))),
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"), undefined)),
    ],
    [
      "writeSync(fd, buffer, offset[, length])",
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"), 0)),
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"), 0, undefined)),
    ],
    [
      "writeSync(fd, buffer, offset, length[, position])",
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"), 0, 2)),
      c => c.withFd("r+", fd => writeSync(fd, Buffer.from("ab"), 0, 2, undefined)),
    ],
    [
      "writeSync(fd, string[, position])",
      c => c.withFd("r+", fd => writeSync(fd, "ab")),
      c => c.withFd("r+", fd => writeSync(fd, "ab", undefined)),
    ],
    [
      "writevSync(fd, buffers[, position])",
      c => c.withFd("r+", fd => writevSync(fd, [Buffer.from("ab")])),
      c => c.withFd("r+", fd => writevSync(fd, [Buffer.from("ab")], undefined)),
    ],
  ];

  it.each(rows)("%s", (_label, absent, explicit) => {
    using dir = tempDir("fs-undefined-arg", {});
    const c = makeCtx(String(dir));
    expect(outcome(() => explicit(c))).toEqual(outcome(() => absent(c)));
  });

  // Node coerces a positional read `length` with `length |= 0`, so `undefined`
  // reads 0 bytes. The 3-argument form is the options overload in
  // Node, so the comparison is against an explicit 0.
  it("readSync(fd, buffer, offset, undefined) reads 0 bytes like readSync(fd, buffer, offset, 0)", () => {
    using dir = tempDir("fs-undefined-arg", {});
    const c = makeCtx(String(dir));
    expect(outcome(() => c.withFd("r", fd => (readSync as any)(fd, Buffer.alloc(2), 0, undefined)))).toEqual(
      outcome(() => c.withFd("r", fd => (readSync as any)(fd, Buffer.alloc(2), 0, 0))),
    );
  });
});

describe.concurrent("writev/readv with more than IOV_MAX buffers", () => {
  // IOV_MAX is 1024 on Linux and macOS. Node's libuv loops writev in
  // IOV_MAX-sized batches and caps readv at IOV_MAX; Bun previously passed
  // the whole array to one syscall and got EINVAL for any count > 1024.
  const n = 2000;
  const makeWriteBufs = () => Array.from({ length: n }, (_, i) => Buffer.from([i & 0xff]));
  const expectedBytes = Buffer.from(Array.from({ length: n }, (_, i) => i & 0xff));
  // libuv caps readv at IOV_MAX on POSIX; Windows libuv reads every buffer.
  const readvCap = isWindows ? n : 1024;

  it("writevSync writes every buffer", () => {
    using dir = tempDir("writev-iovmax-sync", {});
    const file = join(String(dir), "out");
    const fd = openSync(file, "w");
    try {
      expect(writevSync(fd, makeWriteBufs())).toBe(n);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(file).equals(expectedBytes)).toBe(true);
  });

  it("writevSync with position writes every buffer", () => {
    using dir = tempDir("pwritev-iovmax-sync", {});
    const file = join(String(dir), "out");
    const fd = openSync(file, "w");
    try {
      writeSync(fd, Buffer.from("head"), 0, 4, 0);
      expect(writevSync(fd, makeWriteBufs(), 4)).toBe(n);
    } finally {
      closeSync(fd);
    }
    const out = readFileSync(file);
    expect(out.subarray(0, 4).toString()).toBe("head");
    expect(out.subarray(4).equals(expectedBytes)).toBe(true);
  });

  it("fs.writev (callback) writes every buffer", async () => {
    using dir = tempDir("writev-iovmax-cb", {});
    const file = join(String(dir), "out");
    const fd = openSync(file, "w");
    try {
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      fs.writev(fd, makeWriteBufs(), (err, written) => (err ? reject(err) : resolve(written)));
      expect(await promise).toBe(n);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(file).equals(expectedBytes)).toBe(true);
  });

  it("FileHandle.writev writes every buffer", async () => {
    using dir = tempDir("writev-iovmax-fh", {});
    const file = join(String(dir), "out");
    const fh = await _promises.open(file, "w");
    try {
      const { bytesWritten } = await fh.writev(makeWriteBufs());
      expect(bytesWritten).toBe(n);
    } finally {
      await fh.close();
    }
    expect(readFileSync(file).equals(expectedBytes)).toBe(true);
  });

  it("readvSync caps at IOV_MAX instead of failing", () => {
    using dir = tempDir("readv-iovmax-sync", {});
    const file = join(String(dir), "in");
    writeFileSync(file, Buffer.alloc(n, 7));
    const fd = openSync(file, "r");
    try {
      const buffers = Array.from({ length: n }, () => Buffer.alloc(1));
      expect(readvSync(fd, buffers)).toBe(readvCap);
      expect(buffers[0][0]).toBe(7);
      expect(buffers[readvCap - 1][0]).toBe(7);
    } finally {
      closeSync(fd);
    }
  });

  it("readvSync with position caps at IOV_MAX instead of failing", () => {
    using dir = tempDir("preadv-iovmax-sync", {});
    const file = join(String(dir), "in");
    writeFileSync(file, Buffer.concat([Buffer.from("xxx"), Buffer.alloc(n, 7)]));
    const fd = openSync(file, "r");
    try {
      const buffers = Array.from({ length: n }, () => Buffer.alloc(1));
      expect(readvSync(fd, buffers, 3)).toBe(readvCap);
      expect(buffers[0][0]).toBe(7);
      expect(buffers[readvCap - 1][0]).toBe(7);
    } finally {
      closeSync(fd);
    }
  });

  it("FileHandle.readv caps at IOV_MAX instead of failing", async () => {
    using dir = tempDir("readv-iovmax-fh", {});
    const file = join(String(dir), "in");
    writeFileSync(file, Buffer.alloc(n, 7));
    const fh = await _promises.open(file, "r");
    try {
      const buffers = Array.from({ length: n }, () => Buffer.alloc(1));
      const { bytesRead } = await fh.readv(buffers, 0);
      expect(bytesRead).toBe(readvCap);
      expect(buffers[0][0]).toBe(7);
      expect(buffers[readvCap - 1][0]).toBe(7);
    } finally {
      await fh.close();
    }
  });
});

describe("writeSync", () => {
  it("treats a bigint position as the current offset", () => {
    // Node's fs.write does `if (typeof position !== 'number') position = null`
    // for the buffer overload; GetOffset then returns -1. fs.read accepts
    // bigint positions, but fs.write does not.
    const dest = join(tmpdir(), "writeSync-bigint-position.txt");
    rmSync(dest, { force: true });

    const writefd = openSync(dest, "w");
    writeSync(writefd, Buffer.from("AAAA"));
    writeSync(writefd, Buffer.from([0x10]), 0, 1, 400n as any);
    closeSync(writefd);

    expect(readFileSync(dest, "latin1")).toBe("AAAA\x10");
    rmSync(dest, { force: true });
  });

  it("works with a position set to 0", () => {
    const fd = openSync(import.meta.dir + "/writeFileSync.txt", "w+");
    {
      const count = writeSync(fd, new TextEncoder().encode("File"), 0, 4, 0);
      expect(count).toBe(4);
    }
    closeSync(fd);
  });
  it("works without position set", () => {
    const fd = openSync(import.meta.dir + "/writeFileSync.txt", "w+");
    {
      const count = writeSync(fd, new TextEncoder().encode("File"));
      expect(count).toBe(4);
    }
    closeSync(fd);
  });

  // writeSync(fd, string[, position[, encoding]]): the encoding used to be
  // parsed but never applied, so utf16le/hex/base64/latin1 all wrote raw UTF-8.
  it("honors the encoding argument for strings", () => {
    const dest = join(tmpdirSync(), "writeSync-string-encoding.bin");
    const cases: [args: unknown[], expected: Buffer][] = [
      [["abc", 0, "utf16le"], Buffer.from("abc", "utf16le")],
      // Node consumes the position slot whatever its type; the encoding is
      // always the following argument.
      [["abc", null, "ucs2"], Buffer.from("abc", "utf16le")],
      [["abc", undefined, "utf16le"], Buffer.from("abc", "utf16le")],
      [["61626364", 0, "hex"], Buffer.from("abcd")],
      [["aGk=", null, "base64"], Buffer.from("hi")],
      [["\u00ff", 0, "latin1"], Buffer.from([0xff])],
      // Node writes UTF-8 for the "buffer" encoding name; it must not fall
      // into the latin1-narrowing path.
      [["\u00e9", 0, "buffer"], Buffer.from([0xc3, 0xa9])],
      // Same for a 16-bit string, which would otherwise hit a separate
      // low-byte-narrowing encoder (U+4E2D -> 0x2d).
      [["a\u00e9\u4e2d", 0, "buffer"], Buffer.from([0x61, 0xc3, 0xa9, 0xe4, 0xb8, 0xad])],
      // A lone string in the position slot is not an encoding.
      [["ab", "utf16le"], Buffer.from("ab")],
      [["abc", 0], Buffer.from("abc")],
      [["abc"], Buffer.from("abc")],
    ];
    for (const [args, expected] of cases) {
      const fd = openSync(dest, "w");
      let written: number;
      try {
        written = (writeSync as Function)(fd, ...args);
      } finally {
        closeSync(fd);
      }
      expect({ args, written, bytes: [...readFileSync(dest)] }).toEqual({
        args,
        written: expected.length,
        bytes: [...expected],
      });
    }
  });
});

// Node's native GetOffset (src/node_file.cc) returns -1 ("current file offset")
// unless IsSafeJsInt(value) holds. A NaN/±Infinity/fractional/out-of-range
// position must not become offset 0: that is what caused createWriteStream's
// short-write retry loop (pos = undefined + n -> NaN) to overwrite the head of
// the file on a partial write.
describe.each([
  ["NaN", NaN],
  ["Infinity", Infinity],
  ["-Infinity", -Infinity],
  ["1.5", 1.5],
  ["MAX_SAFE_INTEGER+1", Number.MAX_SAFE_INTEGER + 1],
  ["5n", 5n],
] as [string, any][])("fs.write with position=%s uses the current file offset", (_label, position) => {
  it("writeSync(fd, buffer, offset, length, position)", () => {
    using dir = tempDir("fs-write-pos-buf", {});
    const p = join(String(dir), "out.txt");
    const fd = openSync(p, "w");
    try {
      writeSync(fd, "AAAAAAAAAA");
      writeSync(fd, Buffer.from("XX"), 0, 2, position);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAXX");
  });

  it("writeSync(fd, string, position)", () => {
    using dir = tempDir("fs-write-pos-str", {});
    const p = join(String(dir), "out.txt");
    const fd = openSync(p, "w");
    try {
      writeSync(fd, "AAAAAAAAAA");
      writeSync(fd, "YY", position);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAYY");
  });

  it("fs.write(fd, buffer, offset, length, position, cb)", async () => {
    using dir = tempDir("fs-write-pos-cb", {});
    const p = join(String(dir), "out.txt");
    const fd = openSync(p, "w");
    try {
      writeSync(fd, "AAAAAAAAAA");
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      fs.write(fd, Buffer.from("ZZ"), 0, 2, position, (err, n) => (err ? reject(err) : resolve(n)));
      expect(await promise).toBe(2);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAZZ");
  });

  it("writevSync(fd, buffers, position)", () => {
    using dir = tempDir("fs-writev-pos", {});
    const p = join(String(dir), "out.txt");
    const fd = openSync(p, "w");
    try {
      writeSync(fd, "AAAAAAAAAA");
      expect(writevSync(fd, [Buffer.from("V"), Buffer.from("V")], position as any)).toBe(2);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAVV");
  });

  it("readvSync(fd, buffers, position)", () => {
    using dir = tempDir("fs-readv-pos", { "in.txt": "ABCDEFGHIJ" });
    const fd = openSync(join(String(dir), "in.txt"), "r");
    try {
      readSync(fd, Buffer.alloc(3), 0, 3, null);
      const b = Buffer.alloc(3);
      expect(readvSync(fd, [b], position as any)).toBe(3);
      expect(b.toString()).toBe("DEF");
    } finally {
      closeSync(fd);
    }
  });

  it("FileHandle.write(buffer, offset, length, position)", async () => {
    using dir = tempDir("fs-fh-write-pos", {});
    const p = join(String(dir), "out.txt");
    writeFileSync(p, "AAAAAAAAAA");
    const fh = await promises.open(p, "r+");
    try {
      await fh.read(Buffer.alloc(10), 0, 10, null);
      await fh.write(Buffer.from("WW"), 0, 2, position);
    } finally {
      await fh.close();
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAWW");
  });

  it("FileHandle.writev(buffers, position)", async () => {
    using dir = tempDir("fs-fh-writev-pos", {});
    const p = join(String(dir), "out.txt");
    writeFileSync(p, "AAAAAAAAAA");
    const fh = await promises.open(p, "r+");
    try {
      await fh.read(Buffer.alloc(10), 0, 10, null);
      await fh.writev([Buffer.from("QQ")], position);
    } finally {
      await fh.close();
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAQQ");
  });
});

describe("fs.readv/writev with a non-number position uses the current file offset", () => {
  it.each([null, undefined, "3", {}, true] as const)("writevSync position=%p", position => {
    using dir = tempDir("fs-writev-nonnum", {});
    const p = join(String(dir), "out.txt");
    const fd = openSync(p, "w");
    try {
      writeSync(fd, "AAAAAAAAAA");
      expect(writevSync(fd, [Buffer.from("XY")], position as any)).toBe(2);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("AAAAAAAAAAXY");
  });

  it("writevSync with a non-negative integer position is still positional", () => {
    using dir = tempDir("fs-writev-int", {});
    const p = join(String(dir), "out.txt");
    writeFileSync(p, "0123456789");
    const fd = openSync(p, "r+");
    try {
      readSync(fd, Buffer.alloc(4), 0, 4, null);
      expect(writevSync(fd, [Buffer.from("XY")], 8)).toBe(2);
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(p, "utf8")).toBe("01234567XY");
  });
});

describe("readFileSync", () => {
  it("works", () => {
    gc();
    const text = readFileSync(import.meta.dir + "/readFileSync.txt", "utf8");
    gc();
    expect(text).toBe("File read successfully");
    gc();
  });

  it("works with a file url", () => {
    gc();
    const text = readFileSync(new URL("./readFileSync.txt", import.meta.url), "utf8");
    gc();
    expect(text).toBe("File read successfully");
  });

  it("works with a file path which contains spaces", async () => {
    gc();
    const outpath = join(tmpdir(), "read file sync with space characters " + Math.random().toString(32) + " .txt");
    await Bun.write(outpath, Bun.file(Bun.fileURLToPath(new URL("./readFileSync.txt", import.meta.url))));
    const text = readFileSync(outpath, "utf8");
    gc();
    expect(text).toBe("File read successfully");
  });

  it("works with a file URL which contains spaces", async () => {
    gc();
    const outpath = join(tmpdir(), "read file sync with space characters " + Math.random().toString(32) + " .txt");
    await Bun.write(outpath, Bun.file(Bun.fileURLToPath(new URL("./readFileSync.txt", import.meta.url))));
    // on windows constructing a file url from an absolute path containing a drive letter will not add the "file:///" prefix
    // node.js has the same behavior, not sure what makes the most sense here
    const url = isWindows ? new URL("file:///" + outpath) : new URL(outpath, import.meta.url);
    const text = readFileSync(url, "utf8");
    gc();
    expect(text).toBe("File read successfully");
  });

  it.skipIf(isWindows)("works with special posix files in the filesystem", () => {
    const text = readFileSync("/dev/null", "utf8");
    gc();
    expect(text).toBe("");

    if (process.platform === "linux") {
      const text = readFileSync("/proc/filesystems");
      gc();
      expect(text.length > 0).toBe(true);
    }
  });

  it("returning Buffer works", () => {
    const text = readFileSync(import.meta.dir + "/readFileSync.txt");
    const encoded = [
      70, 105, 108, 101, 32, 114, 101, 97, 100, 32, 115, 117, 99, 99, 101, 115, 115, 102, 117, 108, 108, 121,
    ];
    for (let i = 0; i < encoded.length; i++) {
      expect(text[i]).toBe(encoded[i]);
    }
  });
});

describe("readFile", () => {
  it("works", async () => {
    gc();
    await new Promise((resolve, reject) => {
      readFile(import.meta.dir + "/readFileSync.txt", "utf8", (err, text) => {
        gc();
        expect(text).toBe("File read successfully");
        resolve(true);
      });
    });
  });

  it("returning Buffer works", async () => {
    gc();
    await new Promise((resolve, reject) => {
      gc();
      readFile(import.meta.dir + "/readFileSync.txt", (err, text) => {
        const encoded = [
          70, 105, 108, 101, 32, 114, 101, 97, 100, 32, 115, 117, 99, 99, 101, 115, 115, 102, 117, 108, 108, 121,
        ];
        gc();
        for (let i = 0; i < encoded.length; i++) {
          expect(text[i]).toBe(encoded[i]);
        }
        resolve(true);
      });
    });
  });

  it("works with flags", async () => {
    await using mydir = tempDir("fs-read", {});
    console.log(mydir);

    for (const [flag, code] of [
      ["a", "EBADF"],
      ["ax", "EBADF"],
      ["a+", undefined],
      ["as", "EBADF"],
      ["as+", undefined],
      ["r", "ENOENT"],
      ["rs", "ENOENT"],
      ["r+", "ENOENT"],
      ["rs+", "ENOENT"],
      ["w", "EBADF"],
      ["wx", "EBADF"],
      ["w+", undefined],
      ["wx+", undefined],
    ]) {
      const name = flag!.replace("+", "_plus") + ".txt";
      if (code == null) {
        expect(readFileSync(mydir + "/" + name, { encoding: "utf8", flag })).toBe("");
        expect(readFileSync(mydir + "/" + name, { encoding: "utf8" })).toBe("");
      } else {
        expect.toThrowWithCode(() => readFileSync(mydir + "/" + name, { encoding: "utf8", flag }), code);
        expect.toThrowWithCode(() => readFileSync(mydir + "/" + name, { encoding: "utf8" }), "ENOENT");
      }
    }
  });
});

// What Node also does is in fs-readfile-buffer-option.test.ts, which runs under Node too.
it("readFile with a `buffer` function: err.path is the path that was passed", async () => {
  using dir = tempDir("readfile-buffer-option-path", { "folder/file": "" });
  const script = `
    const text = process.cwd() + Buffer.alloc((900 - process.cwd().length) & ~1, "/.").toString() + "/folder";
    const path = new TextEncoder().encode(text);
    const others = [];
    try {
      require("fs").readFileSync(path, {
        buffer() {
          path.buffer.transfer(0);
          Bun.gc(true);
          for (let i = 0; i < 200; i++) others.push(new Uint8Array(text.length).fill(1));
          return new Uint8Array(8);
        },
      });
    } catch (error) {
      console.log(error.code, error.path === text);
    }`;
  expect(await bunRun(["--cwd", String(dir), "-e", script])).toSpawn("EISDIR true");
});

describe("readFile `buffer` option", () => {
  const content = "hello world";
  type Read = (path: string | number, options?: object) => Promise<string | Buffer>;
  const forms: Record<string, Read> = {
    "readFileSync": async (path, options) => readFileSync(path, options as never),
    "readFile": (path, options) =>
      new Promise((resolve, reject) =>
        readFile(path, options as never, (err, data) => (err ? reject(err) : resolve(data))),
      ),
    "promises.readFile": (path, options) => promises.readFile(path, options as never),
  };
  const asyncForms = Object.entries(forms).filter(([form]) => form !== "readFileSync");
  const tooSmall = (reason: string, received: number) => ({
    name: "TypeError",
    code: "ERR_INVALID_ARG_VALUE",
    message: `The property 'options.buffer.byteLength' ${reason}. Received ${received}`,
  });

  // Node's callback form fails here (nodejs/node#64368), and its promise form takes no descriptor.
  describe.each(asyncForms)("%s of a file descriptor", (form, read) => {
    it("reads from its position, and leaves it open", async () => {
      using dir = tempDir("readfile-buffer", { "f.txt": content });
      const fd = openSync(join(String(dir), "f.txt"), "r");
      try {
        expect(readSync(fd, Buffer.alloc(6), 0, 6, null)).toBe(6);
        await expect(read(fd, { buffer: Buffer.alloc(5) })).rejects.toMatchObject(
          tooSmall("is smaller than the file size of 11 bytes", 5),
        );
        await expect(read(fd, { buffer: () => 42 })).rejects.toMatchObject({ code: "ERR_INVALID_ARG_TYPE" });
        const data = (await read(fd, { buffer: Buffer.alloc(11) })) as Buffer;
        expect(data.toString()).toBe("world");
        expect(fstatSync(fd).size).toBe(content.length);
      } finally {
        closeSync(fd);
      }
    });
  });

  // fd 0 is a pipe here: a file without a size, on every platform.
  it("reads a descriptor without a size until it ends", async () => {
    const run = async (length: number) => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `try {
             const data = require("node:fs").readFileSync(0, { buffer: Buffer.alloc(${length}) });
             console.log(JSON.stringify([data.length, data.toString()]));
           } catch (error) {
             console.log(JSON.stringify([error.code, error.message]));
           }`,
        ],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      proc.stdin.write(content);
      await proc.stdin.end();
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      return { stdout: JSON.parse(stdout || "null"), stderr, exitCode };
    };
    expect(await run(64)).toEqual({ stdout: [content.length, content], stderr: "", exitCode: 0 });
    expect(await run(content.length)).toEqual({ stdout: [content.length, content], stderr: "", exitCode: 0 });
    expect(await run(4)).toEqual({
      stdout: [
        "ERR_INVALID_ARG_VALUE",
        "The property 'options.buffer.byteLength' is too small to contain the entire file. Received 4",
      ],
      stderr: "",
      exitCode: 0,
    });
  });

  it("closes the file when the function fails or the signal has aborted", async () => {
    using dir = tempDir("readfile-buffer", {
      "f.txt": content,
      "leak.js": `
        const fs = require("node:fs");
        const file = require("node:path").join(__dirname, "f.txt");
        // The lowest descriptor that is free: one more for each file that was left open.
        const lowest = () => { const fd = fs.openSync(file, "r"); fs.closeSync(fd); return fd; };
        const options = {
          throws: () => ({ buffer() { throw new Error("thrown"); } }),
          "no view": () => ({ buffer: () => 42 }),
          "too small": () => ({ buffer: () => Buffer.alloc(1) }),
          aborts: () => { const controller = new AbortController(); queueMicrotask(() => controller.abort()); return { signal: controller.signal, buffer: () => Buffer.alloc(64) }; },
        };
        const forms = {
          readFileSync: async options => fs.readFileSync(file, options),
          readFile: options => new Promise((resolve, reject) => fs.readFile(file, options, err => (err ? reject(err) : resolve()))),
          "promises.readFile": options => fs.promises.readFile(file, options),
        };
        (async () => {
          const before = lowest();
          const results = {};
          for (const [form, read] of Object.entries(forms)) {
            for (const [name, option] of Object.entries(options)) {
              if (form === "readFileSync" && name === "aborts") continue;
              const failure = await read(option()).then(() => "read", err => err.code ?? err.message);
              // The pool closes what an async form opened.
              for (let turn = 0; turn < 10000 && lowest() !== before; turn++) await new Promise(resolve => setImmediate(resolve));
              results[form + ", " + name] = [failure, lowest() - before];
            }
          }
          console.log(JSON.stringify(results));
        })();
      `,
    });
    const { stdout, stderr, exitCode } = await bunRun(join(String(dir), "leak.js"));
    const failures = { "throws": "thrown", "no view": "ERR_INVALID_ARG_TYPE", "too small": "ERR_INVALID_ARG_VALUE" };
    const expected: Record<string, [string, number]> = {};
    for (const form of Object.keys(forms)) {
      for (const [name, failure] of Object.entries(failures)) expected[`${form}, ${name}`] = [failure, 0];
      if (form !== "readFileSync") expected[`${form}, aborts`] = ["ABORT_ERR", 0];
    }
    expect({ stdout: JSON.parse(stdout || "null"), stderr, exitCode }).toEqual({
      stdout: expected,
      stderr: "",
      exitCode: 0,
    });
  });

  it("promises.readFile rejects with an error that has the frames of its caller", async () => {
    using dir = tempDir("readfile-buffer", { "f.txt": content });
    const file = join(String(dir), "f.txt");
    async function callerOfReadFile(options: object) {
      return await promises.readFile(file, options as never);
    }
    for (const options of [{ buffer: Buffer.alloc(3) }, { buffer: () => Buffer.alloc(3) }, { buffer: () => 42 }]) {
      const error = await callerOfReadFile(options).catch(error => error);
      expect(error).toBeInstanceOf(TypeError);
      expect(error.stack).toContain("callerOfReadFile");
    }
  });

  it("keeps the options, the function and the view that it returns while the file is read", async () => {
    using dir = tempDir("readfile-buffer", {
      "f.txt": content,
      "gc.js": `
        const fs = require("node:fs");
        const { heapStats } = require("bun:jsc");
        const file = require("node:path").join(__dirname, "f.txt");
        const forms = {
          readFileSync: async options => fs.readFileSync(file, options),
          readFile: options => new Promise((resolve, reject) => fs.readFile(file, options, (err, data) => (err ? reject(err) : resolve(data)))),
          "promises.readFile": options => fs.promises.readFile(file, options),
        };
        (async () => {
          // The promise of this function is protected from its first await on.
          await forms.readFile();
          Bun.gc(true);
          const before = heapStats().protectedObjectCount;
          const read = new Set();
          for (const [form, readFile] of Object.entries(forms)) {
            for (let i = 0; i < 20; i++) {
              const pending = readFile({
                buffer(size) {
                  Bun.gc(true);
                  return new Uint8Array(size + i);
                },
                encoding: i % 2 ? "utf8" : undefined,
              });
              Bun.gc(true);
              read.add(String(await pending));
            }
          }
          Bun.gc(true);
          console.log(JSON.stringify({ read: [...read], protected: heapStats().protectedObjectCount - before }));
        })();
      `,
    });
    expect(await bunRun(join(String(dir), "gc.js"))).toSpawn(JSON.stringify({ read: [content], protected: 0 }));
  });

  describe.each(asyncForms)("%s while the file is read", (form, read) => {
    // The string is made on the JS thread once the file is read, from the bytes that the view then has.
    it("a write to the view does not tear the string", async () => {
      const bytes = Buffer.alloc(4 << 20, "\u4f60");
      using dir = tempDir("readfile-buffer", { "big.txt": bytes });
      const view = new Uint8Array(bytes.length);
      const pending = read(join(String(dir), "big.txt"), { buffer: view, encoding: "utf8" }) as Promise<string>;
      for (let i = 0; i < 16; i++) view.fill(0x41 + i);
      const text = await pending;
      expect(text === Buffer.from(view.buffer).toString("utf8")).toBe(true);
    });

    // Node's callback form aborts the process here and its promise form rejects. The view has an ArrayBuffer
    // of its own before the read starts, and the pin on it makes a transfer copy.
    it("a transfer of the buffer leaves the view attached", async () => {
      const bytes = Buffer.alloc(256 << 10, 0x41);
      using dir = tempDir("readfile-buffer", { "big.bin": bytes });
      const target = Buffer.allocUnsafeSlow(bytes.length).fill(0);
      const pending = read(join(String(dir), "big.bin"), { buffer: target });
      const moved = target.buffer.transfer(0);
      const data = (await pending) as Buffer;
      expect({ moved: moved.byteLength, detached: target.buffer.detached, length: data.length }).toEqual({
        moved: 0,
        detached: false,
        length: bytes.length,
      });
      expect(data.buffer).toBe(target.buffer);
      expect(target.equals(bytes)).toBe(true);
    });

    it("fills a view of a WebAssembly.Memory", async () => {
      using dir = tempDir("readfile-buffer", { "f.txt": content });
      const file = join(String(dir), "f.txt");
      for (const shared of [false, true]) {
        const memory = new WebAssembly.Memory({ initial: 1, maximum: 4, shared });
        const data = (await read(file, { buffer: new Uint8Array(memory.buffer, 16, 32) })) as Buffer;
        expect({ over: data.buffer === memory.buffer, byteOffset: data.byteOffset, text: data.toString() }).toEqual({
          over: true,
          byteOffset: 16,
          text: content,
        });
        expect(await read(file, { buffer: new Uint8Array(memory.buffer, 64, 32), encoding: "latin1" })).toBe(content);
      }
    });

    // Node looks at the view after `grow()` has detached it, and reads nothing.
    it.each([undefined, "latin1"])(
      "a WebAssembly.Memory that grows has the bytes, and no Buffer over them (encoding: %p)",
      async encoding => {
        using dir = tempDir("readfile-buffer", { "f.txt": content });
        const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
        const pending = read(join(String(dir), "f.txt"), { buffer: new Uint8Array(memory.buffer, 16, 32), encoding });
        memory.grow(1);
        await expect(pending).rejects.toThrow(TypeError);
        expect(Buffer.from(memory.buffer, 16, content.length).toString()).toBe(content);
      },
    );

    it("fills a view of a SharedArrayBuffer that grows", async () => {
      using dir = tempDir("readfile-buffer", { "f.txt": content });
      const shared = new SharedArrayBuffer(64, { maxByteLength: 1 << 16 });
      const pending = read(join(String(dir), "f.txt"), { buffer: new Uint8Array(shared, 8, 32) });
      shared.grow(1 << 16);
      const data = (await pending) as Buffer;
      expect({ over: data.buffer === shared, byteOffset: data.byteOffset, text: data.toString() }).toEqual({
        over: true,
        byteOffset: 8,
        text: content,
      });
    });

    it("fills a view of a resizable ArrayBuffer", async () => {
      const bytes = Buffer.alloc(300000, "a");
      using dir = tempDir("readfile-buffer", { "f.txt": content, "big.txt": bytes });
      const backing = new ArrayBuffer(64, { maxByteLength: 1 << 20 });
      const data = (await read(join(String(dir), "f.txt"), { buffer: new Uint8Array(backing, 8) })) as Buffer;
      expect({ over: data.buffer === backing, byteOffset: data.byteOffset, text: data.toString() }).toEqual({
        over: true,
        byteOffset: 8,
        text: content,
      });

      // The buffer grows while the file is read: the bytes are where the view still is.
      backing.resize(400000);
      const pending = read(join(String(dir), "big.txt"), { buffer: new Uint8Array(backing, 8), encoding: "latin1" });
      backing.resize(1 << 20);
      expect((await pending) === bytes.toString()).toBe(true);
    });

    // The bytes of such a view are read aside, and as many as the file has: it has no size to say how many.
    it.skipIf(!isPosix)("fills a view of a resizable ArrayBuffer from a file without a size", async () => {
      using dir = tempDir("readfile-buffer", {});
      const fifo = join(String(dir), "fifo");
      mkfifo(fifo, 0o666);
      const length = 200 << 10;
      await using writer = Bun.spawn({
        cmd: [bunExe(), "-e", `require("fs").writeFileSync(process.argv[1], Buffer.alloc(${length}, "x"))`, fifo],
        env: bunEnv,
        stderr: "inherit",
      });
      const backing = new ArrayBuffer(1 << 20, { maxByteLength: 1 << 21 });
      const data = (await read(fifo, { buffer: new Uint8Array(backing, 8) })) as Buffer;
      expect({ over: data.buffer === backing, byteOffset: data.byteOffset, length: data.length }).toEqual({
        over: true,
        byteOffset: 8,
        length,
      });
      expect(data.equals(Buffer.alloc(length, "x"))).toBe(true);
      expect(await writer.exited).toBe(0);
    });

    // Node compares the sizes after `resize()`, with the same error, and reads nothing.
    it.each([undefined, "latin1"])(
      "a resizable ArrayBuffer that shrinks is too small (encoding: %p)",
      async encoding => {
        const bytes = Buffer.alloc(300000, "a");
        using dir = tempDir("readfile-buffer", { "big.txt": bytes });
        const file = join(String(dir), "big.txt");
        for (const [view, received] of [
          [(backing: ArrayBuffer) => new Uint8Array(backing, 8), 992],
          [(backing: ArrayBuffer) => new Uint8Array(backing, 8, 300000), 0],
        ] as const) {
          const backing = new ArrayBuffer(400000, { maxByteLength: 800000 });
          const pending = read(file, { buffer: view(backing), encoding });
          backing.resize(1000);
          await expect(pending).rejects.toMatchObject(
            tooSmall("is smaller than the file size of 300000 bytes", received),
          );
        }
      },
    );
  });
});

describe("open with a numeric flag boxed as a double", () => {
  // https://github.com/oven-sh/bun/issues/32505
  // Go's `syscall/js` (GOOS=js GOARCH=wasm) reads every argument out of wasm
  // linear memory with DataView.getFloat64, so a valid integer flag such as
  // 578 (O_RDWR|O_CREAT|O_TRUNC) reaches fs.open boxed as a double instead of
  // an int32. Node accepts any integer-valued number; Bun must too.
  const asDouble = (n: number) => new Float64Array([n])[0];

  it("openSync accepts a double-boxed flag and honors it", () => {
    using dir = tempDir("fs-flags-double", {});
    const file = join(String(dir), "sync.txt");
    const flags = asDouble(constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC);
    expect(Number.isInteger(flags)).toBe(true);

    const fd = openSync(file, flags, 0o666);
    try {
      writeSync(fd, "hello\n");
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(file, "utf8")).toBe("hello\n");
  });

  it("async open accepts a double-boxed flag and honors it", async () => {
    using dir = tempDir("fs-flags-double-async", {});
    const file = join(String(dir), "async.txt");
    const flags = asDouble(constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC);

    const { promise, resolve, reject } = Promise.withResolvers<number>();
    fs.open(file, flags, 0o666, (err, fd) => (err ? reject(err) : resolve(fd)));
    const fd = await promise;
    try {
      writeSync(fd, "world\n");
    } finally {
      closeSync(fd);
    }
    expect(readFileSync(file, "utf8")).toBe("world\n");
  });

  it("promises.open accepts a double-boxed flag and honors it", async () => {
    using dir = tempDir("fs-flags-double-promise", {});
    const file = join(String(dir), "promise.txt");
    const flags = asDouble(constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC);

    const handle = await promises.open(file, flags, 0o666);
    try {
      await handle.write("promise\n");
    } finally {
      await handle.close();
    }
    expect(readFileSync(file, "utf8")).toBe("promise\n");
  });

  it("still rejects a non-integer numeric flag", () => {
    using dir = tempDir("fs-flags-double-reject", {});
    const file = join(String(dir), "bad.txt");
    expect(() => openSync(file, asDouble(578.5), 0o666)).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
  });
});

describe("open flag string validation matches node", () => {
  // Node's stringToFlags is a case-sensitive exhaustive switch; anything not
  // in the table (including uppercase spellings like "W" or numeric strings
  // like "577") throws ERR_INVALID_ARG_VALUE.
  const validFlags = [
    "r",
    "rs",
    "sr",
    "r+",
    "rs+",
    "sr+",
    "w",
    "wx",
    "xw",
    "w+",
    "wx+",
    "xw+",
    "a",
    "ax",
    "xa",
    "as",
    "sa",
    "a+",
    "ax+",
    "xa+",
    "as+",
    "sa+",
  ];
  const invalidFlags = [
    "W",
    "R",
    "A",
    "A+",
    "R+",
    "W+",
    "RS",
    "Rs",
    "AS+",
    "0",
    "1",
    "577",
    "0o644",
    // Previously the Rust port parsed any leading-digit flag string into an
    // integer, so values at and past these width boundaries reached open(2).
    "65535",
    "65536",
    "2147483647",
    "2147483648",
    "4294967295",
    "4294967296",
    "xyz",
    "",
    true,
    // Node has no options-object form for open(): the second argument is always
    // the flags, so an object is just an invalid flags value. Only `{}` is listed
    // here because a populated object is rendered multi-line by the native error
    // inspector, where node (and util.inspect) render it on one line.
    {},
  ];

  it.each(invalidFlags)("openSync rejects flag %p with ERR_INVALID_ARG_VALUE", flag => {
    using dir = tempDir("fs-flags-invalid", {});
    const file = join(String(dir), "f.txt");
    let err: any;
    try {
      // @ts-expect-error intentionally passing bad flag types
      const fd = openSync(file, flag);
      closeSync(fd);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(TypeError);
    expect(err.code).toBe("ERR_INVALID_ARG_VALUE");
    // Node renders the received value with util.inspect.
    expect(err.message).toBe(`The argument 'flags' is invalid. Received ${inspect(flag)}`);
    expect(existsSync(file)).toBe(false);
  });

  it.each(validFlags)("openSync accepts flag %p", flag => {
    // O_EXCL ('x' in the flag string) fails on an existing file, while the
    // read-only flags need an existing file. Pick the target accordingly.
    using dir = tempDir("fs-flags-valid", { "existing.txt": "x" });
    const file = join(String(dir), flag.includes("x") ? "new.txt" : "existing.txt");
    const fd = openSync(file, flag);
    closeSync(fd);
  });

  it("callback open and promises.open reject uppercase flags", async () => {
    using dir = tempDir("fs-flags-invalid-async", {});
    const file = join(String(dir), "f.txt");
    // fs.open validates flags synchronously, matching Node.
    expect(() => fs.open(file, "W", () => {})).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
    await expect(promises.open(file, "W")).rejects.toMatchObject({
      name: "TypeError",
      code: "ERR_INVALID_ARG_VALUE",
    });
    expect(existsSync(file)).toBe(false);
  });

  it("rejects an options object as the flags argument across open, openSync and promises.open", async () => {
    // Only the code is asserted: a populated object is rendered multi-line by the
    // native error inspector, where node renders it on one line.
    using dir = tempDir("fs-flags-object", { "existing.txt": "x" });
    const file = join(String(dir), "existing.txt");
    for (const flags of [{}, { flags: "r" }, { flags: "w", mode: 0o666 }]) {
      // @ts-expect-error intentionally passing a bad flag type
      expect(() => openSync(file, flags)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
      // @ts-expect-error intentionally passing a bad flag type
      expect(() => fs.open(file, flags, () => {})).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
      // @ts-expect-error intentionally passing a bad flag type
      await expect(promises.open(file, flags)).rejects.toMatchObject({
        name: "TypeError",
        code: "ERR_INVALID_ARG_VALUE",
      });
    }
    // The file must be untouched: the old behavior silently opened it.
    expect(readFileSync(file, "utf8")).toBe("x");
  });

  it("readFileSync and writeFileSync reject uppercase flag option", () => {
    using dir = tempDir("fs-flags-invalid-rw", { "f.txt": "x" });
    const file = join(String(dir), "f.txt");
    expect(() => readFileSync(file, { flag: "R" })).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
    expect(() => writeFileSync(file, "y", { flag: "W" })).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
  });

  it("rejects a String wrapper object even when it boxes a valid flag", () => {
    // Node's stringToFlags is a strict-equality switch, so only a primitive
    // string can match; `new String("w")` is an object and must throw.
    using dir = tempDir("fs-flags-string-object", {});
    const file = join(String(dir), "f.txt");
    expect(() => readFileSync(file, { flag: new String("w") as any })).toThrowWithCode(
      TypeError,
      "ERR_INVALID_ARG_VALUE",
    );
    expect(() => writeFileSync(file, "y", { flag: new String("w") as any })).toThrowWithCode(
      TypeError,
      "ERR_INVALID_ARG_VALUE",
    );
    expect(existsSync(file)).toBe(false);
  });
});

describe("open/mkdir mode string validation matches node", () => {
  // The last two hold a non-Latin-1 code unit, so JSC stores them 16-bit; a
  // raw 8-bit read of the UTF-16 buffer sees only "\u3737"'s low byte 0x37
  // ("7") and would wrongly accept it as mode 7.
  const invalidModes = ["0o755", "+755", "7_5_5", "888", "7a5", "", "7\u20225", "\u3737"];

  it.each(invalidModes)("openSync rejects mode string %p with ERR_INVALID_ARG_VALUE", mode => {
    using dir = tempDir("fs-mode-invalid", {});
    const file = join(String(dir), "f.txt");
    expect(() => openSync(file, "w", mode)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
    expect(existsSync(file)).toBe(false);
  });

  // "37777777777" is exactly u32::MAX: Node crashes on an internal IsInt32()
  // assertion there, which Bun deliberately does not replicate.
  it.each(["755", "0755", "0644", "0", "37777777776", "37777777777"])("openSync accepts octal mode string %p", mode => {
    using dir = tempDir("fs-mode-valid", {});
    const file = join(String(dir), "f.txt");
    const fd = openSync(file, "w", mode);
    closeSync(fd);
    expect(existsSync(file)).toBe(true);
  });

  it("accepts a valid octal mode string regardless of JSC's internal string storage", () => {
    // JSC does not narrow: a UTF-16 decode yields a 16-bit string even when
    // its content ("755") is pure ASCII. Storage bitness must be invisible,
    // so it must parse identically to the 8-bit "755" literal.
    const sixteenBit = new TextDecoder("utf-16le").decode(new Uint8Array([0x37, 0, 0x35, 0, 0x35, 0]));
    expect(sixteenBit).toBe("755");
    using dir = tempDir("fs-mode-16bit", {});
    const eightBitPath = join(String(dir), "a.txt");
    const sixteenBitPath = join(String(dir), "b.txt");
    closeSync(openSync(eightBitPath, "w", "755"));
    closeSync(openSync(sixteenBitPath, "w", sixteenBit));
    expect(statSync(sixteenBitPath).mode).toBe(statSync(eightBitPath).mode);
  });

  // Node range-checks the parsed octal string with validateUint32, so a value
  // past u32::MAX is ERR_OUT_OF_RANGE, not ERR_INVALID_ARG_VALUE.
  it.each(["40000000000", "777777777777"])("openSync rejects octal mode string %p as out of range", mode => {
    using dir = tempDir("fs-mode-oor", {});
    const file = join(String(dir), "f.txt");
    expect(() => openSync(file, "w", mode)).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
    expect(existsSync(file)).toBe(false);
  });

  it.each(invalidModes)("mkdirSync rejects mode string %p with ERR_INVALID_ARG_VALUE", mode => {
    using dir = tempDir("fs-mode-invalid-mkdir", {});
    expect(() => mkdirSync(join(String(dir), "sub"), { mode })).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
  });

  it("rejects a String wrapper object as a mode", () => {
    // Node's parseFileMode only octal-parses `typeof value === 'string'`, so a
    // boxed String falls through to the number validator (ERR_INVALID_ARG_TYPE).
    using dir = tempDir("fs-mode-string-object", {});
    expect(() => openSync(join(String(dir), "f.txt"), "w", new String("755") as any)).toThrowWithCode(
      TypeError,
      "ERR_INVALID_ARG_TYPE",
    );
    // chmodSync has no options-bag form, so the wrapper reaches parseFileMode
    // directly and must be rejected the same way.
    const d = join(String(dir), "c");
    mkdirSync(d);
    expect(() => fs.chmodSync(d, new String("755") as any)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
  });

  it("mkdirSync treats a String wrapper as an options bag, like node", () => {
    // `typeof new String` is "object", so Node treats the wrapper as an options
    // bag and applies the default mode rather than parsing it as "700". Compare
    // against an options-less mkdirSync in the same process so umask cancels out.
    using dir = tempDir("fs-mode-mkdir-string-object", {});
    const wrapped = join(String(dir), "wrapped");
    const plain = join(String(dir), "plain");
    mkdirSync(wrapped, new String("700") as any);
    mkdirSync(plain);
    expect(statSync(wrapped).mode).toBe(statSync(plain).mode);
  });
});

describe("writeFileSync", () => {
  it.each([
    ["", undefined, "EISDIR"],
    ["a", undefined, "EISDIR"],
    ["a", { flag: "wx" }, "EEXIST"],
  ])("fails to open a directory for %j with %j", (data, options, code) => {
    using dir = tempDir("write-file-to-directory", {});
    expect(() => writeFileSync(String(dir), data, options)).toThrow(
      expect.objectContaining({ code, syscall: "open", path: String(dir) }),
    );
  });

  it("works", () => {
    const path = `${tmpdirSync()}/writeFileSync.txt`;
    writeFileSync(path, "File written successfully", "utf8");

    expect(readFileSync(path, "utf8")).toBe("File written successfully");
  });
  it("write file with mode, issue #3740", () => {
    const path = `${tmpdirSync()}/writeFileSyncWithMode.txt`;
    writeFileSync(path, "bun", { mode: 33188 });
    const stat = fs.statSync(path);
    expect(stat.mode).toBe(isWindows ? 33206 : 33188);
  });
  it("returning Buffer works", () => {
    const buffer = new Buffer([
      70, 105, 108, 101, 32, 119, 114, 105, 116, 116, 101, 110, 32, 115, 117, 99, 99, 101, 115, 115, 102, 117, 108, 108,
      121,
    ]);
    const path = `${tmpdirSync()}/blob.writeFileSync.txt`;
    writeFileSync(path, buffer);
    const out = readFileSync(path);

    for (let i = 0; i < buffer.length; i++) {
      expect(buffer[i]).toBe(out[i]);
    }
  });
  it("returning ArrayBuffer works", () => {
    const buffer = new Buffer([
      70, 105, 108, 101, 32, 119, 114, 105, 116, 116, 101, 110, 32, 115, 117, 99, 99, 101, 115, 115, 102, 117, 108, 108,
      121,
    ]);
    const path = `${tmpdirSync()}/blob2.writeFileSync.txt`;
    writeFileSync(path, buffer);
    const out = readFileSync(path);

    for (let i = 0; i < buffer.length; i++) {
      expect(buffer[i]).toBe(out[i]);
    }
  });
});

describe("writeFile/appendFile data argument", () => {
  it("rejects a String wrapper object on the sync and callback paths, like node", () => {
    // Node only accepts primitive strings here (`new String("x")` is an
    // object), unlike most other string-or-buffer arguments, which unwrap it.
    // The callback forms validate before scheduling anything, so they throw
    // synchronously too. (fs.promises.* is different: there node accepts any
    // iterable, which a String object is.)
    using dir = tempDir("fs-data-string-object", {});
    const file = (name: string) => join(String(dir), name);
    const data = new String("data") as any;

    expect(() => writeFileSync(file("write-sync.txt"), data)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    expect(() => fs.appendFileSync(file("append-sync.txt"), data)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    expect(() => fs.writeFile(file("write-cb.txt"), data, () => {})).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    expect(() => fs.appendFile(file("append-cb.txt"), data, () => {})).toThrowWithCode(
      TypeError,
      "ERR_INVALID_ARG_TYPE",
    );

    expect(readdirSync(String(dir))).toEqual([]);
  });
});

function triggerDOMJIT(target: fs.Stats, fn: (..._: any[]) => any, result: any) {
  for (let i = 0; i < 9999; i++) {
    if (fn.apply(target) !== result) {
      throw new Error("DOMJIT failed");
    }
  }
}

describe("lstat", () => {
  it("file metadata is correct", () => {
    const fileStats = lstatSync(join(import.meta.dir, "fs-stream.js"));
    expect(fileStats.isSymbolicLink()).toBe(false);
    expect(fileStats.isFile()).toBe(true);
    expect(fileStats.isDirectory()).toBe(false);

    triggerDOMJIT(fileStats, fileStats.isFile, true);
    triggerDOMJIT(fileStats, fileStats.isDirectory, false);
    triggerDOMJIT(fileStats, fileStats.isSymbolicLink, false);
  });

  it("folder metadata is correct", () => {
    const path = join(import.meta.dir, "../../../../test");
    const fileStats = lstatSync(path);
    expect(fileStats.isSymbolicLink()).toBe(false);
    expect(fileStats.isFile()).toBe(false);
    expect(fileStats.isDirectory()).toBe(true);

    triggerDOMJIT(fileStats, fileStats.isFile, false);
    triggerDOMJIT(fileStats, fileStats.isDirectory, true);
    triggerDOMJIT(fileStats, fileStats.isSymbolicLink, false);
  });

  it("symlink metadata is correct", () => {
    const link = join(tmpdirSync(), `fs-stream.link.js`);
    symlinkSync(join(import.meta.dir, "fs-stream.js"), link);
    const linkStats = lstatSync(link);
    expect(linkStats.isSymbolicLink()).toBe(true);
    expect(linkStats.isFile()).toBe(false);
    expect(linkStats.isDirectory()).toBe(false);

    triggerDOMJIT(linkStats, linkStats.isFile, false);
    triggerDOMJIT(linkStats, linkStats.isDirectory, false);
    triggerDOMJIT(linkStats, linkStats.isSymbolicLink, true);
  });
});

it("symlink", () => {
  const actual = join(tmpdirSync(), "fs-symlink.txt");
  try {
    unlinkSync(actual);
  } catch (e) {}

  symlinkSync(import.meta.path, actual);

  expect(realpathSync(actual)).toBe(realpathSync(import.meta.path));
});

it.if(isPosix)("realpathSync doesn't block on FIFO", () => {
  const path = join(tmpdirSync(), "test-fs-fifo-block.fifo");
  mkfifo(path, 0o666);
  realpathSync(path);
  unlinkSync(path);
});

const realpathVariants = {
  "realpathSync": fs.realpathSync,
  "realpath": promisify(fs.realpath),
  "realpathSync.native": fs.realpathSync.native,
  "realpath.native": promisify(fs.realpath.native),
  "promises.realpath": fs.promises.realpath,
};
/** What each variant answers for each path: a path relative to `root`, or an error code. */
async function resolveWithEveryVariant(root: string, paths: string[]) {
  const results: Record<string, string[]> = {};
  for (const [variant, realpath] of Object.entries(realpathVariants)) {
    results[variant] = [];
    for (const path of paths) {
      try {
        results[variant].push(relative(root, await realpath(path)));
      } catch (e: any) {
        results[variant].push(e.code);
      }
    }
  }
  return results;
}
const forEveryVariant = (expected: string[]) =>
  Object.fromEntries(Object.keys(realpathVariants).map(variant => [variant, expected]));

// FreeBSD's realpath still opens the path.
it.if(isPosix && !isFreeBSD)("realpath does not open what its path leads to", async () => {
  using dir = tempDir("realpath", { "file": "", "dir/inside": "" });
  const root = String(dir);
  using server = Bun.listen({ unix: join(root, "socket"), socket: { data() {} } });
  const names = ["file", "dir", "socket"];
  for (const name of names) symlinkSync(name, join(root, "to-" + name));
  fs.chmodSync(join(root, "file"), 0);
  fs.chmodSync(join(root, "dir"), 0o100);
  try {
    const refusals: Record<string, string> = {
      "file": "EACCES",
      "dir": "EACCES",
      "socket": isMacOS ? "EOPNOTSUPP" : "ENXIO",
    };
    // Root can open the file and the directory.
    for (const name of process.getuid!() === 0 ? ["socket"] : names) {
      expect(() => closeSync(openSync(join(root, name), "r"))).toThrow(
        expect.objectContaining({ code: refusals[name] }),
      );
    }
    const paths = [...names.flatMap(name => [name, "to-" + name]), "dir/inside", "to-dir/inside"];
    expect(
      await resolveWithEveryVariant(
        root,
        paths.map(path => join(root, path)),
      ),
    ).toEqual(forEveryVariant(["file", "file", "dir", "dir", "socket", "socket", "dir/inside", "dir/inside"]));
  } finally {
    fs.chmodSync(join(root, "dir"), 0o755);
  }
});

// Linux needs one for `O_PATH`.
it.if(isMacOS)("realpath needs no file descriptor", async () => {
  using dir = tempDir("realpath", { "file": "" });
  symlinkSync("loop", join(String(dir), "loop"));
  const script = `
    const fs = require("node:fs");
    const { relative } = require("node:path");
    // getcwd() needs a descriptor on macOS.
    const cwd = process.cwd();
    try {
      for (;;) fs.openSync("/dev/null", "r");
    } catch (e) {
      console.log(e.code);
    }
    for (const path of ["file", "missing", "file/below", "loop"]) {
      for (const realpath of [fs.realpathSync, fs.realpathSync.native]) {
        try {
          console.log(path, relative(cwd, realpath(path)));
        } catch (e) {
          console.log(path, e.code);
        }
      }
    }
  `;
  await using proc = Bun.spawn({
    cmd: ["/bin/sh", "-c", 'ulimit -n 128 && exec "$@"', "sh", bunExe(), "-e", script],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual([
    "EMFILE",
    "file file",
    "file file",
    "missing ENOENT",
    "missing ENOENT",
    "file/below ENOTDIR",
    "file/below ENOTDIR",
    "loop ELOOP",
    "loop ELOOP",
  ]);
  expect(exitCode).toBe(0);
});

// FreeBSD only has /dev/fd/0 to 2 unless fdescfs is mounted.
it.if(isPosix && !isFreeBSD)("realpath leads from /dev/fd to the open file", async () => {
  using dir = tempDir("realpath", { "file": "" });
  const fd = openSync(join(String(dir), "file"), "r");
  try {
    expect(await resolveWithEveryVariant(String(dir), ["/dev/fd/" + fd])).toEqual(forEveryVariant(["file"]));
  } finally {
    closeSync(fd);
  }
});

it.if(isMacOS)("realpath resolves what macOS only resolves for open()", async () => {
  using dir = tempDir("realpath", { "file": "", "forked": "", "denied": "" });
  const root = String(dir);
  writeFileSync(join(root, "forked/..namedfork/rsrc"), "fork");
  const deny = Bun.spawnSync(["/bin/chmod", "+a", "everyone deny readattr", join(root, "denied")]);
  expect(deny.stderr.toString()).toBe("");
  expect(deny.exitCode).toBe(0);
  try {
    const cases = [
      [join(root, "forked/..namedfork/rsrc"), "forked/..namedfork/rsrc"],
      [join(root, "denied"), "denied"],
    ];
    // macOS 15.4 is the first with these prefixes.
    if (existsSync("/.nofollow" + root)) {
      // 1,020 bytes fit in PATH_MAX, and no longer do after a prefix.
      let deep = root;
      while (deep.length < 1020) deep += "/" + Buffer.alloc(Math.min(200, 1019 - deep.length), "d").toString();
      mkdirSync(deep, { recursive: true });
      symlinkSync(deep, join(root, "to-deep"));
      cases.push(
        ["/.nofollow" + join(root, "file"), "file"],
        ["/.resolve/1" + join(root, "file"), "file"],
        ["/.resolve/0" + join(root, "to-deep"), relative(root, deep)],
      );
    }
    expect(
      await resolveWithEveryVariant(
        root,
        cases.map(([path]) => path),
      ),
    ).toEqual(forEveryVariant(cases.map(([, expected]) => expected)));
  } finally {
    Bun.spawnSync(["/bin/chmod", "-N", join(root, "denied")]);
  }
});

// Regression guard for realpathSync on POSIX hosts. On Linux, getFdPath has
// a /dev/fd fallback for environments where /proc is broken (FreeBSD
// Linuxulator) or absent (minimal containers).
it.if(isPosix)("realpathSync resolves root, regular files, and symlinks", () => {
  expect(realpathSync("/")).toBe("/");

  const self = realpathSync(import.meta.path);
  expect(self).toStartWith("/");
  expect(existsSync(self)).toBe(true);

  using dir = tempDir("fs-realpath-getfdpath", {});
  const linkPath = join(String(dir), "link");
  symlinkSync(import.meta.path, linkPath);
  expect(realpathSync(linkPath)).toBe(self);
});

it.if(isPosix)("realpath reads its path the way Node does", async () => {
  using dir = tempDir("fs-realpath-path", {
    "file": "",
    "y": "",
    "dir/y": "",
    "dir/sub/x": "",
    "a\\b": "",
    "a/b": "",
    "\\c": "",
    "C:\\d": "",
    "w\\d/z": "",
    "e\\/z": "",
    "e/z": "",
  });
  symlinkSync("dir/sub", join(String(dir), "link"));

  // fs.realpath starts from path.resolve(path). fs.realpath.native and
  // fs.promises.realpath leave the whole path to the system.
  const cases: [path: string, resolved: string, native: string][] = [
    ["a\\b", "/a\\b", "/a\\b"],
    ["\\c", "/\\c", "/\\c"],
    ["C:\\d", "/C:\\d", "/C:\\d"],
    ["w\\d/z", "/w\\d/z", "/w\\d/z"],
    ["w\\d/../file", "/file", "/file"],
    ["a\\..\\file", "ENOENT lstat", "ENOENT realpath"],
    ["file/", "/file", "ENOTDIR realpath"],
    ["file/..", "", "ENOTDIR realpath"],
    ["nope/../file", "/file", "ENOENT realpath"],
    ["link/../y", "/y", "/dir/y"],
  ];

  const script = `
    import fs from "node:fs";
    import { promisify } from "node:util";
    const cwd = process.cwd();
    const impls = [
      fs.realpathSync,
      promisify(fs.realpath),
      fs.realpathSync.native,
      promisify(fs.realpath.native),
      fs.promises.realpath,
    ];
    async function run(path) {
      const results = [];
      for (const impl of impls) {
        try {
          results.push((await impl(path)).slice(cwd.length));
        } catch (err) {
          results.push(err.code + " " + err.syscall);
        }
      }
      return results;
    }
    const out = [];
    for (const path of ${JSON.stringify(cases.map(([path]) => path))}) {
      out.push(await run(path), await run(cwd + "/" + path), await run(Buffer.from(path)));
    }
    out.push(await run(""));
    process.chdir("w\\\\d");
    out.push(await run("."), await run("z"));
    process.chdir("../e\\\\");
    out.push(await run("."), await run("z"));
    console.log(JSON.stringify(out));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const row = (resolved: string, native: string) => [resolved, resolved, native, native, native];
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual([
    ...cases.flatMap(([, resolved, native]) => Array(3).fill(row(resolved, native))),
    row("", "ENOENT realpath"),
    row("/w\\d", "/w\\d"),
    row("/w\\d/z", "/w\\d/z"),
    row("/e\\", "/e\\"),
    row("/e\\/z", "/e\\/z"),
  ]);
  expect(exitCode).toBe(0);
});

it.if(isLinux)("realpath.native throws ENOENT for a working directory that was removed", async () => {
  using dir = tempDir("fs-realpath-removed-cwd", {});

  const script = `
    import fs from "node:fs";
    import { promisify } from "node:util";
    const root = process.cwd();
    const impls = [fs.realpathSync.native, promisify(fs.realpath.native), fs.promises.realpath];
    async function run(path) {
      const results = [];
      for (const impl of impls) {
        try {
          results.push((await impl(path)).slice(root.length));
        } catch (err) {
          results.push(err.code + " " + err.path);
        }
      }
      return results;
    }
    const out = [];
    fs.mkdirSync("gone/sub", { recursive: true });
    process.chdir("gone/sub");
    fs.rmSync(root + "/gone", { recursive: true });
    out.push(await run("."), await run("./"), await run(".."), await run("../.."));
    fs.mkdirSync(root + "/gone/sub (deleted)", { recursive: true });
    out.push(await run("."));
    process.chdir(root + "/gone/sub (deleted)");
    out.push(await run("."));
    // With the suffix, this name is longer than a name can be.
    const long = root + "/" + Buffer.alloc(250, "x").toString();
    fs.mkdirSync(long);
    process.chdir(long);
    fs.rmdirSync(long);
    out.push(await run("."));
    console.log(JSON.stringify(out));
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toEqual(
    ["ENOENT .", "ENOENT ./", "ENOENT ..", "", "ENOENT .", "/gone/sub (deleted)", "ENOENT ."].map(result =>
      Array(3).fill(result),
    ),
  );
  expect(exitCode).toBe(0);
});

it("promises.realpath is realpath.native", async () => {
  const { root } = path.parse(process.cwd());
  expect(await promises.realpath(root)).toBe(realpathSync.native(root));
  expect(await promises.realpath(root)).toEndWith(path.sep);

  using dir = tempDir("fs-promises-realpath", {});
  await expect(promises.realpath(join(String(dir), "nope"))).rejects.toMatchObject({
    code: "ENOENT",
    syscall: "realpath",
  });
});

// src/sys/sys.zig getFdPath has an exhaustive per-OS switch: .windows
// (GetFinalPathNameByHandle), .mac (F_GETPATH), .linux (/proc/self/fd, also
// covers Android), .freebsd (fcntl F_KINFO + struct_kinfo_file). On every
// non-Windows target Bun ships, fd→path resolution is implemented — there is
// no platform that falls through to ENOSYS. realpathSync on POSIX is
// open() → getFdPath(fd), so an ENOSYS here means the per-OS arm is missing.
it.skipIf(isWindows)("realpathSync (getFdPath) is implemented on every POSIX target — never ENOSYS", () => {
  using dir = tempDir("fs-getfdpath-platform-arm", { "probe.txt": "x" });
  const probe = join(String(dir), "probe.txt");

  let resolved: string;
  try {
    resolved = realpathSync(probe);
  } catch (e: any) {
    // The Zig spec never returns ENOSYS from getFdPath: every Environment.os
    // value has a real implementation. If this fires, a target (FreeBSD's
    // F_KINFO arm, or Android via the .linux /proc/self/fd arm) was dropped.
    expect(e?.code).not.toBe("ENOSYS");
    expect(e?.errno).not.toBe(-os.constants.errno.ENOSYS);
    throw e;
  }

  expect(resolved).toStartWith("/");
  expect(readFileSync(resolved, "utf8")).toBe("x");
  // Idempotent: resolving the canonical path returns itself.
  expect(realpathSync(resolved)).toBe(resolved);
});

it("readlink", () => {
  const actual = join(tmpdirSync(), "fs-readlink.txt");
  try {
    unlinkSync(actual);
  } catch (e) {}

  symlinkSync(import.meta.path, actual);

  expect(readlinkSync(actual)).toBe(realpathSync(import.meta.path));
});

describe("readlink encoding option", () => {
  const base = tmpdirSync();
  const link = join(base, "lnk");
  let targetBytes: Buffer;
  beforeAll(() => {
    symlinkSync(join(base, "tgt-dé"), link);
    targetBytes = readlinkSync(link, { encoding: "buffer" }) as Buffer;
  });

  it("'buffer' returns a Buffer", () => {
    expect(Buffer.isBuffer(targetBytes)).toBe(true);
    expect(targetBytes.includes(Buffer.from("tgt-dé", "utf8"))).toBe(true);
  });

  it.each(["hex", "base64", "base64url", "latin1"] as const)("'%s' re-encodes the target", encoding => {
    const result = readlinkSync(link, { encoding });
    expect(typeof result).toBe("string");
    expect(result).toBe(targetBytes.toString(encoding));
  });

  it("default utf8 still returns a string", () => {
    const result = readlinkSync(link);
    expect(typeof result).toBe("string");
    expect(result).toBe(targetBytes.toString("utf8"));
  });
});

// On FUSE / some network filesystems a symlink target can exceed PATH_MAX,
// and POSIX readlink() may return exactly buf.len (truncated). Bun used to
// write the NUL terminator at buf[rc] which would be one past the end of the
// stack PathBuffer in that case. We can't create a >= PATH_MAX target on a
// normal filesystem, but we can exercise the longest-possible target to make
// sure the bounds check in sys.readlink doesn't fire early.
it.skipIf(isWindows)("readlink with PATH_MAX-1 target", () => {
  const dir = tmpdirSync();
  // Find the longest target the local filesystem will accept for symlink(2).
  // On Linux this is 4095, on macOS 1023. Bun's own path validation silently
  // replaces the target with "" when it is exactly MAX_PATH_BYTES long (and
  // Darwin accepts symlink("", link)), so start just below that boundary on
  // each platform rather than probing through it.
  let len = process.platform === "darwin" ? 1023 : 4095;
  let link: string;
  let target: string;
  while (true) {
    link = join(dir, "l" + len);
    target = Buffer.alloc(len, "x").toString();
    try {
      symlinkSync(target, link);
      break;
    } catch {
      if (len <= 1) throw new Error("could not create any symlink");
      len--;
    }
  }
  // readlinkSync must return the exact target, not error and not truncate.
  expect(readlinkSync(link).length).toBe(len);
  expect(readlinkSync(link)).toBe(target);
});

it.if(isWindows)("symlink on windows with forward slashes", async () => {
  const r = tmpdirSync();
  await fs.promises.rm(join(r, "files/2024"), { recursive: true, force: true });
  await fs.promises.mkdir(join(r, "files/2024"), { recursive: true });
  await fs.promises.writeFile(join(r, "files/2024/123.txt"), "text");
  await fs.promises.symlink("files/2024/123.txt", join(r, "file-sym.txt"));
  expect(await fs.promises.readlink(join(r, "file-sym.txt"))).toBe("files\\2024\\123.txt");
});

it("realpath async", async () => {
  const actual = join(tmpdirSync(), "fs-realpath.txt");
  try {
    unlinkSync(actual);
  } catch (e) {}

  symlinkSync(import.meta.path, actual);

  expect(await promises.realpath(actual)).toBe(realpathSync(import.meta.path));
  const tasks = new Array(500);
  for (let i = 0; i < 500; i++) {
    const current = actual + i;
    tasks[i] = promises.realpath(current).then(
      () => {
        throw new Error("should not get here");
      },
      e => {
        expect(e?.path).toBe(current);
      },
    );
  }
  await Promise.all(tasks);

  const { promise, resolve, reject } = Promise.withResolvers();
  fs.realpath(actual, (err, path) => {
    err ? reject(err) : resolve(path);
  });
  expect(await promise).toBe(realpathSync(import.meta.path));
}, 30_000);

describe("stat", () => {
  it("async calls do not keep a Buffer path alive after they complete", async () => {
    using dir = tempDir("fs-async-buffer-path", { x: "hello" });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const fs = require("fs");
        const file = Buffer.from(require("path").join(process.argv[1], "x"));
        const missing = Buffer.from(require("path").join(process.argv[1], "missing"));
        for (let i = 0; i < 200; i++) {
          await fs.promises.stat(Buffer.from(file));
          await fs.promises.readFile(Buffer.from(file));
          await fs.promises.writeFile(Buffer.from(file), Buffer.from("hello"));
          await fs.promises.stat(Buffer.from(missing)).catch(() => {});
        }
        Bun.gc(true);
        console.log(require("bun:jsc").heapStats().objectTypeCounts.Uint8Array);`,
        String(dir),
      ],
      env: bunEnv,
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    const live = Number(stdout);
    expect(Number.isFinite(live)).toBe(true);
    expect(live).toBeLessThan(200);
    expect(exitCode).toBe(0);
  });

  it("file metadata is correct", () => {
    const fileStats = statSync(join(import.meta.dir, "fs-stream.js"));
    expect(fileStats.isSymbolicLink()).toBe(false);
    expect(fileStats.isFile()).toBe(true);
    expect(fileStats.isDirectory()).toBe(false);

    triggerDOMJIT(fileStats, fileStats.isFile, true);
    triggerDOMJIT(fileStats, fileStats.isDirectory, false);
    triggerDOMJIT(fileStats, fileStats.isSymbolicLink, false);
  });

  it("folder metadata is correct", () => {
    const path = join(import.meta.dir, "../../../../test");
    const fileStats = statSync(path);
    expect(fileStats.isSymbolicLink()).toBe(false);
    expect(fileStats.isFile()).toBe(false);
    expect(fileStats.isDirectory()).toBe(true);
    expect(typeof fileStats.dev).toBe("number");
    expect(typeof fileStats.ino).toBe("number");
    expect(typeof fileStats.mode).toBe("number");
    expect(typeof fileStats.nlink).toBe("number");
    expect(typeof fileStats.uid).toBe("number");
    expect(typeof fileStats.gid).toBe("number");
    expect(typeof fileStats.rdev).toBe("number");
    expect(typeof fileStats.size).toBe("number");
    expect(typeof fileStats.blksize).toBe("number");
    expect(typeof fileStats.blocks).toBe("number");
    expect(typeof fileStats.atimeMs).toBe("number");
    expect(typeof fileStats.mtimeMs).toBe("number");
    expect(typeof fileStats.ctimeMs).toBe("number");
    expect(typeof fileStats.birthtimeMs).toBe("number");
    expect(typeof fileStats.atime).toBe("object");
    expect(typeof fileStats.mtime).toBe("object");
    expect(typeof fileStats.ctime).toBe("object");
    expect(typeof fileStats.birthtime).toBe("object");

    triggerDOMJIT(fileStats, fileStats.isFile, false);
    triggerDOMJIT(fileStats, fileStats.isDirectory, true);
    triggerDOMJIT(fileStats, fileStats.isSymbolicLink, false);
  });

  it("stat returns ENOENT", () => {
    try {
      statSync(`${tmpdir()}/doesntexist`);
      throw "statSync should throw";
    } catch (e: any) {
      expect(e.code).toBe("ENOENT");
    }

    try {
      statSync("");
      throw "statSync should throw";
    } catch (e: any) {
      expect(e.code).toBe("ENOENT");
    }
  });
});

describe("exist", () => {
  it("should return false with invalid path", () => {
    expect(existsSync("/pathNotExist")).toBe(false);
  });

  it("should return false with empty string", () => {
    expect(existsSync("")).toBe(false);
  });
});

describe("fs.exists", () => {
  it("should throw TypeError with invalid argument", done => {
    let err: any = undefined;
    try {
      // @ts-ignore
      fs.exists(import.meta.path);
    } catch (e) {
      err = e;
    }
    try {
      expect(err).not.toBeUndefined();
      expect(err).toBeInstanceOf(TypeError);
      // @ts-ignore
      expect(err.code).toStrictEqual("ERR_INVALID_ARG_TYPE");
      done();
    } catch (e) {
      done(e);
    }
  });
  it("should return false with invalid path", done => {
    fs.exists(`${tmpdir()}/test-fs-exists-${Date.now()}`, exists => {
      try {
        expect(exists).toBe(false);
        done();
      } catch (e) {
        done(e);
      }
    });
  });
  it("should return true with existed path", done => {
    fs.exists(import.meta.path, exists => {
      try {
        expect(exists).toBe(true);
        done();
      } catch (e) {
        done(e);
      }
    });
  });
  it("should work with util.promisify when path exists", async () => {
    const fsexists = promisify(fs.exists);
    expect(await fsexists(import.meta.path)).toBe(true);
  });
  it("should work with util.promisify when path doesn't exist", async () => {
    const fsexists = promisify(fs.exists);
    expect(await fsexists(`${tmpdir()}/test-fs-exists-${Date.now()}`)).toBe(false);
  });
});

describe("rm", () => {
  it.skipIf(!isLinux)("waits between retries", async () => {
    const options = { maxRetries: 2, retryDelay: 20 };
    let start = performance.now();
    expect(() => rmSync("/proc/self/status", options)).toThrow(expect.objectContaining({ code: "EPERM" }));
    expect(performance.now() - start).toBeGreaterThanOrEqual(59);
    start = performance.now();
    await expect(promises.rm("/proc/self/status", options)).rejects.toMatchObject({ code: "EPERM" });
    expect(performance.now() - start).toBeGreaterThanOrEqual(58);
  });

  it.skipIf(!isWindows).each(["", "\\"])("removes a directory that is written as a device path (%j)", end => {
    using dir = tempDir("rm-device-path", { "sub/a.txt": "" });
    rmSync(`\\\\.\\${dir}\\sub${end}`, { recursive: true, force: true });
    expect(readdirSync(String(dir))).toEqual([]);
  });

  it.concurrent.skipIf(!isWindows).each(["sub/.", "sub/a.txt/."])(
    "force does not hide that %s cannot be removed",
    async name => {
      using dir = tempDir("rm-dot", { "sub/a.txt": "" });
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `fs.promises.rm("${name}", { recursive: true, force: true }).catch(e => console.log(e.code))`,
        ],
        env: bunEnv,
        cwd: String(dir),
        stderr: "inherit",
      });
      const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
      expect(stdout).toBe("EINVAL\n");
      expect(exitCode).toBe(0);
    },
  );

  it.each([
    ["files", "", (path: string) => writeFileSync(path, ""), unlinkSync],
    ["directories", "", mkdirSync, rmdirSync],
    ["files 16 levels down", "a/".repeat(15), (path: string) => writeFileSync(path, ""), unlinkSync],
    ["directories 16 levels down", "a/".repeat(15), mkdirSync, rmdirSync],
  ])("removes the directory if %s in it vanish meanwhile", async (_, nested, create, remove) => {
    using dir = tempDir("rm-vanishing", {});
    const root = join(String(dir), "root");
    const names = Array.from({ length: 30 }, (_, i) => join(root, nested, String(i).padStart(2, "0")));
    for (const force of [true, false, true, false, true, false]) {
      mkdirSync(join(root, nested), { recursive: true });
      for (const name of names) create(name);
      const removed = promises.rm(root, { recursive: true, force });
      for (const name of names.toReversed()) {
        try {
          remove(name);
        } catch {}
      }
      // Windows lists a directory until the handle that deleted it is closed.
      const code = await removed.catch(error => error.code);
      expect(existsSync(root)).toBe(isWindows && code === "ENOTEMPTY");
      if (code !== "ENOTEMPTY") expect(code).toBeUndefined();
    }
  });

  it("removes a file", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.txt`;
    writeFileSync(path, "File written successfully", "utf8");
    expect(existsSync(path)).toBe(true);
    rmSync(path);
    expect(existsSync(path)).toBe(false);
  });

  it("removes a dir", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir`;
    try {
      mkdirSync(path);
    } catch (e) {}
    expect(existsSync(path)).toBe(true);
    rmSync(path, { recursive: true });
    expect(existsSync(path)).toBe(false);
  });

  it("removes a dir recursively", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir/foo/bar`;
    try {
      mkdirSync(path, { recursive: true });
    } catch (e) {}
    expect(existsSync(path)).toBe(true);
    rmSync(join(path, "../../"), { recursive: true });
    expect(existsSync(path)).toBe(false);
  });

  it.skipIf(isWindows)("closes a directory that got the number of a closed standard stream", async () => {
    using dir = tempDir("rm-closed-stdin", { "tree/nested/file.txt": "" });
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const fs = require("fs");
         fs.closeSync(0);
         fs.rmSync("tree", { recursive: true });
         console.log(fs.existsSync("tree"), fs.openSync(".", "r"));`,
      ],
      env: bunEnv,
      cwd: String(dir),
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "false 0\n", stderr: "", exitCode: 0 });
  });

  // On Windows a leading-separator, drive-less path like "/foo/bar" is
  // "rooted" and must be resolved against the cwd's drive. existsSync/
  // statSync/unlinkSync all do this; recursive rmSync must agree
  // or cleanup helpers (rmSync(dir, { recursive: true, force: true })) silently
  // no-op on directories existsSync just said were there.
  //
  // Derive the driveless-but-rooted path from tmpdir() so all writes stay
  // inside the existing temp area instead of creating <drive>:\tmp at the
  // drive root. Only meaningful when cwd and tmpdir share a drive (always
  // true on CI); otherwise the driveless path resolves to a different
  // physical location, so skip.
  const cwdDrive = process.cwd().slice(0, 2);
  const tmpDrive = tmpdir().slice(0, 2);
  const sameDriveAsCwd = isWindows && cwdDrive.toLowerCase() === tmpDrive.toLowerCase();
  const drivelessTmp = tmpdir()
    .replace(/^[a-zA-Z]:/, "")
    .replaceAll("\\", "/");

  it.skipIf(!sameDriveAsCwd)("rmSync recursive agrees with existsSync for rooted POSIX-style paths", () => {
    const dir = `${drivelessTmp}/bun-rm-posix-path-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + "/inner.txt", "x");
    expect(fs.existsSync(dir)).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(fs.existsSync(dir)).toBe(false);
  });

  // A recursive rm holds a view of the cwd for the whole walk. On Windows the
  // cwd is a real handle that process.chdir() closes and replaces, and the
  // closed value is reissued to the next object created. That view used to be
  // an owning Dir: when the walk ended after a chdir it no longer matched the
  // current cwd handle and was closed, which closed the object that had the
  // old value by then (here: events created right after the chdir, in the
  // crash reports the handle of a worker thread).
  it.if(isWindows)(
    "recursive rm on the thread pool does not close the old cwd handle after process.chdir()",
    async () => {
      using dir = tempDir("rm-across-chdir", {
        "fixture.js": /* js */ `
        import { dlopen } from "bun:ffi";
        import fs from "node:fs";
        import path from "node:path";
        const k32 = dlopen("kernel32.dll", {
          CreateEventW: { args: ["ptr", "i32", "i32", "ptr"], returns: "ptr" },
          WaitForSingleObject: { args: ["ptr", "u32"], returns: "u32" },
          CloseHandle: { args: ["ptr"], returns: "i32" },
        }).symbols;
        const WAIT_OBJECT_0 = 0;

        const tree = path.resolve("tree");
        fs.mkdirSync(tree);
        for (let i = 0; i < 1500; i++) fs.writeFileSync(path.join(tree, String(i).padStart(5, "0")), "");
        const elsewhere = path.resolve("elsewhere");
        fs.mkdirSync(elsewhere);

        // The walk runs on a thread pool thread and takes its view of the cwd
        // when it starts. Wait until it has started deleting.
        const removal = fs.promises.rm(tree, { recursive: true });
        const sentinels = ["00000", "00500", "01000", "01499"].map(name => path.join(tree, name));
        while (sentinels.every(file => fs.existsSync(file))) await Bun.sleep(1);
        // Retire the cwd handle the walk is holding a view of, then give its
        // value to objects whose state we can check: signaled events.
        process.chdir(elsewhere);
        const events = [];
        for (let i = 0; i < 1024; i++) events.push(Number(k32.CreateEventW(null, 1, 1, null)));
        await removal;
        const closed = events.filter(event => k32.WaitForSingleObject(event, 0) !== WAIT_OBJECT_0).length;
        for (const event of events) k32.CloseHandle(event);
        if (closed) throw new Error("rm closed " + closed + " handle(s) it did not own");
        console.log("PASS");
      `,
      });
      await using proc = Bun.spawn({
        cmd: [bunExe(), "fixture.js"],
        env: bunEnv,
        cwd: String(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout: stdout.trim(), stderr, exitCode }).toEqual({ stdout: "PASS", stderr: "", exitCode: 0 });
    },
  );
});

// https://github.com/oven-sh/bun/issues/47420
it.concurrent.each([
  [`fs.rmSync("")`, "ENOENT lstat"],
  [`fs.rmSync("", { force: true })`, "ok"],
  [`fs.rmSync("", { recursive: true })`, "ENOENT lstat"],
  [`fs.rmSync("", { recursive: true, force: true })`, "ok"],
  [`util.promisify(fs.rm)("", { recursive: true })`, "ENOENT lstat"],
  [`util.promisify(fs.rm)("", { recursive: true, force: true })`, "ok"],
  [`fs.promises.rm("", { recursive: true })`, "ENOENT lstat"],
  [`fs.promises.rm("", { recursive: true, force: true })`, "ok"],
  [`fs.rmdirSync("", { recursive: true })`, "ENOENT lstat"],
  [`util.promisify(fs.rmdir)("", { recursive: true })`, "ENOENT lstat"],
  [`fs.promises.rmdir("", { recursive: true })`, "ENOENT lstat"],
  [`fs.readdirSync("")`, "ENOENT scandir"],
  [`fs.readdirSync("", { withFileTypes: true })`, "ENOENT scandir"],
  [`fs.readdirSync("", { recursive: true })`, "ENOENT scandir"],
  [`util.promisify(fs.readdir)("")`, "ENOENT scandir"],
  [`fs.promises.readdir("")`, "ENOENT scandir"],
  [`fs.promises.readdir("", { recursive: true })`, expect.stringMatching(/^ENOENT /)],
  [`fs.writeFileSync("", "")`, "ENOENT open"],
])("an empty path is not the working directory: %s", async (call, result) => {
  using dir = tempDir("fs-empty-path", { "a.txt": "", "sub/b.txt": "" });
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `Promise.try(() => ${call}).then(() => console.log("ok"), error => console.log(error.code, error.syscall))`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({
    entries: readdirSync(String(dir), { recursive: true }).sort(),
    result: stdout.trim(),
    stderr,
    exitCode,
  }).toEqual({ entries: ["a.txt", "sub", join("sub", "b.txt")], result, stderr: "", exitCode: 0 });
});

describe("rmdir", () => {
  it("does not remove a file", done => {
    const path = `${tmpdir()}/${Date.now()}.rm.txt`;
    writeFileSync(path, "File written successfully", "utf8");
    expect(existsSync(path)).toBe(true);
    rmdir(path, err => {
      try {
        expect(err).toBeDefined();
        expect("ENOENT ENOTDIR EPERM").toContain(err!.code!);
        expect(existsSync(path)).toBe(true);
      } catch (e) {
        return done(e);
      } finally {
        done();
      }
    });
  });

  it("removes a dir", done => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir`;
    try {
      mkdirSync(path);
    } catch (e) {}
    expect(existsSync(path)).toBe(true);
    rmdir(path, err => {
      if (err) return done(err);
      expect(existsSync(path)).toBe(false);
      done();
    });
  });

  it("removes a dir x 512", async () => {
    var queue = new Array(512);
    var paths = new Array(512);
    for (let i = 0; i < 512; i++) {
      const path = `${tmpdir()}/${Date.now()}.rm.dir${i}`;
      try {
        mkdirSync(path);
      } catch (e) {}
      paths[i] = path;
      queue[i] = promises.rmdir(path);
    }

    await Promise.all(queue);

    for (let i = 0; i < 512; i++) {
      expect(existsSync(paths[i])).toBe(false);
    }
  });
  it("does not remove a dir with a file in it", async () => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir`;
    try {
      mkdirSync(path);
      writeFileSync(`${path}/file.txt`, "File written successfully", "utf8");
    } catch (e) {}
    expect(existsSync(path + "/file.txt")).toBe(true);
    try {
      await promises.rmdir(path);
    } catch (err: any) {
      expect("ENOTEMPTY EPERM").toContain(err!.code);
    }

    expect(existsSync(path + "/file.txt")).toBe(true);

    await (promises as any).rmdir(path, { recursive: true });
    expect(existsSync(path + "/file.txt")).toBe(false);
  });
  // Node 26 removed rmdir's `recursive` option (DEP0147). Bun keeps accepting
  // it and removes the tree the way `rm` does, because packages still call it.
  it("removes a non-empty tree with recursive: true", async () => {
    using dir = tempDir("rmdir-recursive-cb", { "a/b/c.txt": "c", "a/d.txt": "d", "e": {} });
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException | null>();
    (rmdir as any)(join(String(dir), "a"), { recursive: true }, resolve);
    expect(await promise).toBeNull();
    expect(readdirSync(String(dir))).toEqual(["e"]);
  });
  it("reports ENOENT for a missing path with recursive: true", async () => {
    using dir = tempDir("rmdir-recursive-cb-missing", {});
    const { promise, resolve } = Promise.withResolvers<NodeJS.ErrnoException | null>();
    (rmdir as any)(join(String(dir), "missing"), { recursive: true }, resolve);
    expect(await promise).toMatchObject({ code: "ENOENT" });
  });
});

describe("rmdirSync", () => {
  it("does not remove a file", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.txt`;
    writeFileSync(path, "File written successfully", "utf8");
    expect(existsSync(path)).toBe(true);
    expect(() => {
      rmdirSync(path);
    }).toThrow();
    expect(existsSync(path)).toBe(true);
  });
  it("removes a dir", () => {
    const path = `${tmpdir()}/${Date.now()}.rm.dir`;
    try {
      mkdirSync(path);
    } catch (e) {}
    expect(existsSync(path)).toBe(true);
    rmdirSync(path);
    expect(existsSync(path)).toBe(false);
  });
  it("removes a non-empty tree with recursive: true", () => {
    using dir = tempDir("rmdirsync-recursive", { "a/b/c.txt": "c", "a/d.txt": "d", "e": {} });
    const a = join(String(dir), "a");
    expect(() => (rmdirSync as any)(a, { recursive: false })).toThrow(expect.objectContaining({ syscall: "rmdir" }));
    expect(existsSync(join(a, "b/c.txt"))).toBe(true);
    (rmdirSync as any)(a, { recursive: true, maxRetries: 1, retryDelay: 0 });
    expect(readdirSync(String(dir))).toEqual(["e"]);
    expect(() => (rmdirSync as any)(a, { recursive: true })).toThrow(expect.objectContaining({ code: "ENOENT" }));
  });
});

it("streams take a path in a Buffer and refuse null bytes in a path", async () => {
  using dir = tempDir("fs-stream-buffer-path", { "a.txt": "a" });
  const from = Buffer.from(join(String(dir), "a.txt"));
  const to = Buffer.from(join(String(dir), "b.txt"));
  const reader = createReadStream(from);
  expect(reader.path).toBe(from);
  await once(reader.pipe(createWriteStream(to)), "finish");
  expect(readFileSync(to, "utf8")).toBe("a");
  for (const path of ["a\0b", Buffer.from("a\0b")]) {
    expect(() => createReadStream(path)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
    expect(() => createWriteStream(path)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
  }
  expect(() => createReadStream(5 as any)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
});

it("streams, cp, glob and watchFile take a URL of another implementation", async () => {
  using dir = tempDir("fs-foreign-url", { "a.txt": "a" });
  function foreignURL(name: string) {
    const { href, protocol, hostname, pathname } = Bun.pathToFileURL(join(String(dir), name));
    return { href, protocol, hostname, pathname } as URL;
  }
  expect(Buffer.concat(await createReadStream(foreignURL("a.txt")).toArray()).toString()).toBe("a");
  await new Promise<void>(resolve => createWriteStream(foreignURL("b.txt")).end("b", resolve));
  fs.cpSync(foreignURL("a.txt"), foreignURL("c.txt"));
  expect(fs.globSync("*.txt", { cwd: foreignURL("") }).sort()).toEqual(["a.txt", "b.txt", "c.txt"]);
  expect(readFileSync(join(String(dir), "b.txt"), "utf8")).toBe("b");
  expect(readFileSync(join(String(dir), "c.txt"), "utf8")).toBe("a");
  fs.watchFile(foreignURL("a.txt"), () => {});
  fs.unwatchFile(foreignURL("a.txt"));
});

it("streams and cp do not take a URL of another implementation whose pathname is not a string", async () => {
  using dir = tempDir("fs-foreign-url-pathname", {});
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const fs = require("node:fs");
      const url = { href: "file:///5", protocol: "file:", hostname: "", pathname: 5 };
      const uses = {
        createWriteStream: () => fs.createWriteStream(url).on("error", () => {}).end("written"),
        createReadStream: () => fs.createReadStream(url).on("error", () => {}),
        cpSync: () => fs.cpSync(url, "copy"),
      };
      for (const name in uses) {
        try {
          uses[name]();
          console.log(name, "took it");
        } catch (error) {
          console.log(name, error.code);
        }
      }
      process.on("exit", () => console.log(fs.readdirSync(".")));`,
    ],
    env: bunEnv,
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  const code = isWindows ? "ERR_INVALID_FILE_URL_PATH" : "ERR_INVALID_ARG_TYPE";
  expect(stderr).toBe("");
  expect(stdout).toBe(`createWriteStream ${code}\ncreateReadStream ${code}\ncpSync ${code}\n[]\n`);
  expect(exitCode).toBe(0);
});

describe("createReadStream", () => {
  it("reads 64 KiB at a time, whatever the default of streams is", async () => {
    using dir = tempDir("read-stream-chunk-size", { file: Buffer.alloc(100_000) });
    const before = getDefaultHighWaterMark(false);
    setDefaultHighWaterMark(false, 16 * 1024);
    try {
      const lengths: number[] = [];
      const stream = createReadStream(join(String(dir), "file")).on("data", chunk => lengths.push(chunk.length));
      await once(stream, "close");
      expect(lengths).toEqual([65536, 100_000 - 65536]);
    } finally {
      setDefaultHighWaterMark(false, before);
    }
  });

  it("works (1 chunk)", async () => {
    return await new Promise((resolve, reject) => {
      var stream = createReadStream(import.meta.dir + "/readFileSync.txt", {});

      stream.on("error", e => {
        reject(e);
      });

      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.length).toBe("File read successfully".length);
        expect(chunk.toString()).toBe("File read successfully");
      });
      stream.on("close", () => {
        resolve(true);
      });
    });
  });

  it("works (highWaterMark 1)", async () => {
    var stream = createReadStream(import.meta.dir + "/readFileSync.txt", {
      highWaterMark: 1,
    });

    var data = readFileSync(import.meta.dir + "/readFileSync.txt", "utf8");
    var i = 0;
    return await new Promise(resolve => {
      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.length).toBe(1);
        expect(chunk.toString()).toBe(data.slice(i, i + 1));
        i++;
      });

      stream.on("end", () => {
        expect(i).toBe(data.length);
        resolve(true);
      });
    });
  });

  it("works (highWaterMark 512)", async () => {
    var stream = createReadStream(import.meta.dir + "/readLargeFileSync.txt", {
      highWaterMark: 512,
    });

    var data = readFileSync(import.meta.dir + "/readLargeFileSync.txt", "utf8");
    var i = 0;
    return await new Promise(resolve => {
      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.length).toBeLessThanOrEqual(512);
        expect(chunk.toString()).toBe(data.slice(i, i + 512));
        i += 512;
      });

      stream.on("end", () => {
        resolve(true);
      });
    });
  });

  it("works (512 chunk)", async () => {
    var stream = createReadStream(import.meta.dir + "/readLargeFileSync.txt", {
      highWaterMark: 512,
    });

    var data = readFileSync(import.meta.dir + "/readLargeFileSync.txt", "utf8");
    var i = 0;
    return await new Promise(resolve => {
      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.length).toBe(512);
        expect(chunk.toString()).toBe(data.slice(i, i + 512));
        i += 512;
      });

      stream.on("end", () => {
        resolve(true);
      });
    });
  });

  it("works with larger highWaterMark (1024 chunk)", async () => {
    var stream = createReadStream(import.meta.dir + "/readLargeFileSync.txt", {
      highWaterMark: 1024,
    });

    var data = readFileSync(import.meta.dir + "/readLargeFileSync.txt", "utf8");
    var i = 0;
    return await new Promise(resolve => {
      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.length).toBe(1024);
        expect(chunk.toString()).toBe(data.slice(i, i + 1024));
        i += 1024;
      });

      stream.on("end", () => {
        resolve(true);
      });
    });
  });

  it("works with very large file", async () => {
    const tempFile = tmpdir() + "/" + "large-file" + Date.now() + ".txt";
    await Bun.write(Bun.file(tempFile), "big data big data big data".repeat(10000));
    var stream = createReadStream(tempFile, {
      highWaterMark: 512,
    });

    var data = readFileSync(tempFile, "utf8");
    var i = 0;
    return await new Promise(resolve => {
      stream.on("data", chunk => {
        expect(chunk instanceof Buffer).toBe(true);
        expect(chunk.toString()).toBe(data.slice(i, i + chunk.length));
        i += chunk.length;
      });
      stream.on("end", () => {
        expect(i).toBe("big data big data big data".repeat(10000).length);
        rmSync(tempFile);
        resolve(true);
      });
    });
  });

  it("should emit open", done => {
    const ws = createReadStream(join(import.meta.dir, "readFileSync.txt"));
    ws.on("open", data => {
      expect(data).toBeDefined();
      done();
    });
  });

  it("should call close callback", done => {
    const ws = createReadStream(join(import.meta.dir, "readFileSync.txt"));
    ws.close(err => {
      expect(err).toBeDefined();
      expect(err?.message).toContain("Premature close");
      done();
    });
  });

  it("correctly handles file descriptors with an offset", done => {
    const path = `${tmpdir()}/bun-fs-createReadStream-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w+");

    const stream = fs.createReadStream("", { fd: fd, start: 2 });
    stream.on("data", chunk => {
      expect(chunk.toString()).toBe("llo, world!");
      done();
    });
    stream.on("error", done);

    fs.writeSync(fd, "Hello, world!");
  });

  // https://github.com/oven-sh/bun/issues/30919
  it("async iterator rejects with ERR_STREAM_PREMATURE_CLOSE when destroy() is called during iteration", async () => {
    const stream = createReadStream(join(import.meta.dir, "readFileSync.txt"));

    let chunks = 0;
    let caught: any = undefined;
    try {
      for await (const _ of stream) {
        chunks++;
        stream.destroy();
      }
    } catch (err) {
      caught = err;
    }

    expect(chunks).toBe(1);
    expect(caught).toBeDefined();
    expect(caught?.code).toBe("ERR_STREAM_PREMATURE_CLOSE");
  });

  // https://github.com/oven-sh/bun/pull/30920
  it("emits 'close' and releases fd with { start: 0, autoClose: true }", async () => {
    const stream = createReadStream(join(import.meta.dir, "readFileSync.txt"), { start: 0, autoClose: true });
    const { promise, resolve, reject } = Promise.withResolvers<void>();

    stream.on("data", () => {});
    stream.on("error", reject);
    stream.on("close", () => resolve());

    await promise;
    expect(stream.destroyed).toBe(true);
    expect(stream.closed).toBe(true);
    expect((stream as any).fd).toBeNull();
  });
});

describe("fs.WriteStream", () => {
  it("should be exported", () => {
    expect(fs.WriteStream).toBeDefined();
  });

  it("should be constructable", () => {
    // @ts-ignore-next-line
    const stream = new fs.WriteStream("test.txt");
    expect(stream instanceof fs.WriteStream).toBe(true);
  });

  it("should be able to write to a file", done => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const path = join(pathToDir, `fs-writestream-test.txt`);

    // @ts-ignore-next-line
    const stream = new fs.WriteStream(path, { flags: "w+" });
    stream.write("Test file written successfully");
    stream.end();

    stream.on("error", e => {
      done(e instanceof Error ? e : new Error(e));
    });

    stream.on("finish", () => {
      expect(readFileSync(path, "utf8")).toBe("Test file written successfully");
      done();
    });
  });

  it("should work if re-exported by name", () => {
    // @ts-ignore-next-line
    const stream = new WriteStream_("test.txt");
    expect(stream instanceof WriteStream_).toBe(true);
    expect(stream instanceof WriteStreamStar_).toBe(true);
    expect(stream instanceof fs.WriteStream).toBe(true);
  });

  it("should work if re-exported by name, called without new", () => {
    // @ts-ignore-next-line
    const stream = WriteStream_("test.txt");
    expect(stream instanceof WriteStream_).toBe(true);
    expect(stream instanceof WriteStreamStar_).toBe(true);
    expect(stream instanceof fs.WriteStream).toBe(true);
  });

  it("should work if re-exported, as export * from ...", () => {
    // @ts-ignore-next-line
    const stream = new WriteStreamStar_("test.txt");
    expect(stream instanceof WriteStream_).toBe(true);
    expect(stream instanceof WriteStreamStar_).toBe(true);
    expect(stream instanceof fs.WriteStream).toBe(true);
  });

  it("should work if re-exported, as export * from..., called without new", () => {
    // @ts-ignore-next-line
    const stream = WriteStreamStar_("test.txt");
    expect(stream instanceof WriteStream_).toBe(true);
    expect(stream instanceof WriteStreamStar_).toBe(true);
    expect(stream instanceof fs.WriteStream).toBe(true);
  });

  it("should be able to write to a file with re-exported WriteStream", done => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const path = join(pathToDir, `fs-writestream-re-exported-test.txt`);
    // @ts-ignore-next-line
    const stream = new WriteStream_(path, { flags: "w+" });
    stream.write("Test file written successfully");
    stream.end();

    stream.on("error", e => {
      done(e instanceof Error ? e : new Error(e));
    });

    stream.on("finish", () => {
      expect(readFileSync(path, "utf8")).toBe("Test file written successfully");
      done();
    });
  });

  it("should use fd if provided", () => {
    const path = join(tmpdir(), `not-used-${Date.now()}.txt`);
    expect(existsSync(path)).toBe(false);
    const ws = new (WriteStream_ as any)(path, { fd: 2 });
    // @ts-ignore-next-line
    expect(ws.fd).toBe(2);
    expect(existsSync(path)).toBe(false);
  });

  // Node.js defers closing the fd until in-flight IO completes (kIsPerformingIO / kIoDone).
  it("_destroy waits for in-flight _write before closing fd", async () => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const events: string[] = [];
    let finishWrite!: () => void;
    const writeStarted = Promise.withResolvers<void>();

    const customFs = {
      open: fs.open,
      write(fd: number, buf: Buffer, off: number, len: number, pos: number, cb: Function) {
        events.push("write-start");
        writeStarted.resolve();
        finishWrite = () => {
          events.push("write-cb");
          cb(null, len, buf);
        };
      },
      close(fd: number, cb: Function) {
        events.push("close");
        fs.close(fd, cb as any);
      },
    };

    // @ts-ignore
    const stream = fs.createWriteStream(join(pathToDir, "out.txt"), { fs: customFs });
    stream.on("error", (e: any) => events.push("error:" + e.code));
    const closed = Promise.withResolvers<void>();
    stream.on("close", () => {
      events.push("close-event");
      closed.resolve();
    });

    stream.write(Buffer.from("hello"));
    await writeStarted.promise;
    stream.destroy();
    await new Promise<void>(r => setImmediate(() => setImmediate(r)));
    finishWrite();
    await closed.promise;

    expect(events).toEqual(["write-start", "write-cb", "close", "error:ERR_STREAM_DESTROYED", "close-event"]);
  });

  it("_destroy waits for in-flight _writev before closing fd", async () => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const events: string[] = [];
    let finishWritev!: () => void;
    const writevStarted = Promise.withResolvers<void>();

    const customFs = {
      open: fs.open,
      write: fs.write,
      writev(fd: number, buffers: Buffer[], pos: number, cb: Function) {
        events.push("writev-start");
        writevStarted.resolve();
        let total = 0;
        for (const b of buffers) total += b.length;
        finishWritev = () => {
          events.push("writev-cb");
          cb(null, total, buffers);
        };
      },
      close(fd: number, cb: Function) {
        events.push("close");
        fs.close(fd, cb as any);
      },
    };

    // @ts-ignore
    const stream = fs.createWriteStream(join(pathToDir, "out.txt"), { fs: customFs });
    stream.on("error", (e: any) => events.push("error:" + e.code));
    await new Promise<void>(r => stream.on("ready", () => r()));
    const closed = Promise.withResolvers<void>();
    stream.on("close", () => {
      events.push("close-event");
      closed.resolve();
    });

    stream.cork();
    stream.write(Buffer.from("aa"));
    stream.write(Buffer.from("bb"));
    stream.uncork();
    await writevStarted.promise;
    stream.destroy();
    await new Promise<void>(r => setImmediate(() => setImmediate(r)));
    finishWritev();
    await closed.promise;

    expect(events).toEqual(["writev-start", "writev-cb", "close", "error:ERR_STREAM_DESTROYED", "close-event"]);
  });

  // options.fs with write but no writev: corked writes must fall back to _write,
  // not sync-throw inside _writev and strand kIsPerformingIO (hanging destroy()).
  it("options.fs without writev falls back to _write for corked writes and destroy() closes", async () => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const events: string[] = [];
    const writeDone = Promise.withResolvers<void>();
    let pending = 2;

    const customFs = {
      open: fs.open,
      write(fd: number, buf: Buffer, off: number, len: number, pos: number, cb: Function) {
        events.push("write");
        fs.write(fd, buf, off, len, pos, (...a: any[]) => {
          cb(...a);
          if (--pending === 0) writeDone.resolve();
        });
      },
      close(fd: number, cb: Function) {
        events.push("close");
        fs.close(fd, cb as any);
      },
    };

    // @ts-ignore
    const stream = fs.createWriteStream(join(pathToDir, "out.txt"), { fs: customFs });
    stream.on("error", (e: any) => events.push("error:" + e.code));
    expect(stream._writev).toBeNull();
    await new Promise<void>(r => stream.on("ready", () => r()));
    const closed = Promise.withResolvers<void>();
    stream.on("close", () => {
      events.push("close-event");
      closed.resolve();
    });

    stream.cork();
    stream.write(Buffer.from("aa"));
    stream.write(Buffer.from("bb"));
    stream.uncork();
    await writeDone.promise;
    stream.destroy();
    await closed.promise;

    expect(events).toEqual(["write", "write", "close", "close-event"]);
    expect(readFileSync(join(pathToDir, "out.txt"), "utf8")).toBe("aabb");
  });
});

describe("fs.ReadStream", () => {
  it("should be exported", () => {
    expect(fs.ReadStream).toBeDefined();
  });

  it("should be constructable", () => {
    // @ts-ignore-next-line
    const stream = new fs.ReadStream("test.txt");
    expect(stream instanceof fs.ReadStream).toBe(true);
  });

  it("should be able to read from a file", done => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const path = join(pathToDir, `fs-readstream-test.txt`);

    writeFileSync(path, "Test file written successfully", {
      encoding: "utf8",
      flag: "w+",
    });
    // @ts-ignore-next-line
    const stream = new fs.ReadStream(path);
    stream.setEncoding("utf8");
    stream.on("error", e => {
      done(e instanceof Error ? e : new Error(e));
    });

    let data = "";

    stream.on("data", chunk => {
      data += chunk;
    });

    stream.on("end", () => {
      expect(data).toBe("Test file written successfully");
      done();
    });
  });

  it("should work if re-exported by name", () => {
    // @ts-ignore-next-line
    const stream = new ReadStream_("test.txt");
    expect(stream instanceof ReadStream_).toBe(true);
    expect(stream instanceof ReadStreamStar_).toBe(true);
    expect(stream instanceof fs.ReadStream).toBe(true);
  });

  it("should work if re-exported by name, called without new", () => {
    // @ts-ignore-next-line
    const stream = ReadStream_("test.txt");
    expect(stream instanceof ReadStream_).toBe(true);
    expect(stream instanceof ReadStreamStar_).toBe(true);
    expect(stream instanceof fs.ReadStream).toBe(true);
  });

  it("should work if re-exported as export * from ...", () => {
    // @ts-ignore-next-line
    const stream = new ReadStreamStar_("test.txt");
    expect(stream instanceof ReadStreamStar_).toBe(true);
    expect(stream instanceof ReadStream_).toBe(true);
    expect(stream instanceof fs.ReadStream).toBe(true);
  });

  it("should work if re-exported as export * from ..., called without new", () => {
    // @ts-ignore-next-line
    const stream = ReadStreamStar_("test.txt");
    expect(stream instanceof ReadStreamStar_).toBe(true);
    expect(stream instanceof ReadStream_).toBe(true);
    expect(stream instanceof fs.ReadStream).toBe(true);
  });

  it("should be able to read from a file, with re-exported ReadStream", done => {
    const pathToDir = `${tmpdir()}/${Date.now()}`;
    mkdirForce(pathToDir);
    const path = join(pathToDir, `fs-readstream-re-exported-test.txt`);

    writeFileSync(path, "Test file written successfully", {
      encoding: "utf8",
      flag: "w+",
    });

    // @ts-ignore-next-line
    const stream = new ReadStream_(path);
    stream.setEncoding("utf8");
    stream.on("error", e => {
      done(e instanceof Error ? e : new Error(e));
    });

    let data = "";

    stream.on("data", chunk => {
      data += chunk;
    });

    stream.on("end", () => {
      expect(data).toBe("Test file written successfully");
      done();
    });
  });

  it("should use fd if provided", () => {
    const path = join(tmpdir(), `not-used-${Date.now()}.txt`);
    expect(existsSync(path)).toBe(false);
    // @ts-ignore-next-line
    const ws = new ReadStream_(path, {
      fd: 0,
    });
    // @ts-ignore-next-line
    expect(ws.fd).toBe(0);
    expect(existsSync(path)).toBe(false);
  });
});

describe.concurrent("relative paths start at the cwd of the process", () => {
  const run = (cwd: string, script: string) => bunRun(["--cwd", cwd, "-e", script]);

  it("when process.cwd is replaced", async () => {
    using dir = tempDir("fs-replaced-cwd", { "real/in.txt": "real", "other/in.txt": "other" });
    const script = `
      import { once } from "node:events";
      import fs from "node:fs";
      import path from "node:path";
      const other = path.resolve("..", "other");
      process.cwd = () => other;
      console.log(String(await fs.createReadStream("in.txt").toArray()));
      await once(fs.createWriteStream("out.txt").end("x"), "close");
      fs.mkdtempDisposableSync("sync-").remove();
      await (await fs.promises.mkdtempDisposable("async-")).remove();
      console.log(fs.readdirSync(".").sort().join(), fs.readdirSync(other).join());
      console.log(path.basename(fs.realpathSync(".")));`;
    expect(await run(join(String(dir), "real"), script)).toSpawn("real\nin.txt,out.txt in.txt\nreal");
  });

  it("when process.cwd is replaced between watchFile() and unwatchFile()", async () => {
    using dir = tempDir("fs-replaced-cwd-watch", { "file": "" });
    const script = `
      import fs from "node:fs";
      fs.watchFile("file", () => {}).on("stop", () => console.log("stopped"));
      process.cwd = () => "/other";
      fs.unwatchFile("file");`;
    expect(await run(String(dir), script)).toSpawn("stopped");
  });

  it.skipIf(!isLinux)("when the cwd is removed, mkdtempDisposable() removes what it made elsewhere", async () => {
    using dir = tempDir("fs-removed-cwd-mkdtemp", { "removed": {} });
    const script = `
      import fs from "node:fs";
      const parent = fs.realpathSync.native("..");
      fs.rmdirSync("../removed");
      for (const prefix of ["../made-", parent + "/made-"]) {
        fs.mkdtempDisposableSync(prefix).remove();
        await (await fs.promises.mkdtempDisposable(prefix)).remove();
      }
      console.log(fs.readdirSync(parent).length);`;
    expect(await run(join(String(dir), "removed"), script)).toSpawn("0");
  });

  it.skipIf(isWindows)("when the cwd is removed", async () => {
    using dir = tempDir("fs-removed-cwd", { "removed": {} });
    const script = `
      import { once } from "node:events";
      import fs from "node:fs";
      fs.rmdirSync("../removed");
      for (const [create, name] of [
        [fs.createReadStream, "file"],
        [fs.createWriteStream, "file"],
        [fs.createWriteStream, ""],
        [fs.createWriteStream, "."],
        [fs.createWriteStream, "./"],
      ]) {
        try {
          const [error] = await once(create(name), "error");
          console.log(error.code, error.syscall);
        } catch (error) {
          console.log(error.code, error.syscall);
        }
      }`;
    expect(await run(join(String(dir), "removed"), script)).toSpawn(
      ["ENOENT open", "ENOENT open", "ENOENT open", "EISDIR open", "EISDIR open"].join("\n"),
    );
    expect(readdirSync(String(dir))).toEqual([]);
  });
});

describe("writev() of small views", () => {
  it("does not copy one for each time that it is listed", async () => {
    await using handle = await _promises.open(os.devNull, "r+");
    const views = Array(32_000).fill(new Float64Array(1000));
    const before = process.memoryUsage.rss();
    const written = handle.writev(views);
    const growth = process.memoryUsage.rss() - before;
    expect((await written).bytesWritten).toBe(256e6);
    expect(growth).toBeLessThan(isASAN || isDebug ? 128e6 : 64e6);
  });

  it("keeps their order when some are copied and some are pinned", async () => {
    using dir = tempDir("writev-small", {});
    const makeViews = () => {
      const repeated = Buffer.alloc(700, "-");
      return Array.from({ length: 600 }, (_, i) => (i % 3 ? Buffer.alloc(900, `${i},`) : repeated));
    };
    await using handle = await _promises.open(`${dir}/out`, "w");
    await handle.writev(makeViews());
    expect(readFileSync(`${dir}/out`, "utf8")).toBe(Buffer.concat(makeViews()).toString());
  });
});

describe("createWriteStream with queued chunks", () => {
  // More than IOV_MAX, of each kind of storage, with a run of empty ones in front.
  const makeChunks = () => [
    ...Array.from({ length: 1100 }, () => Buffer.alloc(0)),
    ...Array.from({ length: 2100 }, (_, i) =>
      i % 500 === 0 ? Buffer.alloc(3000, `${i}:`) : i % 3 ? Buffer.from(`${i},`) : Buffer.from(`-${i};`).subarray(1),
    ),
  ];
  const text = Buffer.concat(makeChunks()).toString();
  const failure = (code: string) => Object.assign(new Error(code), { code });

  async function writeAll(stream: fs.WriteStream, chunks: (Buffer | string)[] = makeChunks()) {
    stream.cork();
    for (const chunk of chunks) stream.write(chunk);
    await once(stream.end(), "close");
    return stream.bytesWritten;
  }

  describe.each([
    [{ flags: "w" }, ""],
    [{ flags: "a" }, "0123456789"],
    [{ flags: "r+", start: 0 }, ""],
    [{ flags: "r+", start: 4 }, "0123"],
  ])("%j", (options: { flags: string; start?: number }, kept) => {
    it("writes them with one fs.writev()", async () => {
      using dir = tempDir("ws-writev", { out: "0123456789" });
      using writev = spyOn(fs, "writev");
      expect(await writeAll(createWriteStream(`${dir}/out`, options))).toBe(text.length);
      expect(readFileSync(`${dir}/out`, "utf8")).toBe(kept + text);
      expect(writev.mock.calls.map(([, buffers]) => buffers.length)).toEqual([makeChunks().length]);
    });

    it("writes them through a FileHandle", async () => {
      using dir = tempDir("ws-handle", { out: "0123456789" });
      const handle = await _promises.open(`${dir}/out`, options.flags);
      expect(await writeAll(handle.createWriteStream({ start: options.start }))).toBe(text.length);
      expect(readFileSync(`${dir}/out`, "utf8")).toBe(kept + text);
    });

    it.each([2999, 3000, 3001])("goes on after EAGAIN and writes cut at %d bytes", async limit => {
      using dir = tempDir("ws-short", { out: "0123456789" });
      let calls = 0;
      function writev(fd, buffers, position, cb) {
        if (calls++ % 2) return process.nextTick(cb, failure("EAGAIN"), 0, buffers);
        fs.writev(fd, [Buffer.concat(buffers).subarray(0, limit)], position, (err, n) => cb(err, n, buffers));
      }
      const stream = createWriteStream(`${dir}/out`, { ...options, fs: { open: fs.open, close: fs.close, writev } });
      expect(await writeAll(stream)).toBe(text.length);
      expect(readFileSync(`${dir}/out`, "utf8")).toBe(kept + text);
    });
  });

  it("writes them if there is no fs.writev()", async () => {
    using dir = tempDir("ws-no-writev", {});
    const { writev } = fs;
    fs.writev = undefined as any;
    try {
      await writeAll(createWriteStream(`${dir}/out`), ["a", "b", "c"]);
    } finally {
      fs.writev = writev;
    }
    expect(readFileSync(`${dir}/out`, "utf8")).toBe("abc");
  });

  // Node writes "abc" wherever _writev() is not replaced too.
  it.concurrent.each(["bun", "node"])("does not go around a replaced _write() or fs.write(), as %s", async argv0 => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        join(import.meta.dir, "../../../aot/parallel/library-modules/replaced-write-of-a-file-stream.mjs"),
      ],
      argv0,
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout.trimEnd().split("\n")).toEqual([
      "fs.write, before the first stream: ABC, batches: 0",
      "fs.write, once the chunks are queued: ABC, batches: 0",
      "fs.write, under a subclass with _writev: ABC, batches: 0",
      "subclass: ABC, batches: 0",
      "subclass with options.fs: abc, batches: 1",
      "subclass with a FileHandle: abc, batches: 1",
      "class field: ABC, batches: 0",
      "options.write: ABC, batches: 0",
      "instance, once the chunks are queued: ABC, batches: 0",
      "WriteStream.prototype: ABC, batches: 0",
      "subclass of one with both: ABC, batches: 0",
      "superclass of one with both: ABC, batches: 0",
      "subclass with both: ABC, batches: 0",
      "subclass with neither: abc, batches: 1",
      "nothing: abc, batches: 1",
      "options.writev and a spy on fs.write: ABC, batches: 1",
      "subclass and a spy on _writev: ABC, batches: 0",
      "subclass and a bound _writev: ABC, batches: 0",
    ]);
    expect(exitCode).toBe(0);
  });

  it.skipIf(!isLinux).each([undefined, 0])("gives ENOSPC to every callback, with start %p", async start => {
    const stream = createWriteStream("/dev/full", { start });
    const callback = mock();
    for (const chunk of "abc") stream.write(chunk, callback);
    const [error] = await once(stream, "error");
    expect(error).toMatchObject({ syscall: "write", message: "ENOSPC: no space left on device, write" });
    expect(callback.mock.calls).toEqual([[error], [error], [error]]);
    expect(stream.bytesWritten).toBe(0);
  });

  describe.each(["write", "writev"])("when fs.%s() says EAGAIN", name => {
    it("gives the reader time", async () => {
      let isFull = true;
      setImmediate(() => (isFull = false));
      const write = (_fd, data, ...rest) =>
        process.nextTick(rest.at(-1), isFull ? failure("EAGAIN") : null, isFull ? 0 : 1, data);
      const stream = createWriteStream("", { fd: 1000, fs: { [name]: write, close: (_fd, cb) => cb() } });
      expect(await writeAll(stream, ["a", "b"])).toBe(2);
    });

    it("does not write again once destroyed", async () => {
      const write = mock((_fd, data, ...rest) =>
        process.nextTick(() => {
          rest.at(-1)(failure("EAGAIN"), 0, data);
          if (++failures === 2) stream.destroy();
        }),
      );
      let failures = 0;
      const stream = createWriteStream("", { fd: 1000, fs: { [name]: write, close: (_fd, cb) => cb() } });
      expect(await writeAll(stream, ["a", "b"]).catch(err => err.code)).toBe("ERR_STREAM_DESTROYED");
      expect(write).toHaveBeenCalledTimes(2);
    });
  });
});

describe("createWriteStream", () => {
  it("simple write stream finishes", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream.txt");
    const { promise: done, resolve, reject } = Promise.withResolvers();

    const stream = createWriteStream(streamPath);
    stream.on("error", reject);
    stream.on("finish", resolve);
    stream.write("Test file written successfully");
    stream.end();

    await done;
    expect(readFileSync(streamPath, "utf8")).toBe("Test file written successfully");
  });

  it("writing null throws ERR_STREAM_NULL_VALUES", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream-nulls.txt");
    const stream = createWriteStream(streamPath);
    expect.toThrowWithCode(() => stream.write(null), "ERR_STREAM_NULL_VALUES");
  });

  it("writing null throws ERR_STREAM_NULL_VALUES (objectMode: true)", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream-nulls-object-mode.txt");
    const stream = createWriteStream(streamPath, {
      // @ts-ignore-next-line
      objectMode: true,
    });
    expect.toThrowWithCode(() => stream.write(null), "ERR_STREAM_NULL_VALUES");
  });

  it("writing false throws ERR_INVALID_ARG_TYPE", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream-false.txt");
    const stream = createWriteStream(streamPath);
    expect.toThrowWithCode(() => stream.write(false), "ERR_INVALID_ARG_TYPE");
  });

  it("writing false throws ERR_INVALID_ARG_TYPE (objectMode: true)", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream-false-object-mode.txt");
    const stream = createWriteStream(streamPath, {
      // @ts-ignore-next-line
      objectMode: true,
    });
    expect.toThrowWithCode(() => stream.write(false), "ERR_INVALID_ARG_TYPE");
  });

  it("writing in append mode should not truncate the file", async () => {
    const streamPath = join(tmpdirSync(), "create-write-stream-append.txt");
    const stream = createWriteStream(streamPath, {
      // @ts-ignore-next-line
      flags: "a",
    });

    const { promise: done1, resolve: resolve1, reject: reject1 } = Promise.withResolvers();
    stream.on("error", reject1);
    stream.on("finish", resolve1);
    stream.write("first line\n");
    stream.end();
    await done1;

    const { promise: done2, resolve: resolve2, reject: reject2 } = Promise.withResolvers();
    const stream2 = createWriteStream(streamPath, { flags: "a" });
    stream2.on("error", reject2);
    stream2.on("finish", resolve2);
    stream2.write("second line\n");
    stream2.end();
    await done2;

    expect(readFileSync(streamPath, "utf8")).toBe("first line\nsecond line\n");
  });

  // A short write from the kernel (ENOSPC, RLIMIT_FSIZE, EDQUOT) makes
  // writeAll retry with pos = undefined + n -> NaN. fs.write used to coerce a
  // NaN position to 0, so the retried tail was pwritten at the HEAD of the
  // file and the loop reported success. Reproduced here with a custom fs.write
  // that returns a short count.
  it("short write does not overwrite the head of the file", async () => {
    using dir = tempDir("cws-short-write", {});
    const p = join(String(dir), "out.bin");
    const data = Buffer.concat([
      Buffer.alloc(4, "A"),
      Buffer.alloc(4, "B"),
      Buffer.alloc(4, "C"),
      Buffer.alloc(4, "D"),
    ]);

    const writes: Array<{ length: number; position: unknown }> = [];
    const stream = createWriteStream(p, {
      fs: {
        open: fs.open,
        close: fs.close,
        fsync: fs.fsync,
        // writev intentionally omitted so only the writeAll path is exercised.
        write(fd: number, buffer: Buffer, offset: number, length: number, position: unknown, cb: any) {
          writes.push({ length, position });
          // First call: accept 4 bytes out of 16; subsequent calls accept all.
          const take = writes.length === 1 ? 4 : length;
          return fs.write(fd, buffer, offset, take, position as any, cb);
        },
      } as any,
    });
    const events: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    stream.on("error", e => (events.push("error:" + (e as NodeJS.ErrnoException).code), resolve()));
    stream.on("finish", () => events.push("finish"));
    stream.on("close", resolve);
    stream.write(data);
    stream.end();
    await promise;

    expect({
      events,
      bytesWritten: stream.bytesWritten,
      contents: readFileSync(p, "utf8"),
      writes,
    }).toEqual({
      events: ["finish"],
      bytesWritten: 16,
      contents: "AAAABBBBCCCCDDDD",
      // The retry must keep position undefined (current offset), not NaN.
      writes: [
        { length: 16, position: undefined },
        { length: 12, position: undefined },
      ],
    });
  });

  it.skipIf(!isLinux)("surfaces EFBIG when RLIMIT_FSIZE truncates a write", async () => {
    using dir = tempDir("cws-efbig", {});
    const out = join(String(dir), "out.bin");
    const script = `
      const fs = require("node:fs");
      const MB = 1 << 20;
      const big = Buffer.concat([..."ABCD"].map(c => Buffer.alloc(MB, c)));
      const s = fs.createWriteStream(${JSON.stringify(out)});
      const ev = [];
      s.on("error", e => ev.push("error:" + e.code));
      s.on("finish", () => ev.push("finish"));
      s.on("close", () => {
        const b = fs.readFileSync(${JSON.stringify(out)});
        console.log(JSON.stringify({ ev, bytesWritten: s.bytesWritten, size: b.length, head: b.subarray(0, 8).toString() }));
      });
      s.write(big);
      s.end();
    `;
    await using proc = Bun.spawn({
      cmd: ["sh", "-c", `ulimit -f 2048; exec "${bunExe()}" -e '${script.replace(/'/g, "'\\''")}'`],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    const result = JSON.parse(stdout.trim());
    // `ulimit -f` block size is 512 (dash/busybox) or 1024 (bash); assert the
    // invariant, not the exact clamp point.
    expect({
      stderr,
      ev: result.ev,
      head: result.head,
      sizeMatchesBytesWritten: result.size === result.bytesWritten,
      exitCode,
    }).toEqual({ stderr: "", ev: ["error:EFBIG"], head: "AAAAAAAA", sizeMatchesBytesWritten: true, exitCode: 0 });
    expect(result.size).toBeWithin(1, 4 << 20);
  });

  it("should emit open and call close callback", done => {
    const ws = createWriteStream(join(tmpdir(), "fs"));
    ws.on("open", data => {
      expect(data).toBeDefined();
      done();
    });
  });

  it("should call close callback", done => {
    const ws = createWriteStream(join(tmpdir(), "fs"));
    ws.close(err => {
      expect(err).toBeUndefined();
      done();
    });
  });

  it("should call callbacks in the correct order", done => {
    const ws = createWriteStream(join(tmpdir(), "fs"));
    let counter1 = 0;
    ws.on("open", () => {
      expect(counter1++).toBe(0);
    });

    ws.close(() => {
      expect(counter1++).toBe(1);
      if (counter2 === 2) {
        done();
      }
    });

    let counter2 = 0;
    const rs = createReadStream(join(import.meta.dir, "readFileSync.txt"));
    rs.on("open", () => {
      expect(counter2++).toBe(0);
    });

    rs.close(() => {
      expect(counter2++).toBe(1);
      if (counter1 === 2) {
        done();
      }
    });
  });
});

describe("fs/promises", () => {
  const { exists, mkdir, readFile, rmdir, stat, writeFile } = promises;

  it("should not segfault on exception", async () => {
    try {
      await stat("foo/bar");
    } catch (e) {}
  });

  it("readFile", async () => {
    const data = await readFile(import.meta.dir + "/readFileSync.txt", "utf8");
    expect(data).toBe("File read successfully");
  });

  it("writeFile", async () => {
    const path = `${tmpdir()}/fs.test.ts/${Date.now()}.writeFile.txt`;
    await writeFile(path, "File written successfully");
    expect(readFileSync(path, "utf8")).toBe("File written successfully");
  });

  it("readdir()", async () => {
    const files = await promises.readdir(import.meta.dir);
    expect(files.length).toBeGreaterThan(0);
  });

  it.concurrent(
    "readdir(path, {recursive: true}) produces the same result as Node.js",
    async () => {
      const full = resolve(import.meta.dir, "../");
      const [bun, subprocess] = await Promise.all([
        (async function () {
          const files = await promises.readdir(full, { recursive: true });
          files.sort();
          return files;
        })(),
        (async function () {
          const subprocess = Bun.spawn({
            cmd: [
              "node",
              "-e",
              `process.stdout.write(JSON.stringify(require("fs").readdirSync(${JSON.stringify(
                full,
              )}, { recursive: true }).sort()), null, 2)`,
            ],
            cwd: process.cwd(),
            stdout: "pipe",
            stderr: "inherit",
            stdin: "inherit",
          });
          await subprocess.exited;
          return subprocess;
        })(),
      ]);

      expect(subprocess.exitCode).toBe(0);
      const text = await subprocess.stdout.text();
      const node = JSON.parse(text);
      expect(bun).toEqual(node as string[]);
    },
    100000,
  );

  it.concurrent(
    "readdir(path, {withFileTypes: true}) produces the same result as Node.js",
    async () => {
      const full = resolve(import.meta.dir, "../");
      const [bun, subprocess] = await Promise.all([
        (async function () {
          const files = await promises.readdir(full, { withFileTypes: true });
          files.sort();
          return files;
        })(),
        (async function () {
          const subprocess = Bun.spawn({
            cmd: [
              "node",
              "-e",
              `process.stdout.write(JSON.stringify(require("fs").readdirSync(${JSON.stringify(
                full,
              )}, { withFileTypes: true }).map(v => ({ path: v.parentPath ?? v.path, name: v.name })).sort()), null, 2)`,
            ],
            cwd: process.cwd(),
            stdout: "pipe",
            stderr: "inherit",
            stdin: "inherit",
          });
          await subprocess.exited;
          return subprocess;
        })(),
      ]);

      expect(subprocess.exitCode).toBe(0);
      const text = await subprocess.stdout.text();
      const node = JSON.parse(text);
      expect(bun.length).toEqual(node.length);
      expect([...new Set(node.map(v => v.parentPath ?? v.path))]).toEqual([full]);
      expect([...new Set(bun.map((v: any) => v.parentPath ?? v.path))]).toEqual([full]);
      expect(bun.map((v: any) => join(v.parentPath ?? v.path, v.name)).sort()).toEqual(
        node.map(v => join(v.path, v.name)).sort(),
      );
    },
    100000,
  );

  it.concurrent(
    "readdir(path, {withFileTypes: true, recursive: true}) produces the same result as Node.js",
    async () => {
      const full = resolve(import.meta.dir, "../");
      const [bun, subprocess] = await Promise.all([
        (async function () {
          const files = await promises.readdir(full, { withFileTypes: true, recursive: true });
          files.sort((a: any, b: any) => a.path.localeCompare(b.path));
          return files;
        })(),
        (async function () {
          const subprocess = Bun.spawn({
            cmd: [
              "node",
              "-e",
              `process.stdout.write(JSON.stringify(require("fs").readdirSync(${JSON.stringify(
                full,
              )}, { withFileTypes: true, recursive: true }).map(v => ({ path: v.parentPath ?? v.path, name: v.name })).sort((a, b) => a.path.localeCompare(b.path))), null, 2)`,
            ],
            cwd: process.cwd(),
            stdout: "pipe",
            stderr: "inherit",
            stdin: "inherit",
          });
          await subprocess.exited;
          return subprocess;
        })(),
      ]);

      expect(subprocess.exitCode).toBe(0);
      const text = await subprocess.stdout.text();
      const node = JSON.parse(text);
      expect(bun.length).toEqual(node.length);
      expect(new Set(bun.map((v: any) => v.parentPath ?? v.path))).toEqual(new Set(node.map(v => v.path)));
      expect(bun.map((v: any) => join(v.parentPath ?? v.path, v.name)).sort()).toEqual(
        node.map(v => join(v.path, v.name)).sort(),
      );
    },
    100000,
  );

  it.concurrent(
    "readdirSync(path, {withFileTypes: true, recursive: true}) produces the same result as Node.js",
    async () => {
      const full = resolve(import.meta.dir, "../");
      const [bun, subprocess] = await Promise.all([
        (async function () {
          const files = readdirSync(full, { withFileTypes: true, recursive: true });
          files.sort((a: any, b: any) => a.path.localeCompare(b.path));
          return files;
        })(),
        (async function () {
          const subprocess = Bun.spawn({
            cmd: [
              "node",
              "-e",
              `process.stdout.write(JSON.stringify(require("fs").readdirSync(${JSON.stringify(
                full,
              )}, { withFileTypes: true, recursive: true }).map(v => ({ path: v.parentPath ?? v.path, name: v.name })).sort((a, b) => a.path.localeCompare(b.path))), null, 2)`,
            ],
            cwd: process.cwd(),
            stdout: "pipe",
            stderr: "inherit",
            stdin: "inherit",
          });
          await subprocess.exited;
          return subprocess;
        })(),
      ]);

      expect(subprocess.exitCode).toBe(0);
      const text = await subprocess.stdout.text();
      const node = JSON.parse(text);
      expect(bun.length).toEqual(node.length);
      expect(new Set(bun.map((v: any) => v.parentPath ?? v.path))).toEqual(new Set(node.map(v => v.path)));
      expect(bun.map((v: any) => join(v.parentPath ?? v.path, v.name)).sort()).toEqual(
        node.map(v => join(v.path, v.name)).sort(),
      );
    },
    100000,
  );

  const branches = (depth: number) =>
    Object.fromEntries(
      [0, 1, 2, 3].flatMap(i => [[`file-${i}.txt`, ""], ...(depth ? [[`dir-${i}`, branches(depth - 1)]] : [])]),
    );
  // 553 entries. Those of "wide" take more than one system call.
  const tree = {
    ...branches(3),
    wide: Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`${i}`.padEnd(100, "-"), ""])),
  };

  for (let withFileTypes of [false, true] as const) {
    const iterCount = isDebug ? 16 : 200;

    const doIt = async () => {
      using dir = tempDir("readdir-recursive", tree);
      const full = String(dir);
      const maxFD = getMaxFD();

      await Promise.all(
        Array.from({ length: iterCount }, () => promises.readdir(full, { withFileTypes, recursive: true } as any)),
      );

      const pending = new Array(iterCount);
      for (let i = 0; i < iterCount; i++) {
        pending[i] = promises.readdir(full, { recursive: true, withFileTypes } as any);
      }

      const results = await Promise.all(pending);
      // Sort the results for determinism.
      if (withFileTypes) {
        for (let i = 0; i < iterCount; i++) {
          results[i].sort((a, b) => a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
        }
      } else {
        for (let i = 0; i < iterCount; i++) {
          results[i].sort();
        }
      }

      expect(results[0]).toHaveLength(553);
      for (let i = 1; i < iterCount; i++) {
        expect(results[i]).toEqual(results[0]);
      }

      if (!withFileTypes) {
        expect(results[0]).toContain(join("dir-3", "dir-2", "dir-1", "file-0.txt"));
      } else {
        expect(results[0][0].path).toEqual(full);
      }

      const newMaxFD = getMaxFD();

      // assert we do not leak file descriptors
      // but we might start some threads or create kqueue
      // so we should allow *some* increase
      expect(newMaxFD - maxFD).toBeLessThan(5);
    };

    const fail = async () => {
      const notfound = isWindows ? "C:\\notfound\\for\\sure" : "/notfound/for/sure";

      const maxFD = getMaxFD();

      const pending = new Array(iterCount);
      for (let i = 0; i < iterCount; i++) {
        pending[i] = promises.readdir(join(notfound, `${i}`), { recursive: true, withFileTypes } as any);
      }

      const results = await Promise.allSettled(pending);
      for (let i = 0; i < iterCount; i++) {
        expect(results[i].status).toBe("rejected");
        expect((results[i] as PromiseRejectedResult).reason!.code).toBe("ENOENT");
        expect((results[i] as PromiseRejectedResult).reason!.path).toBe(join(notfound, `${i}`));
      }

      const newMaxFD = getMaxFD();
      expect(maxFD).toBe(newMaxFD); // assert we do not leak file descriptors
    };

    if (withFileTypes) {
      describe("withFileTypes", () => {
        it("readdir(path, {recursive: true} should work x 100", doIt);
        it("readdir(path, {recursive: true} should fail x 100", fail);
      });
    } else {
      it("readdir(path, {recursive: true} should work x 100", doIt);
      it("readdir(path, {recursive: true} should fail x 100", fail);
    }
  }

  for (let withFileTypes of [false, true] as const) {
    const warmup = 1;
    const iterCount = isDebug ? 4 : 200;

    const doIt = async () => {
      using dir = tempDir("readdir-recursive", tree);
      const full = String(dir);
      for (let i = 0; i < warmup; i++) {
        readdirSync(full, { withFileTypes } as any);
      }

      const maxFD = getMaxFD();

      const results = new Array(iterCount);
      for (let i = 0; i < iterCount; i++) {
        results[i] = readdirSync(full, { recursive: true, withFileTypes } as any);
      }

      for (let i = 0; i < iterCount; i++) {
        results[i].sort();
      }
      expect(results[0]).toHaveLength(553);
      for (let i = 1; i < iterCount; i++) {
        expect(results[i]).toEqual(results[0]);
      }

      if (!withFileTypes) {
        expect(results[0]).toContain(join("dir-3", "dir-2", "dir-1", "file-0.txt"));
      } else {
        expect(results[0][0].path).toEqual(full);
      }

      const newMaxFD = getMaxFD();
      expect(maxFD).toBe(newMaxFD); // assert we do not leak file descriptors
    };

    if (withFileTypes) {
      it("readdirSync(path, {recursive: true, withFileTypes: true} should work x 100", doIt);
    } else {
      it("readdirSync(path, {recursive: true} should work x 100", doIt);
    }
  }

  // Linux-only: uses /proc/self/fd/<n> to build entries whose relative path
  // from the readdir root reaches MAX_PATH_BYTES without ever handing a long
  // path to a single syscall. On Linux MAX_PATH_BYTES = 4096 and NAME_MAX = 255,
  // so 16 levels of 255-byte dir names puts the deepest relative path at 4095.
  it.skipIf(!isLinux).concurrent(
    "readdir(path, {recursive: true}) reports entries whose relative path reaches MAX_PATH_BYTES",
    async () => {
      const script = `
        const fs = require("fs");
        const root = process.env.DEEP_ROOT;
        const seg = Buffer.alloc(255, "d").toString();
        const longName = Buffer.alloc(255, "x").toString();
        let cur = fs.openSync(root, "r");
        for (let i = 0; i < 16; i++) {
          const base = "/proc/self/fd/" + cur;
          fs.mkdirSync(base + "/" + seg);
          const next = fs.openSync(base + "/" + seg, "r");
          fs.closeSync(cur);
          cur = next;
        }
        // cur = depth 16 (relative path 4095). Up one -> depth 15 (relative 3839).
        const d15 = fs.openSync("/proc/self/fd/" + cur + "/..", "r");
        fs.closeSync(cur);
        // At depth 15 the iterator sees three entries: the depth-16 dir (name
        // len 255), longName (file, len 255) and "short" (file, len 5). The
        // former two have relative paths of 4095 bytes from root.
        fs.writeFileSync("/proc/self/fd/" + d15 + "/" + longName, "");
        fs.writeFileSync("/proc/self/fd/" + d15 + "/short", "");
        fs.closeSync(d15);

        function report(label, entries) {
          const rel = entries.map(e => {
            if (typeof e === "string") return e;
            return require("path").join(e.parentPath, e.name).slice(root.length + 1);
          });
          const long = rel.filter(n => n.endsWith("/" + longName)).length;
          const deepDir = rel.filter(n => n.length === 4095 && n.endsWith("/" + seg)).length;
          const short = rel.filter(n => n.endsWith("/short")).length;
          console.log(JSON.stringify({ label, count: entries.length, long, deepDir, short }));
        }

        report("sync", fs.readdirSync(root, { recursive: true }));
        report("syncDirent", fs.readdirSync(root, { recursive: true, withFileTypes: true }));
        fs.promises.readdir(root, { recursive: true }).then(r => {
          report("async", r);
          return fs.promises.readdir(root, { recursive: true, withFileTypes: true });
        }).then(r => report("asyncDirent", r));
      `;
      using dir = tempDir("readdir-deep", {});
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", script],
        env: { ...bunEnv, DEEP_ROOT: String(dir) },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const lines = stdout
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(l => JSON.parse(l));
      // 16 dirs + 2 files = 18 entries; every mode must see the depth-16 dir
      // and the 255-byte file whose relative paths are 4095 bytes.
      const want = { count: 18, long: 1, deepDir: 1, short: 1 };
      expect({ stderr, lines }).toEqual({
        stderr: "",
        lines: [
          { label: "sync", ...want },
          { label: "syncDirent", ...want },
          { label: "async", ...want },
          { label: "asyncDirent", ...want },
        ],
      });
      expect(exitCode).toBe(0);
    },
  );

  it("readdir() no args doesnt segfault", async () => {
    const fizz = [
      [],
      [Symbol("ok")],
      [Symbol("ok"), Symbol("ok")],
      [Symbol("ok"), Symbol("ok"), Symbol("ok")],
      [Infinity, -NaN, -Infinity],
      "\0\0\0\0",
      "\r\n",
    ];
    for (const args of fizz) {
      try {
        // check it doens't segfault when called with invalid arguments
        await promises.readdir(...(args as [any, ...any[]]));
      } catch (e) {
        // check that producing the error doesn't cause any crashes
        Bun.inspect(e);
      }
    }
  });

  describe("rmdir", () => {
    it("removes a file", async () => {
      const path = `${tmpdir()}/${Date.now()}.rm.txt`;
      await writeFile(path, "File written successfully", "utf8");
      expect(await exists(path)).toBe(true);
      try {
        await rmdir(path);
        expect(() => {}).toThrow();
      } catch (err: any) {
        expect("ENOTDIR EPERM ENOENT").toContain(err.code);
        expect(await exists(path)).toBe(true);
      }
    });

    it("removes a dir", async () => {
      const path = `${tmpdir()}/${Date.now()}.rm.dir`;
      try {
        await mkdir(path);
      } catch (e) {}
      expect(await exists(path)).toBe(true);
      await rmdir(path);
      expect(await exists(path)).toBe(false);
    });
  });

  it("opendir should have a path property, issue#4995", async () => {
    expect((await fs.promises.opendir(".")).path).toBe(".");

    const { promise, resolve } = Promise.withResolvers<Dir>();
    fs.opendir(".", (err, dir) => {
      resolve(dir);
    });

    expect((await promise).path).toBe(".");
  });
});

it("fstatSync(decimal)", () => {
  expect(() => fstatSync(eval("1.0"))).not.toThrow();
  expect(() => fstatSync(eval("0.0"))).not.toThrow();
  expect(() => fstatSync(eval("2.0"))).not.toThrow();
  expect(() => fstatSync(eval("-1.0"))).toThrow();
  expect(() => fstatSync(eval("Infinity"))).toThrow();
  expect(() => fstatSync(eval("-Infinity"))).toThrow();
  expect(() => fstatSync(2147483647 + 1)).toThrow(expect.objectContaining({ code: "ERR_OUT_OF_RANGE" })); // > max int32 is not valid in most C APIs still.
  expect(() => fstatSync(2147483647)).toThrow(expect.objectContaining({ code: "EBADF" })); // max int32 is a valid fd
});

it("fstat on a large file", () => {
  var dest: string = "",
    fd;
  try {
    dest = `${tmpdir()}/fs.test.ts/${Math.trunc(Math.random() * 10000000000).toString(32)}.stat.txt`;
    mkdirSync(dirname(dest), { recursive: true });
    fd = openSync(dest, "w");

    // Instead of writing the actual bytes, we can use ftruncate to make a
    // hole-y file and extend it to the desired size This should generally avoid
    // the ENOSPC issue and avoid timeouts.
    ftruncateSync(fd, 5 * 1024 * 1024 * 1024);
    fdatasyncSync(fd);
    const stats = fstatSync(fd);
    expect(stats.size).toEqual(5 * 1024 * 1024 * 1024);
  } catch (error: any) {
    // TODO: Once `fs.statfsSync` is implemented, make sure that the buffer size
    // is small enough not to cause: ENOSPC: No space left on device.
    if (error.code === "ENOSPC") {
      console.warn("Skipping test 'fstat on a large file' because not enough disk space");
      return;
    }
    throw error;
  } finally {
    if (fd) closeSync(fd);
    unlinkSync(dest);
  }
}, 30_000);

it("fs.constants", () => {
  if (isWindows) {
    expect(constants).toEqual({
      UV_FS_SYMLINK_DIR: 1,
      UV_FS_SYMLINK_JUNCTION: 2,
      O_RDONLY: 0,
      O_WRONLY: 1,
      O_RDWR: 2,
      UV_DIRENT_UNKNOWN: 0,
      UV_DIRENT_FILE: 1,
      UV_DIRENT_DIR: 2,
      UV_DIRENT_LINK: 3,
      UV_DIRENT_FIFO: 4,
      UV_DIRENT_SOCKET: 5,
      UV_DIRENT_CHAR: 6,
      UV_DIRENT_BLOCK: 7,
      S_IFMT: 61440,
      S_IFREG: 32768,
      S_IFDIR: 16384,
      S_IFCHR: 8192,
      S_IFIFO: 4096,
      S_IFLNK: 40960,
      O_CREAT: 256,
      O_EXCL: 1024,
      UV_FS_O_FILEMAP: 536870912,
      O_TRUNC: 512,
      O_APPEND: 8,
      O_SYNC: 0x08000000,
      O_DSYNC: 0x04000000,
      O_DIRECT: 0x02000000,
      S_IRUSR: 256,
      S_IWUSR: 128,
      F_OK: 0,
      R_OK: 4,
      W_OK: 2,
      X_OK: 1,
      UV_FS_COPYFILE_EXCL: 1,
      COPYFILE_EXCL: 1,
      UV_FS_COPYFILE_FICLONE: 2,
      COPYFILE_FICLONE: 2,
      UV_FS_COPYFILE_FICLONE_FORCE: 4,
      COPYFILE_FICLONE_FORCE: 4,
    } as any);
    return;
  }
  expect(constants).toBeDefined();
  expect(constants.F_OK).toBeDefined();
  expect(constants.R_OK).toBeDefined();
  expect(constants.W_OK).toBeDefined();
  expect(constants.X_OK).toBeDefined();
  expect(constants.O_RDONLY).toBeDefined();
  expect(constants.O_WRONLY).toBeDefined();
  expect(constants.O_RDWR).toBeDefined();
  expect(constants.O_CREAT).toBeDefined();
  expect(constants.O_EXCL).toBeDefined();
  expect(constants.O_NOCTTY).toBeDefined();
  expect(constants.O_TRUNC).toBeDefined();
  expect(constants.O_APPEND).toBeDefined();
  expect(constants.O_DIRECTORY).toBeDefined();
  // expect(constants.O_NOATIME).toBeDefined();
  expect(constants.O_NOFOLLOW).toBeDefined();
  expect(constants.O_SYNC).toBeDefined();
  expect(constants.O_DSYNC).toBeDefined();
  if (process.platform === "darwin") expect(constants.O_SYMLINK).toBeDefined();
  // expect(constants.O_DIRECT).toBeDefined();
  expect(constants.O_NONBLOCK).toBeDefined();
  expect(constants.S_IFMT).toBeDefined();
  expect(constants.S_IFREG).toBeDefined();
  expect(constants.S_IFDIR).toBeDefined();
  expect(constants.S_IFCHR).toBeDefined();
  expect(constants.S_IFBLK).toBeDefined();
  expect(constants.S_IFIFO).toBeDefined();
  expect(constants.S_IFLNK).toBeDefined();
  expect(constants.S_IFSOCK).toBeDefined();
  expect(constants.S_IRWXU).toBeDefined();
  expect(constants.S_IRUSR).toBeDefined();
  expect(constants.S_IWUSR).toBeDefined();
  expect(constants.S_IXUSR).toBeDefined();
  expect(constants.S_IRWXG).toBeDefined();
  expect(constants.S_IRGRP).toBeDefined();
  expect(constants.S_IWGRP).toBeDefined();
  expect(constants.S_IXGRP).toBeDefined();
  expect(constants.S_IRWXO).toBeDefined();
  expect(constants.S_IROTH).toBeDefined();
  expect(constants.S_IWOTH).toBeDefined();
});

it("fs.promises.constants", () => {
  expect(promises.constants).toBeDefined();
  expect(promises.constants).toBe(fs.constants);
});

it("fs.Dirent", () => {
  expect(Dirent).toBeDefined();
});

it("fs.Stats", () => {
  expect(Stats).toBeDefined();
});

it("repro 1516: can use undefined/null to specify default flag", () => {
  const path = `${tmpdir()}/repro_1516.txt`;
  writeFileSync(path, "b", { flag: undefined });
  // @ts-ignore-next-line
  expect(readFileSync(path, { encoding: "utf8", flag: null })).toBe("b");
  rmSync(path);
});

it("existsSync with invalid path doesn't throw", () => {
  expect(existsSync(null as any)).toBe(false);
  expect(existsSync(123 as any)).toBe(false);
  expect(existsSync(undefined as any)).toBe(false);
  expect(existsSync({ invalid: 1 } as any)).toBe(false);
});

describe("utimesSync", () => {
  it("works", () => {
    const tmp = join(tmpdir(), "utimesSync-test-file-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");
    const prevStats = fs.statSync(tmp);
    const prevModifiedTime = prevStats.mtime;
    const prevAccessTime = prevStats.atime;

    prevModifiedTime.setMilliseconds(0);
    prevAccessTime.setMilliseconds(0);

    prevModifiedTime.setFullYear(1996);
    prevAccessTime.setFullYear(1996);

    // Get the current time to change the timestamps
    const newModifiedTime = new Date();
    const newAccessTime = new Date();

    newModifiedTime.setMilliseconds(0);
    newAccessTime.setMilliseconds(0);

    fs.utimesSync(tmp, newAccessTime, newModifiedTime);

    const newStats = fs.statSync(tmp);

    expect(newStats.mtime).toEqual(newModifiedTime);
    expect(newStats.atime).toEqual(newAccessTime);

    fs.utimesSync(tmp, prevAccessTime, prevModifiedTime);

    const finalStats = fs.statSync(tmp);

    expect(finalStats.mtime).toEqual(prevModifiedTime);
    expect(finalStats.atime).toEqual(prevAccessTime);
  });

  it("accepts a Number(value).toString()", () => {
    const tmp = join(tmpdir(), "utimesSync-test-file2-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");
    const prevStats = fs.statSync(tmp);
    const prevModifiedTime = prevStats.mtime;
    const prevAccessTime = prevStats.atime;

    prevModifiedTime.setMilliseconds(0);
    prevAccessTime.setMilliseconds(0);

    prevModifiedTime.setFullYear(1996);
    prevAccessTime.setFullYear(1996);

    // Get the current time to change the timestamps
    const newModifiedTime = new Date();
    const newAccessTime = new Date();

    newModifiedTime.setMilliseconds(0);
    newAccessTime.setMilliseconds(0);

    fs.utimesSync(tmp, newAccessTime.getTime() / 1000 + "", newModifiedTime.getTime() / 1000 + "");

    const newStats = fs.statSync(tmp);

    expect(newStats.mtime).toEqual(newModifiedTime);
    expect(newStats.atime).toEqual(newAccessTime);

    fs.utimesSync(tmp, prevAccessTime.getTime() / 1000 + "", prevModifiedTime.getTime() / 1000 + "");

    const finalStats = fs.statSync(tmp);

    expect(finalStats.mtime).toEqual(prevModifiedTime);
    expect(finalStats.atime).toEqual(prevAccessTime);
  });

  it("works after 2038", () => {
    const tmp = join(tmpdir(), "utimesSync-test-file-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");
    const prevStats = fs.statSync(tmp);
    const prevModifiedTime = prevStats.mtime;
    const prevAccessTime = prevStats.atime;

    prevModifiedTime.setMilliseconds(0);
    prevAccessTime.setMilliseconds(0);

    prevModifiedTime.setFullYear(1996);
    prevAccessTime.setFullYear(1996);

    // Get the current time to change the timestamps
    const newModifiedTime = new Date("2045-04-30 19:32:12.333");
    const newAccessTime = new Date("2098-01-01 00:00:00");

    fs.utimesSync(tmp, newAccessTime, newModifiedTime);

    const newStats = fs.statSync(tmp);

    expect(newStats.mtime).toEqual(newModifiedTime);
    expect(newStats.atime).toEqual(newAccessTime);

    fs.utimesSync(tmp, prevAccessTime, prevModifiedTime);

    const finalStats = fs.statSync(tmp);

    expect(finalStats.mtime).toEqual(prevModifiedTime);
    expect(finalStats.atime).toEqual(prevAccessTime);
  });

  // Windows wraps pre-epoch times through u32, matching Node (see Stat.rs)
  it.skipIf(isWindows)("sets pre-epoch times from negative fractional string timestamps", () => {
    const tmp = join(tmpdir(), "utimesSync-test-file-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");

    fs.utimesSync(tmp, "-1.5", "-1.5");

    const stats = fs.statSync(tmp);
    expect(stats.atime.getTime()).toBe(-1500);
    expect(stats.mtime.getTime()).toBe(-1500);

    // rem_euclid rounds to exactly 1.0 here; must not produce tv_nsec == 1e9 (EINVAL)
    fs.utimesSync(tmp, "-1e-17", "-1e-17");
    expect(fs.statSync(tmp).mtime.getTime()).toBe(0);
  });

  it("treats negative number timestamps as the current time", () => {
    const tmp = join(tmpdir(), "utimesSync-test-file-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");

    // known-old precondition so the assertion below proves the call did something
    fs.utimesSync(tmp, 0, 0);
    expect(fs.statSync(tmp).mtime.getTime()).toBe(0);

    // fs timestamp granularity can be coarser than Date.now()
    const before = Date.now() - 1000;
    fs.utimesSync(tmp, -1.5, -1.5);

    const stats = fs.statSync(tmp);
    expect(stats.mtime.getTime()).toBeGreaterThanOrEqual(before);
    expect(stats.atime.getTime()).toBeGreaterThanOrEqual(before);
  });

  it("works with whole numbers", () => {
    const atime = Math.floor(Date.now() / 1000);
    const mtime = Math.floor(Date.now() / 1000);

    const tmp = join(tmpdir(), "utimesSync-test-file-" + Math.random().toString(36).slice(2));
    writeFileSync(tmp, "test");

    fs.utimesSync(tmp, atime, mtime);

    const newStats = fs.statSync(tmp);

    expect(newStats.mtime.getTime() / 1000).toEqual(mtime);
    expect(newStats.atime.getTime() / 1000).toEqual(atime);
  });
});

it("createReadStream on a large file emits readable event correctly", () => {
  return new Promise<void>((resolve, reject) => {
    const tmp = mkdtempSync(`${tmpdir()}/readable`);
    // write a 10mb file
    writeFileSync(`${tmp}/large.txt`, "a".repeat(10 * 1024 * 1024));
    var stream = createReadStream(`${tmp}/large.txt`);
    var ended = false;
    var timer: Timer;
    stream.on("readable", () => {
      const v = stream.read();
      if (ended) {
        clearTimeout(timer);
        reject(new Error("readable emitted after end"));
      } else if (v == null) {
        ended = true;
        timer = setTimeout(() => {
          resolve();
        }, 20);
      }
    });
  });
});

describe("fs.write", () => {
  it("should work with (fd, buffer, offset, length, position, callback)", done => {
    const path = `${tmpdir()}/bun-fs-write-1-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w");
    const buffer = Buffer.from("bun");
    fs.write(fd, buffer, 0, buffer.length, 0, err => {
      try {
        expect(err).toBeNull();
        expect(readFileSync(path, "utf8")).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });

  it("should work with (fd, buffer, offset, length, callback)", done => {
    const path = `${tmpdir()}/bun-fs-write-2-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w");
    const buffer = Buffer.from("bun");
    fs.write(fd, buffer, 0, buffer.length, (err, written, buffer) => {
      try {
        expect(err).toBeNull();
        expect(written).toBe(3);
        expect(buffer.slice(0, written).toString()).toStrictEqual("bun");
        expect(Buffer.isBuffer(buffer)).toBe(true);
        expect(readFileSync(path, "utf8")).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });

  it("should work with (fd, string, position, encoding, callback)", done => {
    const path = `${tmpdir()}/bun-fs-write-3-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w");
    const string = "bun";
    fs.write(fd, string, 0, "utf8", (err, written, string) => {
      try {
        expect(err).toBeNull();
        expect(written).toBe(3);
        expect(string.slice(0, written).toString()).toStrictEqual("bun");
        expect(string).toBeTypeOf("string");
        expect(readFileSync(path, "utf8")).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });

  // Same bug as the writeSync case: the encoding was parsed but never applied.
  it("honors a non-utf8 encoding for strings", async () => {
    const expected = [...Buffer.from("bun", "utf16le")];
    const dest = join(tmpdirSync(), "fs-write-string-encoding.bin");

    // fs.write(fd, string, position, encoding, callback)
    {
      const fd = fs.openSync(dest, "w");
      const { promise, resolve, reject } = Promise.withResolvers<number>();
      fs.write(fd, "bun", null, "utf16le", (err, written) => (err ? reject(err) : resolve(written)));
      try {
        expect(await promise).toBe(6);
      } finally {
        closeSync(fd);
      }
      expect([...readFileSync(dest)]).toEqual(expected);
    }

    // filehandle.write(string, position, encoding)
    {
      const handle = await promises.open(dest, "w");
      try {
        expect((await handle.write("bun", 0, "utf16le")).bytesWritten).toBe(6);
      } finally {
        await handle.close();
      }
      expect([...readFileSync(dest)]).toEqual(expected);
    }
  });

  // Node rejects a non-string, non-view buffer with ERR_INVALID_ARG_TYPE
  // before validating the encoding against it. `{ length: 3 }` with "hex"
  // would otherwise be rejected by validateEncoding with the wrong code.
  it("rejects a non-string, non-view buffer before the encoding is validated", async () => {
    const dest = join(tmpdirSync(), "fs-write-buffer-type.bin");
    const badBuffer = { length: 3 } as unknown as string;
    const fd = fs.openSync(dest, "w");
    try {
      expect(() => fs.write(fd, badBuffer, 0, "hex", () => {})).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
      expect(() => fs.writeSync(fd, badBuffer, 0, "hex")).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
    } finally {
      closeSync(fd);
    }
    const handle = await promises.open(dest, "w");
    try {
      const outcome = await handle.write(badBuffer, 0, "hex").then(
        () => "resolved",
        err => err.code,
      );
      expect(outcome).toBe("ERR_INVALID_ARG_TYPE");
    } finally {
      await handle.close();
    }
  });

  it("should work with (fd, string, position, callback)", done => {
    const path = `${tmpdir()}/bun-fs-write-4-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w");
    const string = "bun";
    fs.write(fd, string, 0, (err, written, string) => {
      try {
        expect(err).toBeNull();
        expect(written).toBe(3);
        expect(string.slice(0, written).toString()).toStrictEqual("bun");
        expect(string).toBeTypeOf("string");
        expect(readFileSync(path, "utf8")).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });

  it("should work with util.promisify", async () => {
    const path = `${tmpdir()}/bun-fs-write-5-${Date.now()}.txt`;
    const fd = fs.openSync(path, "w");
    const string = "bun";
    const fswrite = promisify(fs.write);
    const ret = await fswrite(fd, string, 0);
    expect(typeof ret === "object").toBeTrue();
    expect(ret.bytesWritten === 3).toBeTrue();
    expect(ret.buffer === string).toBeTrue();
    expect(readFileSync(path, "utf8")).toStrictEqual("bun");
    fs.closeSync(fd);
  });
});

describe("fs.read/readv/write/writev pass the buffer to the callback on error", () => {
  // Reading from a write-only fd or writing to a read-only fd fails with EBADF.
  async function failing(flags: "r" | "w", call: (fd: number, cb: (...args: any[]) => void) => void) {
    using dir = tempDir("fs-callback-error", { "file.txt": "bun" });
    const fd = fs.openSync(join(String(dir), "file.txt"), flags);
    try {
      const { promise, resolve } = Promise.withResolvers<any[]>();
      call(fd, (...args) => resolve(args));
      const [err, ...rest] = await promise;
      return [err.code, ...rest];
    } finally {
      fs.closeSync(fd);
    }
  }

  it("when the call fails with EBADF", async () => {
    const buffer = Buffer.alloc(8);
    const buffers = [Buffer.alloc(4), Buffer.alloc(4)];
    expect(await failing("w", (fd, cb) => fs.read(fd, buffer, 0, 8, null, cb))).toEqual(["EBADF", 0, buffer]);
    expect(await failing("w", (fd, cb) => fs.readv(fd, buffers, cb))).toEqual(["EBADF", 0, buffers]);
    expect(await failing("r", (fd, cb) => fs.write(fd, buffer, 0, 8, null, cb))).toEqual(["EBADF", 0, buffer]);
    expect(await failing("r", (fd, cb) => fs.write(fd, "bun", cb))).toEqual(["EBADF", 0, "bun"]);
    expect(await failing("r", (fd, cb) => fs.writev(fd, buffers, cb))).toEqual(["EBADF", 0, buffers]);
  });

  // A full non-blocking FIFO makes the first write fail with EAGAIN. The wrapper
  // drains the FIFO before writeAll sees the error, so the retry succeeds.
  it.skipIf(isWindows)("fs.WriteStream retries an EAGAIN write with the same buffer", async () => {
    using dir = tempDir("fs-write-stream-eagain", {});
    const path = join(String(dir), "fifo");
    mkfifo(path, 0o666);
    const reader = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const writer = fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    try {
      const filler = Buffer.alloc(4096, 0x61);
      let filled = 0;
      expect(() => {
        for (;;) filled += fs.writeSync(writer, filler);
      }).toThrow(expect.objectContaining({ code: "EAGAIN" }));

      const scratch = Buffer.alloc(65536);
      const payload = Buffer.alloc(1024, 0x62);
      const calls: any[] = [];
      const { promise, resolve, reject } = Promise.withResolvers<void>();
      const stream = fs.createWriteStream(null, {
        fd: writer,
        autoClose: false,
        fs: {
          write(fd, buffer, offset, length, position, cb) {
            fs.write(fd, buffer, offset, length, position, (err, bytesWritten, buf) => {
              calls.push([err?.code, bytesWritten, buf === buffer]);
              if (err?.code === "EAGAIN") {
                for (let left = filled; left > 0;)
                  left -= fs.readSync(reader, scratch, 0, Math.min(left, scratch.length));
              }
              cb(err, bytesWritten, buf);
            });
          },
        },
      });
      stream.on("error", reject);
      stream.write(payload, err => (err ? reject(err) : resolve()));
      await promise;

      expect(calls).toEqual([
        ["EAGAIN", 0, true],
        [undefined, payload.length, true],
      ]);
      expect(scratch.subarray(0, fs.readSync(reader, scratch))).toEqual(payload);
    } finally {
      fs.closeSync(writer);
      fs.closeSync(reader);
    }
  });
});

describe("fs.read", () => {
  it("should work with (fd, callback)", done => {
    const path = `${tmpdir()}/bun-fs-read-1-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    fs.read(fd, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(3);
        expect(buffer).toStrictEqual(Buffer.concat([Buffer.from("bun"), Buffer.alloc(16381)]));
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with (fd, options, callback)", done => {
    const path = `${tmpdir()}/bun-fs-read-2-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(16);
    fs.read(fd, { buffer: buffer }, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(3);
        expect(buffer.slice(0, bytesRead).toString()).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with (fd, buffer, offset, length, position, callback)", done => {
    const path = `${tmpdir()}/bun-fs-read-3-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(16);
    fs.read(fd, buffer, 0, buffer.length, 0, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(3);
        expect(buffer.slice(0, bytesRead).toString()).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with offset", done => {
    const path = `${tmpdir()}/bun-fs-read-4-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(16);
    fs.read(fd, buffer, 1, buffer.length - 1, 0, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(3);
        expect(buffer.slice(1, bytesRead + 1).toString()).toStrictEqual("bun");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with position", done => {
    const path = `${tmpdir()}/bun-fs-read-5-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(16);
    fs.read(fd, buffer, 0, buffer.length, 1, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(2);
        expect(buffer.slice(0, bytesRead).toString()).toStrictEqual("un");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with both position and offset", done => {
    const path = `${tmpdir()}/bun-fs-read-6-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(16);
    fs.read(fd, buffer, 1, buffer.length - 1, 1, (err, bytesRead, buffer) => {
      try {
        expect(err).toBeNull();
        expect(bytesRead).toBe(2);
        expect(buffer.slice(1, bytesRead + 1).toString()).toStrictEqual("un");
      } catch (e) {
        return done(e);
      } finally {
        unlinkSync(path);
        closeSync(fd);
      }
      done();
    });
  });
  it("should work with util.promisify", async () => {
    const path = `${tmpdir()}/bun-fs-read-6-${Date.now()}.txt`;
    fs.writeFileSync(path, "bun bun bun bun");

    const fd = fs.openSync(path, "r");
    const buffer = Buffer.alloc(15);
    const fsread = promisify(fs.read) as any;

    const ret = await fsread(fd, buffer, 0, 15, 0);
    expect(typeof ret === "object").toBeTrue();
    expect(ret.bytesRead === 15).toBeTrue();
    expect(buffer.slice().toString() === "bun bun bun bun").toBeTrue();
    fs.closeSync(fd);
  });
});

it("new Stats", () => {
  // @ts-expect-error
  const stats = new Stats(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14);
  expect(stats).toBeDefined();
  // dev, mode, nlink, uid, gid, rdev, blksize, ino, size, blocks, atimeMs, mtimeMs, ctimeMs, birthtimeMs
  expect(stats.dev).toBe(1);
  expect(stats.mode).toBe(2);
  expect(stats.nlink).toBe(3);
  expect(stats.uid).toBe(4);
  expect(stats.gid).toBe(5);
  expect(stats.rdev).toBe(6);
  expect(stats.blksize).toBe(7);
  expect(stats.ino).toBe(8);
  expect(stats.size).toBe(9);
  expect(stats.blocks).toBe(10);
  expect(stats.atimeMs).toBe(11);
  expect(stats.mtimeMs).toBe(12);
  expect(stats.ctimeMs).toBe(13);
  expect(stats.birthtimeMs).toBe(14);
  expect(stats.atime).toEqual(new Date(11));
  expect(stats.mtime).toEqual(new Date(12));
  expect(stats.ctime).toEqual(new Date(13));
  expect(stats.birthtime).toEqual(new Date(14));
});

/// TODO: why is `.ino` wrong on x86_64 MacOS?
(isIntelMacOS ? it.todo : it)("BigIntStats", () => {
  const withoutBigInt = statSync(import.meta.path, { bigint: false });
  const withBigInt = statSync(import.meta.path, { bigint: true });

  expect(withoutBigInt.isFile() === withBigInt.isFile()).toBe(true);
  expect(withoutBigInt.isDirectory() === withBigInt.isDirectory()).toBe(true);
  expect(withoutBigInt.isBlockDevice() === withBigInt.isBlockDevice()).toBe(true);
  expect(withoutBigInt.isCharacterDevice() === withBigInt.isCharacterDevice()).toBe(true);
  expect(withoutBigInt.isSymbolicLink() === withBigInt.isSymbolicLink()).toBe(true);
  expect(withoutBigInt.isFIFO() === withBigInt.isFIFO()).toBe(true);
  expect(withoutBigInt.isSocket() === withBigInt.isSocket()).toBe(true);

  const expectclose = (a: bigint, b: bigint) => expect(Math.abs(Number(a - b))).toBeLessThan(1000);

  expectclose(BigInt(withoutBigInt.dev), withBigInt.dev);
  expectclose(BigInt(withoutBigInt.ino), withBigInt.ino);
  expectclose(BigInt(withoutBigInt.mode), withBigInt.mode);
  expectclose(BigInt(withoutBigInt.nlink), withBigInt.nlink);
  expectclose(BigInt(withoutBigInt.uid), withBigInt.uid);
  expectclose(BigInt(withoutBigInt.gid), withBigInt.gid);
  expectclose(BigInt(withoutBigInt.rdev), withBigInt.rdev);
  expectclose(BigInt(withoutBigInt.size), withBigInt.size);
  expectclose(BigInt(withoutBigInt.blksize), withBigInt.blksize);
  expectclose(BigInt(withoutBigInt.blocks), withBigInt.blocks);
  expectclose(BigInt(Math.floor(withoutBigInt.atimeMs)), withBigInt.atimeMs);
  expectclose(BigInt(Math.floor(withoutBigInt.mtimeMs)), withBigInt.mtimeMs);
  expectclose(BigInt(Math.floor(withoutBigInt.ctimeMs)), withBigInt.ctimeMs);
  expectclose(BigInt(Math.floor(withoutBigInt.birthtimeMs)), withBigInt.birthtimeMs);

  // Allow ±1ms leeway: the non-bigint path goes through a float and can round differently.
  expect(Math.abs(withBigInt.atime.getTime() - withoutBigInt.atime.getTime())).toBeLessThanOrEqual(1);
  expect(Math.abs(withBigInt.mtime.getTime() - withoutBigInt.mtime.getTime())).toBeLessThanOrEqual(1);
  expect(Math.abs(withBigInt.ctime.getTime() - withoutBigInt.ctime.getTime())).toBeLessThanOrEqual(1);
  expect(Math.abs(withBigInt.birthtime.getTime() - withoutBigInt.birthtime.getTime())).toBeLessThanOrEqual(1);
});

// On Windows, Node.js deliberately reinterprets stat times via `unsigned long` (see
// libuv Y2038 note), so pre-epoch semantics there are not "negative ns".
it.skipIf(isWindows)("BigIntStats *Ns fields are negative for pre-epoch timestamps", () => {
  using dir = tempDir("bigintstats-pre-epoch", { "f.txt": "x" });
  const f = join(String(dir), "f.txt");

  // 1969-12-20T10:13:19.750Z; kernel stores this as {sec: -1000001, nsec: 750000000}.
  const preEpoch = new Date(-1_000_000_250);
  fs.utimesSync(f, preEpoch, preEpoch);

  const st = statSync(f, { bigint: true });
  expect({
    atimeNs: st.atimeNs,
    mtimeNs: st.mtimeNs,
    atimeMs: st.atimeMs,
    mtimeMs: st.mtimeMs,
  }).toEqual({
    atimeNs: -1_000_000_250_000_000n,
    mtimeNs: -1_000_000_250_000_000n,
    atimeMs: -1_000_000_250n,
    mtimeMs: -1_000_000_250n,
  });
  // Documented invariant: xtimeNs / 1_000_000n === xtimeMs
  expect(st.mtimeNs / 1_000_000n).toBe(st.mtimeMs);
  expect(st.atimeNs / 1_000_000n).toBe(st.atimeMs);
  expect(st.mtime.toISOString()).toBe("1969-12-20T10:13:19.750Z");

  // A small negative offset just below the epoch.
  fs.utimesSync(f, new Date(-500), new Date(-500));
  const st2 = statSync(f, { bigint: true });
  expect({ atimeNs: st2.atimeNs, mtimeNs: st2.mtimeNs }).toEqual({
    atimeNs: -500_000_000n,
    mtimeNs: -500_000_000n,
  });
  expect(st2.atimeNs / 1_000_000n).toBe(st2.atimeMs);
});

it.skipIf(isWindows)("BigIntStats *Ns does not clamp for post-2262 timestamps", () => {
  using dir = tempDir("bigintstats-far-future", { "f.txt": "x" });
  const f = join(String(dir), "f.txt");

  // sec = 13_569_465_600 (> i64::MAX / 1e9); ext4/btrfs/XFS-bigtime store this exactly.
  const far = new Date("2400-01-01T00:00:00.000Z");
  fs.utimesSync(f, far, far);
  const st = statSync(f, { bigint: true });

  // The invariant must hold regardless of what the filesystem stored.
  expect(st.mtimeNs / 1_000_000n).toBe(st.mtimeMs);
  expect(st.atimeNs / 1_000_000n).toBe(st.atimeMs);

  // Round-trip check via the independent non-bigint (f64) path; APFS stores i64 ns
  // and clamps year-2400 at exactly i64::MAX, so only FSes that store wider sec run this.
  if (statSync(f).mtimeMs === far.getTime()) {
    expect({ mtimeNs: st.mtimeNs, atimeNs: st.atimeNs }).toEqual({
      mtimeNs: 13_569_465_600_000_000_000n,
      atimeNs: 13_569_465_600_000_000_000n,
    });
  }
});

it("test syscall errno, issue#4198", () => {
  const path = `${tmpdir()}/non-existent-${Date.now()}.txt`;
  expect(() => openSync(path, "r")).toThrow("no such file or directory");
  expect(() => readSync(2147483640, Buffer.alloc(1))).toThrow("bad file descriptor");
  expect(() => readlinkSync(path)).toThrow("no such file or directory");
  expect(() => realpathSync(path)).toThrow("no such file or directory");
  expect(() => readFileSync(path)).toThrow("no such file or directory");
  expect(() => renameSync(path, `${path}.2`)).toThrow("no such file or directory");
  expect(() => statSync(path)).toThrow("no such file or directory");
  expect(() => unlinkSync(path)).toThrow("no such file or directory");
  expect(() => rmSync(path)).toThrow("no such file or directory");
  expect(() => rmdirSync(path)).toThrow("no such file or directory");
  expect(() => closeSync(2147483640)).toThrow("bad file descriptor");

  mkdirSync(path);
  expect(() => mkdirSync(path)).toThrow("file already exists");
  expect(() => unlinkSync(path)).toThrow(
    (
      {
        "darwin": "operation not permitted",
        "linux": "illegal operation on a directory",
        "win32": "operation not permitted",
      } as any
    )[process.platform],
  );
  rmdirSync(path);
});

// Some versions of Windows open a directory by these names even if the open asks for a file.
describe.skipIf(!isWindows).each(["::$INDEX_ALLOCATION", ":$I30:$INDEX_ALLOCATION"])('"directory%s"', suffix => {
  it.each([
    ["unlinkSync()", async (path: string) => unlinkSync(path)],
    ["promises.unlink()", (path: string) => promises.unlink(path)],
    ["Bun.file().delete()", (path: string) => Bun.file(path).delete()],
  ])("%s does not remove the directory", async (_, unlink) => {
    using dir = tempDir("unlink-index-allocation", { directory: {} });
    const result = await unlink(join(String(dir), "directory") + suffix).catch(error => error.code);
    expect({ result, entries: readdirSync(String(dir)) }).toEqual({ result: "EPERM", entries: ["directory"] });
  });

  it("unlinkSync() removes a junction and keeps its target", () => {
    using dir = tempDir("unlink-index-allocation-junction", { target: {} });
    symlinkSync(join(String(dir), "target"), join(String(dir), "junction"), "junction");
    unlinkSync(join(String(dir), "junction") + suffix);
    expect(readdirSync(String(dir))).toEqual(["target"]);
  });
});

it.skipIf(!isWindows).each([
  ["unlinkSync", "directory", "EPERM"],
  ["rmdirSync", "directory", "EPERM"],
  ["rmdirSync", "file", "ENOENT"],
] as const)('%s("%s::$DATA") fails with %s', (method, name, code) => {
  using dir = tempDir("remove-data-stream", { directory: {}, file: "" });
  expect(() => fs[method](join(String(dir), name) + "::$DATA")).toThrow(expect.objectContaining({ code }));
  expect(readdirSync(String(dir)).sort()).toEqual(["directory", "file"]);
});

describe("error.syscall is node's operation name, not the raw kernel syscall", () => {
  // Node documents err.syscall as a stable, platform-independent operation
  // name ("stat", "lstat", "utime", ...). On Linux, Bun implements stat via
  // statx(2) and utimes via utimensat(2); the implementation detail must not
  // leak into err.syscall.
  const missing = join(tmpdir(), "fs-syscall-" + Date.now(), "nope");
  const badfd = 2147483640;
  const syscallOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (e: any) {
      return e.syscall;
    }
    throw new Error("expected to throw");
  };
  const syscallOfAsync = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e: any) {
      return e.syscall;
    }
    throw new Error("expected to reject");
  };

  it("sync", () => {
    expect({
      stat: syscallOf(() => statSync(missing)),
      lstat: syscallOf(() => lstatSync(missing)),
      fstat: syscallOf(() => fstatSync(badfd)),
      utimes: syscallOf(() => fs.utimesSync(missing, 1, 1)),
      lutimes: syscallOf(() => fs.lutimesSync(missing, 1, 1)),
      futimes: syscallOf(() => fs.futimesSync(badfd, 1, 1)),
    }).toEqual({
      stat: "stat",
      lstat: "lstat",
      fstat: "fstat",
      utimes: "utime",
      lutimes: "lutime",
      futimes: "futime",
    });
  });

  it("syscall appears in the error message", () => {
    expect(() => statSync(missing)).toThrow(/, stat '/);
    expect(() => lstatSync(missing)).toThrow(/, lstat '/);
    expect(() => fs.utimesSync(missing, 1, 1)).toThrow(/, utime '/);
    expect(() => fs.lutimesSync(missing, 1, 1)).toThrow(/, lutime '/);
  });

  it("async (fs/promises)", async () => {
    expect({
      stat: await syscallOfAsync(() => promises.stat(missing)),
      lstat: await syscallOfAsync(() => promises.lstat(missing)),
      utimes: await syscallOfAsync(() => promises.utimes(missing, 1, 1)),
      lutimes: await syscallOfAsync(() => promises.lutimes(missing, 1, 1)),
    }).toEqual({
      stat: "stat",
      lstat: "lstat",
      utimes: "utime",
      lutimes: "lutime",
    });
  });

  it("async (callback)", async () => {
    const cb = (fn: (cb: (err: any) => void) => void) =>
      new Promise<string>(resolve => fn(err => resolve(err?.syscall)));
    expect({
      stat: await cb(done => fs.stat(missing, done)),
      lstat: await cb(done => fs.lstat(missing, done)),
      utimes: await cb(done => fs.utimes(missing, 1, 1, done)),
      lutimes: await cb(done => fs.lutimes(missing, 1, 1, done)),
    }).toEqual({
      stat: "stat",
      lstat: "lstat",
      utimes: "utime",
      lutimes: "lutime",
    });
  });

  it("FileHandle.read after close reports 'read', not 'fsync'", async () => {
    using dir = tempDir("fs-syscall-fh", { "f.txt": "hello" });
    const handle = await promises.open(join(String(dir), "f.txt"), "r");
    await handle.close();
    let err: any;
    try {
      await handle.read(Buffer.alloc(1), 0, 1, 0);
    } catch (e) {
      err = e;
    }
    expect({ code: err?.code, syscall: err?.syscall }).toEqual({ code: "EBADF", syscall: "read" });
  });
});

it.if(isWindows)("writing to windows hidden file is possible", () => {
  const temp = tmpdir();
  writeFileSync(join(temp, "file.txt"), "FAIL");
  const status = Bun.spawnSync(["cmd", "/C", "attrib +h file.txt"], {
    stdio: ["ignore", "ignore", "ignore"],
    cwd: temp,
  });
  expect(status.exitCode).toBe(0);
  writeFileSync(join(temp, "file.txt"), "Hello World");
  const content = readFileSync(join(temp, "file.txt"), "utf8");
  expect(content).toBe("Hello World");
});

it("fs.ReadStream allows functions", () => {
  // @ts-expect-error
  expect(() => new fs.ReadStream(".", function lol() {})).not.toThrow();
  // @ts-expect-error
  expect(() => new fs.ReadStream(".", {})).not.toThrow();
});

describe.if(isWindows)("windows path handling", () => {
  // dont call `it` because these paths wont make sense
  // the `it` in this branch makes something be printed on posix'
  if (!isWindows) return it("works", () => {});

  const file = import.meta.path.slice(3);
  const drive = import.meta.path[0];
  const filenames = [
    `${drive}:\\${file}`,
    `\\\\127.0.0.1\\${drive}$\\${file}`,
    `\\\\LOCALHOST\\${drive}$\\${file}`,
    `\\\\.\\${drive}:\\${file}`,
    `\\\\?\\${drive}:\\${file}`,
    `\\\\.\\UNC\\LOCALHOST\\${drive}$\\${file}`,
    `\\\\?\\UNC\\LOCALHOST\\${drive}$\\${file}`,
    `\\\\127.0.0.1\\${drive}$\\${file}`,
  ];

  for (const filename of filenames) {
    it(`Can read '${filename}' with node:fs`, async () => {
      const stats = await fs.promises.stat(filename);
      expect(stats.size).toBeGreaterThan(0);
    });

    it(`Can read '${filename}' with Bun.file`, async () => {
      const stats = await Bun.file(filename).text();
      expect(stats.length).toBeGreaterThan(0);
    });
  }
});

describe.if(isWindows)("windows file semantics", () => {
  const errorCode = (fn: () => unknown) => {
    try {
      fn();
      return "ok";
    } catch (e: any) {
      return e.code;
    }
  };

  it("mode 0 creates a read-only file, the default mode a writable one", () => {
    using dir = tempDir("fs-open-mode", {});
    closeSync(openSync(join(String(dir), "zero"), "w", 0));
    closeSync(openSync(join(String(dir), "default"), "w"));
    expect(["zero", "default"].map(name => statSync(join(String(dir), name)).mode & 0o777)).toEqual([0o444, 0o666]);
  });

  it("O_TRUNC works without O_CREAT", () => {
    using dir = tempDir("fs-open-trunc", { file: "abc", folder: {} });
    const flags = constants.O_WRONLY | constants.O_TRUNC;
    closeSync(openSync(join(String(dir), "file"), flags));
    expect(readFileSync(join(String(dir), "file"), "utf8")).toBe("");
    expect(errorCode(() => openSync(join(String(dir), "folder"), flags))).toBe("EISDIR");
    expect(errorCode(() => openSync(join(String(dir), "missing"), flags))).toBe("ENOENT");
    closeSync(openSync("\\\\.\\NUL", flags));
  });

  // A read that starts after the close fails with EBADF.
  describe.concurrent.each([
    ["at once", `fs.closeSync(3)`],
    ["later", `process.stdin.on("end", () => fs.close(3)).resume()`],
  ])("closing an overlapped pipe %s ends", (_, close) => {
    it.each([
      ["fs.read", `fs.read(3, Buffer.alloc(1), 0, 1, null, report)`, 1],
      ["fs.readv", `fs.readv(3, [Buffer.alloc(1)], report)`, 1],
      ["queued reads", `for (let i = 0; i < 3; i++) fs.read(3, Buffer.alloc(1), 0, 1, null, report)`, 3],
      ["fs.readFile", `fs.readFile(3, (error, data) => report(error, data?.length))`, 1],
      ["Bun.file().bytes()", `Bun.file(3).bytes().then(bytes => report(null, bytes.length), report)`, 1],
      ["Bun.write()", `Bun.write("copy", Bun.file(3)).then(length => report(null, length), report)`, 1],
    ])("%s", async (_, startRead, count) => {
      using dir = tempDir("fs-close-pipe", {});
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("fs");
          const report = (error, result) => fs.writeSync(2, String(error?.code ?? result));
          ${startRead};
          ${close};
          console.log("started");`,
        ],
        env: bunEnv,
        cwd: String(dir),
        stdio: ["pipe", "pipe", "pipe", "pipe"],
      });
      await proc.stdout.getReader().read();
      const [stderr, exitCode] = await Promise.all([proc.stderr.text(), proc.exited, proc.stdin.end()]);
      expect(stderr).toMatch(new RegExp(`^(0|EBADF){${count}}$`));
      expect(exitCode).toBe(0);
    });
  });

  it("readv and writev errors report the read and write syscalls", async () => {
    using dir = tempDir("fs-vector-errors", { file: "abc" });
    await using readHandle = await promises.open(join(String(dir), "file"), "r");
    await using appendHandle = await promises.open(join(String(dir), "file"), "a");
    expect(() => readvSync(appendHandle.fd, [Buffer.alloc(1)])).toThrow("EBADF: bad file descriptor, read");
    expect(() => writevSync(readHandle.fd, [Buffer.alloc(1)])).toThrow("EBADF: bad file descriptor, write");
    const readError = await appendHandle.readv([Buffer.alloc(1)]).catch(e => e);
    const writeError = await readHandle.writev([Buffer.alloc(1)]).catch(e => e);
    expect([readError.syscall, writeError.syscall]).toEqual(["read", "write"]);
  });
});

it("using writeFile on an fd does not truncate it", () => {
  const filepath = join(tmpdir(), `file-${Math.random().toString(32).slice(2)}.txt`);
  const fd = fs.openSync(filepath, "w+");
  fs.writeFileSync(fd, "x");
  fs.writeFileSync(fd, "x");
  fs.closeSync(fd);
  const content = fs.readFileSync(filepath, "utf8");
  expect(content).toBe("xx");
});

it("fs.close with one arg works", () => {
  const filepath = join(tmpdir(), `file-${Math.random().toString(32).slice(2)}.txt`);
  const fd = fs.openSync(filepath, "w+");
  fs.close(fd);
});

it("existsSync should never throw ENAMETOOLONG", () => {
  expect(existsSync(new Array(16).fill(new Array(64).fill("a")).join("/"))).toBeFalse();
});

it("promises exists should never throw ENAMETOOLONG", async () => {
  expect(await _promises.exists(new Array(16).fill(new Array(64).fill("a")).join("/"))).toBeFalse();
});

it("promises.fdatasync with a bad fd should include that in the error thrown", async () => {
  try {
    await (_promises as any).fdatasync(50000);
  } catch (e: any) {
    expect(typeof e.fd).toBe("number");
    expect(e.fd).toBe(50000);
    return;
  }
  expect.unreachable();
});

it("promises.cp should work even if dest does not exist", async () => {
  const x_dir = tmpdirSync();
  const text_expected = "A".repeat(131073);
  let src = "package-lock.json";
  let folder = "folder-not-exist";
  let dst = join(folder, src);

  src = join(x_dir, src);
  folder = join(x_dir, folder);
  dst = join(x_dir, dst);

  await promises.writeFile(src, text_expected);
  await promises.rm(folder, { recursive: true, force: true });
  await promises.cp(src, dst);

  const text_actual = await Bun.file(dst).text();
  expect(text_actual).toBe(text_expected);
});

it("promises.writeFile should accept a FileHandle", async () => {
  const x_dir = tmpdirSync();
  const x_path = join(x_dir, "dummy.txt");
  await using file = await fs.promises.open(x_path, "w");
  await fs.promises.writeFile(file, "data");
  expect(await Bun.file(x_path).text()).toBe("data");
});

it("promises.readFile should accept a FileHandle", async () => {
  const x_dir = tmpdirSync();
  const x_path = join(x_dir, "dummy.txt");
  await Bun.write(Bun.file(x_path), "data");
  await using file = await fs.promises.open(x_path, "r");
  expect((await fs.promises.readFile(file)).toString()).toBe("data");
});

it("promises.appendFile should accept a FileHandle", async () => {
  const x_dir = tmpdirSync();
  const x_path = join(x_dir, "dummy.txt");
  await using file = await fs.promises.open(x_path, "w");
  await fs.promises.appendFile(file, "data");
  expect(await Bun.file(x_path).text()).toBe("data");
  await fs.promises.appendFile(file, "data");
  expect(await Bun.file(x_path).text()).toBe("datadata");
});

it("chown should verify its arguments", () => {
  // @ts-expect-error
  expect(() => fs.chown("doesnt-matter.txt", "a", 0)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
  // @ts-expect-error
  expect(() => fs.chown("doesnt-matter.txt", 0, "a")).toThrowWithCode(TypeError, "ERR_INVALID_ARG_TYPE");
});

// https://github.com/oven-sh/bun/issues/32050
it("lchown succeeds on every platform", async () => {
  const dir = tmpdirSync();
  const file = join(dir, "lchown.txt");
  writeFileSync(file, "x");
  // A dangling symlink distinguishes lchown from chown: it operates on the
  // link itself, so the missing target must not matter.
  const link = join(dir, "lchown-link");
  symlinkSync(join(dir, "does-not-exist"), link);

  for (const target of [file, link]) {
    // uid/gid of -1 means "leave unchanged", so this succeeds unprivileged.
    expect(fs.lchownSync(target, -1, -1)).toBeUndefined();
    await expect(fs.promises.lchown(target, -1, -1)).resolves.toBeUndefined();
    await new Promise<void>((resolve, reject) => {
      fs.lchown(target, -1, -1, err => (err ? reject(err) : resolve()));
    });
  }
});

it("an id beyond 2 ** 32 is printed as in Node.js", () => {
  expect(() => fs.fchownSync(0, 2 ** 53, 0)).toThrow(
    RangeError(`The value of "uid" is out of range. It must be >= -1 && <= 4294967295. Received 9_007_199_254_740_992`),
  );
});

it("open flags verification", async () => {
  const invalid = 4_294_967_296;
  expect(() => fs.open(__filename, invalid, () => {})).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
  expect(() => fs.openSync(__filename, invalid)).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
  expect(async () => await fs.promises.open(__filename, invalid)).toThrow(RangeError);

  expect(() => fs.open(__filename, 4294967298.5, () => {})).toThrow(
    RangeError(`The value of "flags" is out of range. It must be an integer. Received 4294967298.5`),
  );
});

// Node's stringToFlags throws ERR_INVALID_ARG_VALUE for every unrecognized
// flag string; Bun threw ERR_INVALID_ARG_TYPE.
it("an unrecognized flag string throws ERR_INVALID_ARG_VALUE", () => {
  for (const flag of ["bogus", "", "z", Buffer.alloc(32, "w").toString()]) {
    expect(() => fs.openSync(__filename, flag)).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
    expect(() => fs.open(__filename, flag, () => {})).toThrowWithCode(TypeError, "ERR_INVALID_ARG_VALUE");
  }
});

it("open mode verification", async () => {
  const invalid = 4_294_967_296;
  expect(() => fs.open(__filename, 0, invalid, () => {})).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
  expect(() => fs.openSync(__filename, 0, invalid)).toThrowWithCode(RangeError, "ERR_OUT_OF_RANGE");
  expect(async () => await fs.promises.open(__filename, 0, invalid)).toThrow(RangeError);

  expect(() => fs.open(__filename, 0, 4294967298.5, () => {})).toThrow(
    RangeError(`The value of "mode" is out of range. It must be an integer. Received 4294967298.5`),
  );
});

it("fs.mkdirSync recursive should not error when the directory already exists, but should error when its a file", () => {
  expect(() => mkdirSync(import.meta.dir, { recursive: true })).not.toThrowError();
  expect(() => mkdirSync(import.meta.path, { recursive: true })).toThrowError();
});

it("fs.mkdirSync recursive: false should error when the directory already exists, regardless if its a file or dir", () => {
  expect(() => mkdirSync(import.meta.dir, { recursive: false })).toThrowError();
  expect(() => mkdirSync(import.meta.path, { recursive: false })).toThrowError();
});

it("fs.statfs on a missing path fails with ENOENT and syscall statfs", async () => {
  const missing = join(tmpdirTestMkdir(), "does-not-exist");
  const expected = expect.objectContaining({ code: "ENOENT", syscall: "statfs" });
  expect(() => statfsSync(missing)).toThrow(expected);
  await expect(promisify(fs.statfs)(missing)).rejects.toThrow(expected);
  await expect(fs.promises.statfs(missing)).rejects.toThrow(expected);
});

it("fs.statfsSync should work", () => {
  const stats = statfsSync(import.meta.path);
  ["type", "bsize", "blocks", "bfree", "bavail", "files", "ffree"].forEach(k => {
    expect(stats).toHaveProperty(k);
    expect(stats[k]).toBeNumber();
  });

  // Regression for oven-sh/bun#31133: on darwin-x64, libc::statfs linked
  // to `statfs$INODE64` was writing a legacy struct layout, so bsize came
  // back as 0 and the remaining fields were shifted. Any real filesystem
  // has a positive block size and at least one block — asserting that here
  // catches the misaligned-struct case without depending on absolute values.
  if (isPosix) {
    expect(stats.bsize).toBeGreaterThan(0);
    expect(stats.blocks).toBeGreaterThan(0);
  }

  const bigIntStats = statfsSync(import.meta.path, { bigint: true });
  ["type", "bsize", "blocks", "bfree", "bavail", "files", "ffree"].forEach(k => {
    expect(bigIntStats).toHaveProperty(k);
    expect(bigIntStats[k]).toBeTypeOf("bigint");
  });
  if (isPosix) {
    expect(bigIntStats.bsize > 0n).toBe(true);
    expect(bigIntStats.blocks > 0n).toBe(true);
  }
});

it("fs.promises.statfs should work", async () => {
  const stats = await fs.promises.statfs(import.meta.path);
  expect(stats).toBeDefined();
  // See "fs.statfsSync should work" above — same regression gate for #31133.
  if (isPosix) {
    expect(stats.bsize).toBeGreaterThan(0);
    expect(stats.blocks).toBeGreaterThan(0);
  }
});

it("fs.promises.statfs should work with bigint", async () => {
  const stats = await fs.promises.statfs(import.meta.path, { bigint: true });
  expect(stats).toBeDefined();
  if (isPosix) {
    expect(stats.bsize > 0n).toBe(true);
    expect(stats.blocks > 0n).toBe(true);
  }
});

it("fs.statfs (callback) should work with bigint", async () => {
  const { promise, resolve } = Promise.withResolvers<any>();
  fs.statfs(import.meta.path, { bigint: true }, (err, stats) => {
    if (err) return resolve(err);
    resolve(stats);
  });
  const stats = await promise;
  expect(stats).toBeDefined();
  for (const k of ["type", "bsize", "blocks", "bfree", "bavail", "files", "ffree"]) {
    expect(stats).toHaveProperty(k);
    expect(stats[k]).toBeTypeOf("bigint");
  }
  // See "fs.statfsSync should work" above — same regression gate for #31133.
  if (isPosix) {
    expect(stats.bsize > 0n).toBe(true);
    expect(stats.blocks > 0n).toBe(true);
  }
});

// Regression for oven-sh/bun#31510: the non-bigint statfs path stored block
// counts as i32, so values above i32::MAX (e.g. `bavail` on a filesystem past
// ~8 TiB) wrapped negative. We can't mount a multi-TiB filesystem in CI, so we
// LD_PRELOAD a shim that makes `statfs(2)` report large block counts and a
// sentinel `bsize` (proving the shim actually interposed). glibc-only: the
// shim relies on ELF symbol interposition and a libc `struct statfs` layout.
const cc = Bun.which("cc") || Bun.which("gcc") || Bun.which("clang");
it.skipIf(!isGlibc || !cc)("fs.statfsSync preserves values above i32::MAX (#31510)", () => {
  const TYPE = 0x9123683e; // BTRFS_SUPER_MAGIC, > i32::MAX: .type also wrapped negative
  const BSIZE = 12288; // sentinel (3 * 4096): proves the shim ran
  const BLOCKS = 3747442852; // > i32::MAX
  const BFREE = 3248532185; // > i32::MAX
  const BAVAIL = 3248532185; // > i32::MAX

  using dir = tempDir("statfs-i32", {
    "shim.c": `
#define _GNU_SOURCE
#include <sys/statfs.h>
#include <string.h>

// glibc declares statfs() with \`struct statfs *\` and statfs64() with
// \`struct statfs64 *\`; both share these field names, so fill via a macro to
// keep each prototype type-correct.
#define FILL(buf) do { \\
  memset((buf), 0, sizeof(*(buf))); \\
  (buf)->f_type = ${TYPE}ULL; \\
  (buf)->f_bsize = ${BSIZE}ULL; \\
  (buf)->f_blocks = ${BLOCKS}ULL; \\
  (buf)->f_bfree = ${BFREE}ULL; \\
  (buf)->f_bavail = ${BAVAIL}ULL; \\
} while (0)

int statfs(const char *path, struct statfs *buf) { (void)path; FILL(buf); return 0; }
int statfs64(const char *path, struct statfs64 *buf) { (void)path; FILL(buf); return 0; }
`,
  });

  const soPath = path.join(String(dir), "shim.so");
  const compile = Bun.spawnSync({
    cmd: [cc!, "-shared", "-fPIC", "-o", soPath, path.join(String(dir), "shim.c")],
    env: bunEnv,
  });
  if (compile.exitCode !== 0) {
    throw new Error(`Failed to build statfs shim:\n${compile.stderr.toString()}`);
  }

  const script = `console.log(JSON.stringify((() => {
    const s = require("fs").statfsSync(process.cwd());
    return { type: s.type, bsize: s.bsize, blocks: s.blocks, bfree: s.bfree, bavail: s.bavail };
  })()));`;

  const existing = bunEnv.LD_PRELOAD;
  const proc = Bun.spawnSync({
    cmd: [bunExe(), "-e", script],
    env: { ...bunEnv, LD_PRELOAD: existing ? `${soPath}:${existing}` : soPath },
    cwd: String(dir),
  });

  const stdout = proc.stdout.toString().trim();
  expect(proc.stderr.toString()).toBe("");

  const result = JSON.parse(stdout);
  // If bsize isn't the sentinel, the shim didn't interpose: fail loudly, don't skip.
  expect(result).toEqual({ type: TYPE, bsize: BSIZE, blocks: BLOCKS, bfree: BFREE, bavail: BAVAIL });
  expect(proc.exitCode).toBe(0);
});

// FUSE and network file systems return EINTR from any call that a signal interrupts. libuv calls again.
it.skipIf(!isGlibc || !cc)("calls that change files are made again after EINTR", async () => {
  using dir = tempDir("fs-eintr", {
    "shim.c": `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

// Every other call on a file of the test fails.
static int is_interrupted(const char *name, const char *path, int *calls) {
  if ((path && !strstr(path, "eintr-")) || (*calls)++ % 2) return 0;
  dprintf(2, "%s\\n", name);
  errno = EINTR;
  return 1;
}

#define INTERRUPT(name, path, parameters, arguments) \\
  int name parameters { \\
    static int calls; \\
    if (is_interrupted(#name, path, &calls)) return -1; \\
    return ((int (*) parameters) dlsym(RTLD_NEXT, #name)) arguments; \\
  }

INTERRUPT(fsync, NULL, (int file), (file))
INTERRUPT(fdatasync, NULL, (int file), (file))
INTERRUPT(truncate, path, (const char *path, off_t length), (path, length))
INTERRUPT(link, to, (const char *from, const char *to), (from, to))
INTERRUPT(unlink, path, (const char *path), (path))
INTERRUPT(rmdir, path, (const char *path), (path))
INTERRUPT(unlinkat, path, (int folder, const char *path, int flags), (folder, path, flags))

char *mkdtemp(char *name) {
  static int calls;
  if (!is_interrupted("mkdtemp", name, &calls)) return ((char *(*)(char *)) dlsym(RTLD_NEXT, "mkdtemp"))(name);
  // As libc leaves it.
  memcpy(name + strlen(name) - 6, "abc123", 6);
  return NULL;
}
`,
    "index.js": `
import fs from "node:fs";
import { promisify } from "node:util";
const flavors = {
  sync: name => fs[name + "Sync"],
  callback: name => promisify(fs[name]),
  promises: name => fs.promises[name] ?? promisify(fs[name]),
};
for (const [flavor, functionNamed] of Object.entries(flavors)) {
  const call = async (name, ...args) => {
    try {
      return await functionNamed(name)(...args);
    } catch (error) {
      console.log(flavor, name, error.code);
    }
  };
  fs.writeFileSync("eintr-file", "hello");
  fs.mkdirSync("eintr-folder-" + flavor);
  const fd = fs.openSync("eintr-file", "r+");
  await call("fsync", fd);
  await call("fdatasync", fd);
  await call("truncate", "eintr-file", 2);
  await call("link", "eintr-file", "eintr-link-" + flavor);
  await call("unlink", "eintr-file");
  await call("rmdir", "eintr-folder-" + flavor);
  const made = await call("mkdtemp", "eintr-temp-");
  console.log(flavor, fs.statSync(made).isDirectory(), fs.readFileSync("eintr-link-" + flavor, "utf8"));
  await call("rm", "eintr-link-" + flavor, { recursive: true });
}
console.log(fs.readdirSync(".").filter(name => /^eintr-(file|folder|link)/.test(name)));
`,
  });

  const soPath = path.join(String(dir), "shim.so");
  const compile = Bun.spawnSync({
    cmd: [cc!, "-shared", "-fPIC", "-o", soPath, path.join(String(dir), "shim.c"), "-ldl"],
    env: bunEnv,
  });
  if (compile.exitCode !== 0) {
    throw new Error(`Failed to build the EINTR shim:\n${compile.stderr.toString()}`);
  }

  await using proc = Bun.spawn({
    cmd: [bunExe(), "index.js"],
    env: { ...bunEnv, LD_PRELOAD: bunEnv.LD_PRELOAD ? `${soPath}:${bunEnv.LD_PRELOAD}` : soPath },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  const interrupted = "fsync\nfdatasync\ntruncate\nlink\nunlink\nrmdir\nmkdtemp\nunlinkat\n";
  expect({ stdout, stderr, exitCode }).toEqual({
    stdout: "sync true he\ncallback true he\npromises true he\n[]\n",
    stderr: interrupted + interrupted + interrupted,
    exitCode: 0,
  });
});

// A subdirectory can be removed between the moment the recursive walk lists it
// in its parent and the moment the walk reads it. The walk skipped the
// subdirectory when its open failed with ENOENT, but when the removal landed
// after the open, the kernel reported ENOENT from getdents64(2) and the whole
// call failed (readdirSync blamed the root). libc's readdir(3), and so node,
// report that ENOENT as the end of the directory; bun reads with the raw
// syscall and sees it. A concurrent deleter is not deterministic, so
// LD_PRELOAD a shim that plays one from inside getdents64: the marked
// directories are really removed and the kernel itself produces the ENOENT.
// bun issues getdents64 through libc's syscall(), which is the interposable
// symbol on this path. glibc-only, same as the statfs shim above.
it.skipIf(!isGlibc || !cc)("recursive readdir skips a subdirectory that is removed after it was opened", async () => {
  using dir = tempDir("readdir-vanishing-subdir", {
    "shim.c": `
#define _GNU_SOURCE
#include <dlfcn.h>
#include <limits.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/syscall.h>
#include <unistd.h>

static long (*next_syscall)(long, ...);

long syscall(long nr, ...) {
  va_list ap;
  va_start(ap, nr);
  long a1 = va_arg(ap, long), a2 = va_arg(ap, long), a3 = va_arg(ap, long);
  long a4 = va_arg(ap, long), a5 = va_arg(ap, long), a6 = va_arg(ap, long);
  va_end(ap);
  if (!next_syscall) next_syscall = dlsym(RTLD_NEXT, "syscall");
  if (nr == SYS_getdents64) {
    int fd = (int)a1;
    char link[64], target[PATH_MAX];
    snprintf(link, sizeof link, "/proc/self/fd/%d", fd);
    ssize_t n = readlink(link, target, sizeof target - 1);
    if (n > 0) {
      target[n] = 0;
      const char *base = strrchr(target, '/');
      base = base ? base + 1 : target;
      if (strcmp(base, "vanish-before-read") == 0) {
        // Removed before the first read: that read fails with ENOENT.
        rmdir(target);
      } else if (strcmp(base, "vanish-mid-read") == 0) {
        // Removed once the first read handed out its entries: the read that
        // would report the end of the directory fails with ENOENT instead.
        // (After the rmdir the link reads "... (deleted)", so this branch
        // is not taken again.)
        long rc = next_syscall(nr, a1, a2, a3, a4, a5, a6);
        if (rc > 0) {
          unlinkat(fd, "inner.txt", 0);
          rmdir(target);
        }
        return rc;
      }
    }
  }
  return next_syscall(nr, a1, a2, a3, a4, a5, a6);
}
`,
    "child.js": `
const fs = require("node:fs");
const path = require("node:path");

function makeTree(root) {
  fs.mkdirSync(path.join(root, "keep", "deeper"), { recursive: true });
  fs.writeFileSync(path.join(root, "keep", "deeper", "file.txt"), "x");
  fs.mkdirSync(path.join(root, "vanish-before-read"));
  fs.mkdirSync(path.join(root, "vanish-mid-read"));
  fs.writeFileSync(path.join(root, "vanish-mid-read", "inner.txt"), "x");
  return root;
}
function makeDoomedRoot(parent) {
  const root = path.join(parent, "vanish-before-read");
  fs.mkdirSync(root, { recursive: true });
  return root;
}
const names = entries => entries.map(String).sort();
const direntNames = (root, entries) =>
  entries.map(d => path.relative(root, path.join(d.parentPath, d.name))).sort();
const outcome = async fn => {
  try {
    return await fn();
  } catch (e) {
    return { code: e.code, path: e.path };
  }
};

(async () => {
  const out = {};
  let root = makeTree("sync");
  out.sync = await outcome(() => names(fs.readdirSync(root, { recursive: true })));
  out.syncLeft = fs.readdirSync(root);

  root = makeTree("sync-types");
  out.syncTypes = await outcome(() => direntNames(root, fs.readdirSync(root, { recursive: true, withFileTypes: true })));
  out.syncTypesLeft = fs.readdirSync(root);

  root = makeTree("async");
  out.async = await outcome(async () => names(await fs.promises.readdir(root, { recursive: true })));
  out.asyncLeft = fs.readdirSync(root);

  root = makeTree("async-types");
  out.asyncTypes = await outcome(async () =>
    direntNames(root, await fs.promises.readdir(root, { recursive: true, withFileTypes: true })),
  );
  out.asyncTypesLeft = fs.readdirSync(root);

  // Only subdirectories are skipped. A read error on the root itself is still
  // returned, recursive or not.
  root = makeDoomedRoot("root-sync");
  out.rootSync = await outcome(() => fs.readdirSync(root, { recursive: true }));
  root = makeDoomedRoot("root-async");
  out.rootAsync = await outcome(() => fs.promises.readdir(root, { recursive: true }));
  root = makeDoomedRoot("root-plain");
  out.rootPlain = await outcome(() => fs.readdirSync(root));
  console.log(JSON.stringify(out));
})();
`,
  });

  const soPath = path.join(String(dir), "shim.so");
  const compile = Bun.spawnSync({
    cmd: [cc!, "-shared", "-fPIC", "-o", soPath, path.join(String(dir), "shim.c"), "-ldl"],
    env: bunEnv,
  });
  if (compile.exitCode !== 0) {
    throw new Error(`Failed to build readdir race shim:\n${compile.stderr.toString()}`);
  }

  const existing = bunEnv.LD_PRELOAD;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "child.js"],
    env: { ...bunEnv, LD_PRELOAD: existing ? `${soPath}:${existing}` : soPath },
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stderr).toBe("");

  const walked = [
    "keep",
    "keep/deeper",
    "keep/deeper/file.txt",
    "vanish-before-read",
    "vanish-mid-read",
    "vanish-mid-read/inner.txt",
  ];
  // The `*Left` lists prove that the shim removed both marked directories
  // while the walk ran. If it did not interpose, they are still there.
  expect(JSON.parse(stdout)).toEqual({
    sync: walked,
    syncLeft: ["keep"],
    syncTypes: walked,
    syncTypesLeft: ["keep"],
    async: walked,
    asyncLeft: ["keep"],
    asyncTypes: walked,
    asyncTypesLeft: ["keep"],
    rootSync: { code: "ENOENT", path: path.join("root-sync", "vanish-before-read") },
    rootAsync: { code: "ENOENT", path: path.join("root-async", "vanish-before-read") },
    rootPlain: { code: "ENOENT", path: path.join("root-plain", "vanish-before-read") },
  });
  expect(exitCode).toBe(0);
});

it("fs.Stat constructor", () => {
  expect(new (Stats as any)()).toMatchObject({
    "atimeMs": undefined,
    "birthtimeMs": undefined,
    "blksize": undefined,
    "blocks": undefined,
    "ctimeMs": undefined,
    "dev": undefined,
    "gid": undefined,
    "ino": undefined,
    "mode": undefined,
    "mtimeMs": undefined,
    "nlink": undefined,
    "rdev": undefined,
    "size": undefined,
    "uid": undefined,
  });
});

it("fs.Stat constructor with options", () => {
  // @ts-ignore
  expect(new Stats(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14)).toMatchObject({
    atimeMs: 10,
    birthtimeMs: 13,
    blksize: 6,
    blocks: 9,
    ctimeMs: 12,
    dev: 0,
    gid: 4,
    ino: 7,
    mode: 1,
    mtimeMs: 11,
    nlink: 2,
    rdev: 5,
    size: 8,
    uid: 3,
  });
});

it("fs.Stat.atime reflects date matching Node.js behavior", () => {
  {
    const date = new Date();
    const stats = new (Stats as any)(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    stats.atime = date;
    expect(stats.atime).toBe(date);
  }

  {
    const stats = new (Stats as any)();
    expect(stats.atime.getTime()).toEqual(new Date(undefined as any).getTime());
  }

  {
    const stats = new (Stats as any)();
    const now = Date.now();
    stats.atimeMs = now;
    expect(stats.atime).toEqual(new Date(now));
  }

  {
    const stats = new (Stats as any)();
    stats.atimeMs = 0;
    expect(stats.atime).toEqual(new Date(0));
    const now = Date.now();
    stats.atimeMs = now;
    expect(stats.atime).toEqual(new Date(0));
  }
});

describe('kernel32 long path conversion does not mangle "../../path" into "path"', () => {
  const tmp1 = tempDirWithFiles("longpath", {
    "a/b/config": "true",
  });
  const tmp2 = tempDirWithFiles("longpath", {
    "a/b/hello": "true",
    "config": "true",
  });
  const workingDir1 = path.join(tmp1, "a/b");
  const workingDir2 = path.join(tmp2, "a/b");
  const nonExistTests = [
    ["existsSync", 'assert.strictEqual(fs.existsSync("../../config"), false)'],
    ["accessSync", 'assert.throws(() => fs.accessSync("../../config"), { code: "ENOENT" })'],
  ];
  const existTests = [
    ["existsSync", 'assert.strictEqual(fs.existsSync("../../config"), true)'],
    ["accessSync", 'assert.strictEqual(fs.accessSync("../../config"), null)'],
  ];

  for (const [name, code] of nonExistTests) {
    it.concurrent(`${name} (not existing)`, async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", code],
        cwd: workingDir1,
        stdio: ["ignore", "inherit", "inherit"],
        env: bunEnv,
      });
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
    });
  }
  for (const [name, code] of existTests) {
    it.concurrent(`${name} (existing)`, async () => {
      await using proc = Bun.spawn({
        cmd: [bunExe(), "-e", code],
        cwd: workingDir2,
        stdio: ["ignore", "inherit", "inherit"],
        env: bunEnv,
      });
      const exitCode = await proc.exited;
      expect(exitCode).toBe(0);
    });
  }
});

it("overflowing mode doesn't crash", () => {
  // this is easiest to test on windows since mode_t is a u16 there
  expect(() => openSync("./a.txt", 65 * 1024)).toThrow(
    expect.objectContaining({
      name: "Error",
      message: `ENOENT: no such file or directory, open './a.txt'`,
      code: "ENOENT",
      syscall: "open",
      // errno: -4058,
      path: "./a.txt",
    }),
  );
});

describe("numeric flags produce same result as string flags", () => {
  it("numeric O_CREAT|O_TRUNC|O_WRONLY is equivalent to 'w'", () => {
    const { O_CREAT, O_TRUNC, O_WRONLY } = constants;
    const numericFlag = O_CREAT | O_TRUNC | O_WRONLY;

    using dir = tempDir("numeric-flags", {});
    const fileStr = join(String(dir), "string.txt");
    const fileNum = join(String(dir), "numeric.txt");

    const fd1 = openSync(fileStr, "w", 0o666);
    writeSync(fd1, "hello");
    closeSync(fd1);

    const fd2 = openSync(fileNum, numericFlag, 0o666);
    writeSync(fd2, "hello");
    closeSync(fd2);

    expect(readFileSync(fileNum, "utf8")).toBe(readFileSync(fileStr, "utf8"));
  });

  it("numeric O_CREAT|O_WRONLY|O_APPEND is equivalent to 'a'", () => {
    const { O_APPEND, O_CREAT, O_WRONLY } = constants;
    const numericFlag = O_CREAT | O_WRONLY | O_APPEND;

    using dir = tempDir("numeric-flags", {});
    const fileStr = join(String(dir), "string.txt");
    const fileNum = join(String(dir), "numeric.txt");

    const fd1 = openSync(fileStr, "a", 0o666);
    writeSync(fd1, "first");
    closeSync(fd1);
    const fd1b = openSync(fileStr, "a", 0o666);
    writeSync(fd1b, "second");
    closeSync(fd1b);

    const fd2 = openSync(fileNum, numericFlag, 0o666);
    writeSync(fd2, "first");
    closeSync(fd2);
    const fd2b = openSync(fileNum, numericFlag, 0o666);
    writeSync(fd2b, "second");
    closeSync(fd2b);

    expect(readFileSync(fileNum, "utf8")).toBe(readFileSync(fileStr, "utf8"));
    expect(readFileSync(fileNum, "utf8")).toBe("firstsecond");
  });

  it("numeric O_CREAT|O_RDWR|O_TRUNC is equivalent to 'w+'", () => {
    const { O_CREAT, O_RDWR, O_TRUNC } = constants;
    const numericFlag = O_CREAT | O_RDWR | O_TRUNC;

    using dir = tempDir("numeric-flags", {});
    const file = join(String(dir), "readwrite.txt");

    const fd = openSync(file, numericFlag, 0o666);
    writeSync(fd, "read-write");

    // Read back from the same fd to verify O_RDWR actually grants read access.
    const buf = Buffer.alloc(10);
    const bytesRead = readSync(fd, buf, 0, 10, 0);
    closeSync(fd);

    expect(buf.toString("utf8", 0, bytesRead)).toBe("read-write");
  });

  it("numeric O_RDONLY reads existing file", () => {
    const { O_RDONLY } = constants;
    using dir = tempDir("numeric-flags", {});
    const file = join(String(dir), "readonly.txt");

    writeFileSync(file, "existing content");

    const fd = openSync(file, O_RDONLY);
    const buf = Buffer.alloc(50);
    const bytesRead = readSync(fd, buf);
    closeSync(fd);

    expect(buf.slice(0, bytesRead).toString("utf8")).toBe("existing content");
  });

  it("numeric O_CREAT|O_EXCL|O_RDWR fails on existing file", () => {
    const { O_CREAT, O_EXCL, O_RDWR } = constants;
    const numericFlag = O_CREAT | O_EXCL | O_RDWR;

    using dir = tempDir("numeric-flags", {});
    const file = join(String(dir), "excl.txt");

    // First open should succeed (creates the file).
    const fd = openSync(file, numericFlag, 0o666);
    closeSync(fd);

    // Second open with O_EXCL should fail (file already exists).
    expect(() => openSync(file, numericFlag, 0o666)).toThrow();
  });
});

describe("synchronous I/O string flags", () => {
  it("'rs' opens existing file for reading", () => {
    using dir = tempDir("sync-flags", {
      "existing.txt": "sync content",
    });

    const fd = openSync(join(String(dir), "existing.txt"), "rs");
    const buf = Buffer.alloc(20);
    const bytesRead = readSync(fd, buf);
    closeSync(fd);

    expect(buf.slice(0, bytesRead).toString("utf8")).toBe("sync content");
  });

  it("'rs+' opens existing file for read-write", () => {
    using dir = tempDir("sync-flags", {
      "existing.txt": "original",
    });
    const file = join(String(dir), "existing.txt");

    const fd = openSync(file, "rs+");
    writeSync(fd, "replaced");
    closeSync(fd);

    expect(readFileSync(file, "utf8")).toBe("replaced");
  });

  it("'as' creates and appends to file", () => {
    using dir = tempDir("sync-flags", {});
    const file = join(String(dir), "appended.txt");

    const fd = openSync(file, "as");
    writeSync(fd, "sync-append");
    closeSync(fd);

    expect(readFileSync(file, "utf8")).toBe("sync-append");
  });

  it("'as+' creates and appends with read access", () => {
    using dir = tempDir("sync-flags", {});
    const file = join(String(dir), "appended-rw.txt");

    const fd = openSync(file, "as+");
    writeSync(fd, "hello");

    const buf = Buffer.alloc(10);
    const bytesRead = readSync(fd, buf, 0, 10, 0);
    closeSync(fd);

    expect(buf.toString("utf8", 0, bytesRead)).toBe("hello");
  });
});

describe.skipIf(isWindows)("readFileSync on a FIFO larger than the stat size", () => {
  it("does not balloon the read buffer", async () => {
    using dir = tempDir("fs-readfile-fifo", {});
    await using proc = Bun.spawn({
      cmd: [bunExe(), join(import.meta.dir, "fs-readfile-fifo-fixture.js"), String(dir)],
      env: bunEnv,
      stdout: "pipe",
      stderr: "pipe",
    });
    // Pre-fix this never returns (RawVec doubling balloons RSS to multiple GB);
    // the per-test timeout would fire. Fixed: completes promptly with the full
    // 400 KB of content intact.
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stderr).toBe("");
    expect(stdout).toBe("len=409600 allA=true");
    expect(exitCode).toBe(0);
  });
});

it("fs.read keeps filling the caller's view when its ArrayBuffer is transferred while the read is pending", async () => {
  using dir = tempDir("fs-read-transfer", {
    "data.bin": Buffer.alloc(65536, 0x61).toString(),
  });

  // The async read snapshots the destination buffer before handing it to the
  // work pool. Transferring the backing ArrayBuffer immediately afterwards
  // must not leave the in-flight read writing into storage the caller's view
  // no longer owns: the view must still be attached and contain the file's
  // bytes once the read completes.
  const script = `
    const fs = require("node:fs");
    const path = require("node:path");
    (async () => {
      const fd = fs.openSync(path.join(process.cwd(), "data.bin"), "r");
      const ab = new ArrayBuffer(65536);
      const view = new Uint8Array(ab);
      const pending = new Promise((resolve, reject) => {
        fs.read(fd, view, 0, 65536, 0, (err, bytesRead) => (err ? reject(err) : resolve(bytesRead)));
      });
      // Attempt to detach the destination's backing store before the async
      // read completes. Refusing the detach by throwing is also acceptable.
      let transferred;
      try {
        transferred = ab.transfer();
      } catch {}
      const bytesRead = await pending;
      fs.closeSync(fd);
      console.log(
        JSON.stringify({
          bytesRead,
          viewByteLength: view.byteLength,
          first: view[0] ?? null,
          last: view[65535] ?? null,
        }),
      );
    })().catch(err => {
      console.error(err);
      process.exit(1);
    });
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(JSON.parse(stdout.trim())).toEqual({
    bytesRead: 65536,
    viewByteLength: 65536,
    first: 0x61,
    last: 0x61,
  });
  expect(exitCode).toBe(0);
});

it("writevSync does not write bytes from a buffer detached by an index getter during argument conversion", () => {
  using dir = tempDir("fs-writev-detach", {});
  const file = join(String(dir), "out.bin");

  // Legitimate case: a plain array of views writes every byte.
  let fd = openSync(file, "w");
  expect(writevSync(fd, [Buffer.from("AAAA"), Buffer.from("BBBB")])).toBe(8);
  closeSync(fd);
  expect(readFileSync(file, "latin1")).toBe("AAAABBBB");

  // An accessor on index 1 detaches element 0's ArrayBuffer while the
  // argument array is still being converted. Every element is read before any
  // data pointer is captured, so the detached element contributes zero bytes
  // instead of a dangling pointer.
  const first = new Uint8Array(new ArrayBuffer(16)).fill(0x41);
  const second = new Uint8Array(8).fill(0x42);
  const buffers: Uint8Array[] = [first];
  Object.defineProperty(buffers, 1, {
    enumerable: true,
    configurable: true,
    get() {
      first.buffer.transfer();
      return second;
    },
  });
  expect(buffers.length).toBe(2);

  fd = openSync(file, "w");
  try {
    expect(writevSync(fd, buffers)).toBe(8);
  } finally {
    closeSync(fd);
  }
  expect(first.buffer.detached).toBe(true);
  expect(readFileSync(file, "latin1")).toBe("BBBBBBBB");
});

it("fs.writev keeps buffers attached while the write is in flight", async () => {
  using dir = tempDir("fs-writev-pin", {});
  const file = join(String(dir), "out.bin");
  const fd = openSync(file, "w");
  const buf = new Uint8Array(new ArrayBuffer(8)).fill(0x43);
  const { promise, resolve, reject } = Promise.withResolvers();
  try {
    fs.writev(fd, [buf], 0, (err, written) => (err ? reject(err) : resolve(written)));

    // The native write runs on the thread pool; the backing store cannot be
    // detached out from under it.
    buf.buffer.transfer();
    expect(buf.buffer.detached).toBe(false);

    expect(await promise).toBe(8);

    // Released once the write completes.
    buf.buffer.transfer();
    expect(buf.buffer.detached).toBe(true);

    // A non-number position is treated as "current offset" (Node.js behavior);
    // the buffer is still pinned for the duration of the async write.
    const other = new Uint8Array(new ArrayBuffer(8)).fill(0x44);
    const second = Promise.withResolvers<number>();
    fs.writev(fd, [other], "not a position" as any, (err, n) => (err ? second.reject(err) : second.resolve(n)));
    other.buffer.transfer();
    expect(other.buffer.detached).toBe(false);
    expect(await second.promise).toBe(8);
    other.buffer.transfer();
    expect(other.buffer.detached).toBe(true);
  } finally {
    closeSync(fd);
  }
  // The first writev was positional (pwritev at 0) so the file offset is still
  // 0 when the second, non-positional writev runs.
  expect(readFileSync(file, "latin1")).toBe("DDDDDDDD");
});

it("fs.write keeps the source buffer attached while the write is in flight", async () => {
  using dir = tempDir("fs-write-pin", {});
  const file = join(String(dir), "out.bin");
  const fd = openSync(file, "w");
  const buf = new Uint8Array(new ArrayBuffer(8)).fill(0x44);
  const { promise, resolve, reject } = Promise.withResolvers();
  try {
    fs.write(fd, buf, 0, buf.byteLength, 0, (err, written) => (err ? reject(err) : resolve(written)));

    // The native write runs on the thread pool and reads the source bytes
    // through a raw pointer; the backing store must not be detachable out
    // from under it while the write is pending.
    buf.buffer.transfer();
    expect(buf.buffer.detached).toBe(false);

    expect(await promise).toBe(8);

    // Released once the write completes.
    buf.buffer.transfer();
    expect(buf.buffer.detached).toBe(true);
  } finally {
    closeSync(fd);
  }
  expect(readFileSync(file, "latin1")).toBe("DDDDDDDD");
});

it("fs.promises.writeFile keeps the source buffer attached while the write is in flight", async () => {
  using dir = tempDir("fs-writefile-pin", {});
  const file = join(String(dir), "out.bin");
  const buf = new Uint8Array(new ArrayBuffer(8)).fill(0x45);
  const pending = fs.promises.writeFile(file, buf);

  // The native write runs on the thread pool and reads the source bytes
  // through a raw pointer; the backing store must not be detachable out
  // from under it while the write is pending.
  buf.buffer.transfer();
  expect(buf.buffer.detached).toBe(false);

  await pending;

  // Released once the write completes.
  buf.buffer.transfer();
  expect(buf.buffer.detached).toBe(true);

  expect(readFileSync(file, "latin1")).toBe("EEEEEEEE");
});

// A pin stops a detach but not `ArrayBuffer.prototype.resize()`. The pool thread copies the path into
// its own buffer, so it must read the bytes captured at call time, not the shrunk buffer.
it("fs.promises.stat reads a Buffer path captured at call time when its resizable ArrayBuffer shrinks in flight", async () => {
  // The unfixed build segfaults on the pool thread, so this runs in a child process.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        import fs from "node:fs";
        const encoded = new TextEncoder().encode(process.execPath);
        let wrong = 0;
        for (let i = 0; i < 20; i++) {
          const ab = new ArrayBuffer(encoded.length, { maxByteLength: 1 << 16 });
          const path = new Uint8Array(ab);
          path.set(encoded);
          const pending = fs.promises.stat(path);
          ab.resize(0);
          if (!((await pending).size > 0)) wrong++;
        }
        console.log("wrong:", wrong);
      `,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("wrong: 0\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// The reader drains the fifo one pipe buffer at a time, so the pool thread is still inside `write(2)`
// when the memory grows and frees its old block.
it.skipIf(isWindows)(
  "fs.write sends the bytes the caller passed when a WebAssembly.Memory grows mid-write",
  async () => {
    using dir = tempDir("fs-write-wasm", {});
    const fifoPath = join(String(dir), "w.fifo");
    mkfifo(fifoPath);

    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `
        import fs from "node:fs";
        const PAGES = 16; // 1 MB, which is 16 pipe buffers
        const TOTAL = PAGES * 65536;
        const newMemory = () => new WebAssembly.Memory({ initial: PAGES, maximum: PAGES + 8 });

        const mem = newMemory();
        const view = new Uint8Array(mem.buffer).fill(0x41);

        // O_RDWR keeps the open from blocking and lets this process drain the fifo itself.
        const fd = fs.openSync(process.env.FIFO_PATH, fs.constants.O_RDWR);
        const written = Promise.withResolvers();
        fs.write(fd, view, 0, TOTAL, null, (err, n) => written.resolve(err ? err.code : n));

        const chunk = Buffer.alloc(65536);
        const expected = Buffer.alloc(65536, 0x41);
        const read = () =>
          new Promise((resolve, reject) =>
            fs.read(fd, chunk, 0, chunk.length, null, (err, n) => (err ? reject(err) : resolve(n))),
          );

        // Read one pipe buffer. The pool thread is still inside write(2) with the rest.
        let drained = await read();
        let foreignChunks = 0;
        mem.grow(2);
        // Claim the freed block so that reading it can't return the caller's bytes.
        const claim = Array.from({ length: 4 }, () => {
          const memory = newMemory();
          new Uint8Array(memory.buffer).fill(0xee);
          return memory;
        });

        while (drained < TOTAL) {
          const n = await read();
          if (!n) break;
          if (Buffer.compare(chunk.subarray(0, n), expected.subarray(0, n)) !== 0) foreignChunks++;
          drained += n;
        }
        console.log(JSON.stringify({ drained, foreignChunks, written: await written.promise }));
        process.exit(0);
      `,
      ],
      // Without fast memory, `grow()` moves the block on every platform.
      env: { ...bunEnv, BUN_JSC_useWasmFastMemory: "0", FIFO_PATH: fifoPath },
      stdout: "pipe",
      stderr: "pipe",
    });

    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe(JSON.stringify({ drained: 1048576, foreignChunks: 0, written: 1048576 }));
    expect(stderr).toBe("");
    expect(exitCode).toBe(0);
  },
);

it.skipIf(isWindows)("async fs.readv and fs.writev stay off a WebAssembly.Memory block that grow() freed", async () => {
  using dir = tempDir("fs-vector-wasm", {});
  const fifoPath = join(String(dir), "v.fifo");
  mkfifo(fifoPath);

  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        import fs from "node:fs";
        const TOTAL = 16 * 65536; // 1 MB, which is 16 pipe buffers
        const newMemory = () => new WebAssembly.Memory({ initial: 16, maximum: 24 });
        const claimFreedBlock = () => Array.from({ length: 4 }, () => Buffer.from(newMemory().buffer).fill(0xee));
        const fd = fs.openSync(process.env.FIFO_PATH, fs.constants.O_RDWR);
        const call = (fn, ...args) =>
          new Promise((resolve, reject) => fn(fd, ...args, (err, n) => (err ? reject(err) : resolve(n))));

        // The fifo is empty, so the pool thread waits in readv(2) until the memory has grown.
        let mem = newMemory();
        const plain = Buffer.alloc(2);
        const read = call(fs.readv, [new Uint8Array(mem.buffer, 16, 4), plain, new Uint8Array(mem.buffer, 64, 8)], null);
        mem.grow(1);
        const claimed = claimFreedBlock();
        fs.writeSync(fd, "0123456789");
        const bytesRead = await read;
        const got = [Buffer.from(mem.buffer, 16, 4), plain, Buffer.from(mem.buffer, 64, 8)].map(String);
        const untouched = claimed.every(bytes => bytes.equals(Buffer.alloc(TOTAL, 0xee)));

        // After one pipe buffer is read, the pool thread is still inside writev(2) with the rest.
        mem = newMemory();
        const written = call(fs.writev, [new Uint8Array(mem.buffer).fill(0x41)], null);
        const chunk = Buffer.alloc(65536);
        let drained = await call(fs.read, chunk, 0, chunk.length, null);
        mem.grow(1);
        claimed.push(...claimFreedBlock());
        let foreignChunks = 0;
        while (drained < TOTAL) {
          const n = await call(fs.read, chunk, 0, chunk.length, null);
          if (!chunk.subarray(0, n).equals(Buffer.alloc(n, 0x41))) foreignChunks++;
          drained += n;
        }
        console.log(JSON.stringify({ bytesRead, got, untouched, foreignChunks, written: await written }));
        process.exit(0);
      `,
    ],
    // Without fast memory, \`grow()\` moves the block on every platform.
    env: { ...bunEnv, BUN_JSC_useWasmFastMemory: "0", FIFO_PATH: fifoPath },
    stdout: "pipe",
    stderr: "pipe",
  });

  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(JSON.parse(stdout)).toEqual({
    bytesRead: 10,
    got: ["0123", "45", "6789\0\0\0\0"],
    untouched: true,
    foreignChunks: 0,
    written: 1048576,
  });
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

it("async fs.write copies only the bytes it writes out of a WebAssembly.Memory or a resizable ArrayBuffer", async () => {
  using dir = tempDir("fs-write-slice", {});
  const size = 64 * 1024 * 1024;
  for (const buffer of [
    new WebAssembly.Memory({ initial: size / 65536 }).buffer,
    new ArrayBuffer(size, { maxByteLength: size * 2 }),
  ]) {
    const view = new Uint8Array(buffer).fill(0x41, 4096, 4196);
    const path = join(String(dir), "out");
    const fd = fs.openSync(path, "w");
    const { promise, resolve, reject } = Promise.withResolvers<number>();
    const before = process.memoryUsage.rss();
    fs.write(fd, view, 4096, 100, 0, (err, written) => (err ? reject(err) : resolve(written)));
    // The copy lives until the callback runs.
    const copied = process.memoryUsage.rss() - before;
    expect(await promise).toBe(100);
    fs.closeSync(fd);
    expect(fs.readFileSync(path)).toEqual(Buffer.alloc(100, 0x41));
    expect(copied).toBeLessThan(size / 2);
  }
});

// A sync call reads the path after the option getters ran. It reads the bytes captured at call time
// when a getter shrinks the buffer.
it("sync fs calls read a Buffer path captured at call time when an option getter shrinks its resizable ArrayBuffer", async () => {
  using dir = tempDir("fs-resizable-path", {});
  // The unfixed build segfaults on the main thread, so this runs in a child process.
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `
        import fs from "node:fs";
        import path from "node:path";
        const dir = process.cwd();
        function resizablePath(p) {
          const bytes = new TextEncoder().encode(p);
          const ab = new ArrayBuffer(bytes.length, { maxByteLength: 1 << 16 });
          new Uint8Array(ab).set(bytes);
          return ab;
        }

        const written = path.join(dir, "written.txt");
        {
          const ab = resizablePath(written);
          fs.writeFileSync(new Uint8Array(ab), "sync-write", {
            get flag() {
              ab.resize(0);
              return "w";
            },
          });
          console.log("writeFileSync:", fs.readFileSync(written, "utf8"));
        }
        {
          const ab = resizablePath(written);
          const text = fs.readFileSync(new DataView(ab), {
            get encoding() {
              ab.resize(0);
              return "utf8";
            },
          });
          console.log("readFileSync:", text);
        }
        {
          const made = path.join(dir, "made");
          const ab = resizablePath(made);
          fs.mkdirSync(ab, {
            get recursive() {
              ab.resize(0);
              return true;
            },
          });
          console.log("mkdirSync:", fs.statSync(made).isDirectory());
        }
      `,
    ],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect(stdout).toBe("writeFileSync: sync-write\nreadFileSync: sync-write\nmkdirSync: true\n");
  expect(stderr).toBe("");
  expect(exitCode).toBe(0);
});

// A FIFO keeps the job waiting while its buffer is given away and other buffers are made.
describe.concurrent.if(isPosix)("the data in a view without an ArrayBuffer outlives a transfer", () => {
  async function run(script: string) {
    using dir = tempDir("fs-held-data", {});
    mkfifo(join(String(dir), "fifo"), 0o666);
    const prelude = `
      const fs = require("fs"), { promisify } = require("util"), { once } = require("events");
      const { Worker, MessageChannel, receiveMessageOnPort } = require("worker_threads");
      const fd = fs.openSync("fifo", "r+"), read = promisify(fs.read), write = promisify(fs.write);
      const others = size => (Bun.gc(true), Array.from({ length: 2 ** 24 / size }, () => new Uint8Array(size).fill(0x53)));
      async function drain(size) {
        const bytes = Buffer.from(new ArrayBuffer(size));
        for (let n = 0; n < size; ) n += (await read(fd, bytes, n, size - n, null)).bytesRead;
        return bytes;
      }
    `;
    await using proc = Bun.spawn({
      cmd: [bunExe(), "-e", prelude + script],
      cwd: String(dir),
      env: bunEnv,
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    return { stdout, stderr, exitCode };
  }
  const prints = (stdout: string) => ({ stdout: stdout + "\n", stderr: "", exitCode: 0 });

  const transfers = [
    ["transfer(0)", `view.buffer.transfer(0)`],
    ["two transfers", `view.buffer.transfer().transferToFixedLength(1)`],
    ["structuredClone()", `structuredClone(view.buffer, { transfer: [view.buffer] }).transfer(0)`],
    [
      "a Worker that frees it",
      `const worker = new Worker('require("worker_threads").parentPort.once("message", got => got.transfer(0))', { eval: true });
      worker.postMessage(view.buffer, [view.buffer]);
      await once(worker, "exit")`,
    ],
    [
      "a byte stream",
      `const stream = new ReadableStream({ type: "bytes", start: controller => controller.enqueue(view) });
      (await stream.getReader().read()).value.buffer.transfer(0)`,
    ],
    [
      "a byte stream that drops it",
      `await new ReadableStream({ type: "bytes", start: controller => controller.enqueue(view) }).cancel()`,
    ],
  ];

  it.each(transfers)("in fs.read(), by %s", async (_, transfer) => {
    const script = `
      const view = new Uint8Array(32768), done = read(fd, view, 0, view.length, null);
      ${transfer};
      const kept = others(32768);
      fs.writeSync(fd, Buffer.alloc(512, 0x58));
      console.log(view.length, (await done).bytesRead, kept.filter(other => other.includes(0x58)).length);
    `;
    expect(await run(script)).toEqual(prints("32768 512 0"));
  });

  it.each(transfers)("in fs.write(), by %s", async (_, transfer) => {
    const script = `
      const size = 2 ** 20, view = new Uint8Array(size).fill(0x41), done = write(fd, view);
      ${transfer};
      const kept = others(size);
      const [{ bytesWritten }, bytes] = await Promise.all([done, drain(size)]);
      console.log(view.length, bytesWritten === size, bytes.equals(Buffer.alloc(size, 0x41)), kept.length);
    `;
    expect(await run(script)).toEqual(prints("1048576 true true 16"));
  });

  it.each(["writeFile", "appendFile"])("in fs.%s()", async name => {
    const script = `
      const size = 2 ** 20, view = new Uint8Array(size).fill(0x41), done = promisify(fs.${name})(fd, view);
      view.buffer.transfer(0);
      const kept = others(size);
      const [, bytes] = await Promise.all([done, drain(size)]);
      console.log(view.length, bytes.equals(Buffer.alloc(size, 0x41)), kept.length);
    `;
    expect(await run(script)).toEqual(prints("1048576 true 16"));
  });

  it("until the last of its jobs ends", async () => {
    const script = `
      const view = new Uint8Array(32768), zero = fs.openSync("/dev/zero", "r");
      const [first, last] = [read(zero, view, 0, 1, 0), read(fd, view, 0, view.length, null)];
      view.buffer.transfer(0);
      await first;
      const kept = others(32768);
      fs.writeSync(fd, Buffer.alloc(512, 0x58));
      console.log((await last).bytesRead, kept.filter(other => other.includes(0x58)).length);
    `;
    expect(await run(script)).toEqual(prints("512 0"));
  });

  it("and the new owner has a copy", async () => {
    const script = `
      const view = new Uint8Array(32768), done = read(fd, view, 0, view.length, null);
      const moved = new Uint8Array(view.buffer.transfer());
      fs.writeSync(fd, "text");
      await done;
      const kept = others(32768);
      console.log(view.length, Buffer.from(view.subarray(0, 4)).toString(), moved.some(Boolean), kept.length);
    `;
    expect(await run(script)).toEqual(prints("32768 text false 512"));
  });

  it("and a transfer after that frees it", async () => {
    // Without the free this grows by 1 GB.
    const script = `
      const zero = fs.openSync("/dev/zero", "r");
      async function rss(rounds) {
        for (let i = 0; i < rounds; i++) {
          const view = new Uint8Array(2 ** 22).fill(1), done = read(zero, view, 0, 1, 0);
          view.buffer.transfer(0);
          await done;
          view.buffer.transfer(0);
        }
        return process.memoryUsage.rss() / 2 ** 20;
      }
      const before = await rss(80);
      console.log((await rss(256)) - before < ${isASAN || isDebug ? 400 : 64});
    `;
    expect(await run(script)).toEqual(prints("true"));
  });
});

// Over 1000 elements, a view has no ArrayBuffer to pin until `.buffer` is read, so its bytes can go to a new owner.
describe.concurrent.if(isPosix)("a long path in a view without an ArrayBuffer is read at call time", () => {
  function moved<T>(path: string, key: string, value: unknown, call: (path: any, hook: any) => T) {
    const padded = Buffer.from(dirname(path) + Buffer.alloc(1001 - path.length, "/") + "/" + basename(path));
    const view = new Uint8Array(padded);
    const move = () => (view.byteLength && new Uint8Array(view.buffer.transfer()).fill(65), value);
    const result = call(
      view,
      key === "toString"
        ? Object.assign(new String(value), { toString: move })
        : {
            get [key]() {
              return move();
            },
          },
    );
    expect(view.byteLength).toBe(0);
    return result;
  }

  it("by synchronous calls", () => {
    using dir = tempDir("fs-held-path", { file: "text" });
    const file = join(String(dir), "file");
    expect(moved(file, "encoding", "utf8", readFileSync)).toBe("text");
    expect(moved(file, "bigint", false, statSync)!.size).toBe(4);
    expect(() => moved(file, "encoding", "utf8", readdirSync)).toThrow(
      expect.objectContaining({ code: "ENOTDIR", path: expect.stringMatching(/\/file$/) }),
    );
    moved(file, "toString", file + "2", renameSync);
    expect(readdirSync(String(dir))).toEqual(["file2"]);
    moved(String(dir), "persistent", false, fs.watch).close();
  });

  it("by asynchronous calls", async () => {
    using dir = tempDir("fs-held-path", { file: "text" });
    const file = join(String(dir), "file");
    expect(await moved(file, "encoding", "utf8", promises.readFile)).toBe("text");
    expect((await moved(file, "bigint", false, promisify(fs.stat))).size).toBe(4);
    await moved(file + "2", "createPath", true, (path, options) => Bun.write(path, "other", options));
    expect(readdirSync(String(dir)).sort()).toEqual(["file", "file2"]);
    expect(moved("/key", "bucket", "bucket", Bun.S3Client.file).name).toEndWith("/key");
  });
});

it.concurrent.each([
  ["of its own", (size: number) => new Uint8Array(size)],
  ["of the pool", (size: number) => Buffer.allocUnsafe(size)],
  ["of shared memory", (size: number) => new Uint8Array(new SharedArrayBuffer(size))],
])("a path in a view %s is opened as it was checked", async (_, make) => {
  using dir = tempDir("fs-rewritten-path", { a: "a", ab: "ab", ac: "ac" });
  function rewritten<T>(byte: number, call: (path: any, options: any) => T) {
    const path = Buffer.from(join(String(dir), "ab"));
    const view = make(path.length);
    view.set(path);
    const weight = estimateShallowMemoryUsageOf(view);
    const result = call(view, {
      get encoding() {
        view[view.length - 1] = byte;
        return "utf8";
      },
    });
    // It weighs less once its bytes have moved to an ArrayBuffer.
    expect(estimateShallowMemoryUsageOf(view)).toBe(weight);
    return result;
  }
  expect([rewritten(0, readFileSync), rewritten(99, readFileSync)]).toEqual(["ab", "ab"]);
  expect(await Promise.all([rewritten(0, promises.readFile), rewritten(99, promises.readFile)])).toEqual(["ab", "ab"]);
});

it.if(isPosix)("realpath reports ENAMETOOLONG when cwd plus the path exceeds the system path limit", async () => {
  using dir = tempDir("fs-realpath-too-long", {});

  // Each relative path is within the per-argument limit and only its absolute
  // form is too long. `longPath` does not exist. `deep` does, so the native
  // variants find out when the system has resolved it and cannot say where it is.
  const script = `
    const fs = require("node:fs");
    const longPath = "a".repeat(4090);
    for (const impl of [fs.realpathSync, fs.realpathSync.native]) {
      try {
        impl(longPath);
        console.log("resolved");
      } catch (err) {
        console.log(err.code);
      }
    }

    const levels = ${isLinux ? 12 : 3};
    const nested = n => Array(n).fill(Buffer.alloc(200, "d").toString()).join("/");
    const deep = nested(levels);
    fs.mkdirSync(deep, { recursive: true });
    process.chdir(deep);
    fs.mkdirSync(deep, { recursive: true });
    (async () => {
      for (const impl of [fs.realpathSync, fs.realpathSync.native, fs.promises.realpath]) {
        try {
          await impl(deep);
          console.log("resolved");
        } catch (err) {
          console.log(err.code, err.syscall);
        }
      }
      for (let n = levels; n > 0; n--) fs.rmdirSync(nested(n));
    })();
  `;

  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    env: bunEnv,
    cwd: String(dir),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

  expect(stderr).toBe("");
  expect(stdout.trim().split("\n")).toEqual([
    "ENAMETOOLONG",
    "ENAMETOOLONG",
    "ENAMETOOLONG lstat",
    "ENAMETOOLONG realpath",
    "ENAMETOOLONG realpath",
  ]);
  expect(exitCode).toBe(0);
});

it("fs.writeFile (callback) keeps the source buffer attached while the write is in flight", async () => {
  using dir = tempDir("fs-writefile-cb-pin", {});
  const file = join(String(dir), "out.bin");
  const buf = new Uint8Array(new ArrayBuffer(8)).fill(0x46);
  const { promise, resolve, reject } = Promise.withResolvers();
  fs.writeFile(file, buf, err => (err ? reject(err) : resolve(null)));

  // The native write runs on the thread pool and reads the source bytes
  // through a raw pointer; the backing store must not be detachable out
  // from under it while the write is pending.
  buf.buffer.transfer();
  expect(buf.buffer.detached).toBe(false);

  await promise;

  // Released once the write completes.
  buf.buffer.transfer();
  expect(buf.buffer.detached).toBe(true);

  expect(readFileSync(file, "latin1")).toBe("FFFFFFFF");
});

it("fs.promises.readdir({ recursive: true }) is done with a buffer path argument when it returns", async () => {
  using dir = tempDir("fs-readdir-path-unpinned", { "a/b.txt": "" });
  const path = new TextEncoder().encode(String(dir)).slice();
  const promise = fs.promises.readdir(path as any, { recursive: true });
  new Uint8Array(path.buffer.transfer()).fill(0);
  expect(path.buffer.detached).toBe(true);
  expect((await promise).sort()).toEqual(["a", join("a", "b.txt")]);
});

it("fs.promises.writeFile writes to a buffer path that is transferred while options are read", async () => {
  using dir = tempDir("fs-writefile-path-pin", {});
  const file = join(String(dir), "out.txt");
  const pathBytes = new TextEncoder().encode(file);
  // Standalone ArrayBuffer (not the shared Buffer pool) so detaching it would
  // only affect this path argument.
  const pathBuf = new Uint8Array(new ArrayBuffer(pathBytes.byteLength));
  pathBuf.set(pathBytes);

  let detachedDuringOptions: boolean | undefined;
  await fs.promises.writeFile(pathBuf as any, "hello world", {
    get flag() {
      new Uint8Array(pathBuf.buffer.transfer()).fill(0);
      detachedDuringOptions = pathBuf.buffer.detached;
      return "w";
    },
  });

  expect(detachedDuringOptions).toBe(true);
  expect(readFileSync(file, "utf8")).toBe("hello world");
});

describe("fs.close on stdio descriptors", () => {
  it.skipIf(isWindows)("closeSync(2) actually closes fd 2 and allows redirect", async () => {
    using dir = tempDir("fs-close-stdio", {
      "redirect-fixture.mjs": `
        import fs from "node:fs";
        fs.writeSync(2, "PRE.");
        fs.closeSync(2);
        const fd = fs.openSync(process.argv[2], "w");
        // On POSIX, open() returns the lowest free descriptor. fd 2 was just
        // closed, so reopening must hand it back.
        process.stdout.write(String(fd));
        fs.writeSync(2, "POST.");
      `,
    });
    const redirected = path.join(String(dir), "redirected.txt");
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "redirect-fixture.mjs"), redirected],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stdout).toBe("2");
    // Writes after the reopen land in the new file; the original stderr pipe
    // only keeps the byte written before the close.
    expect(stderr).toBe("PRE.");
    expect(readFileSync(redirected, "utf8")).toBe("POST.");
    expect(exitCode).toBe(0);
  });

  // On Windows, close is a no-op for fd <= 2 (as in Node), so the
  // descriptor is never really closed and the second close cannot raise EBADF.
  it.skipIf(isWindows)("closeSync throws EBADF on a double close of fd 2", async () => {
    using dir = tempDir("fs-close-stdio-dbl", {
      "double-close-fixture.mjs": `
        import fs from "node:fs";
        fs.closeSync(2);
        try {
          fs.closeSync(2);
          console.log("no-throw");
        } catch (e) {
          console.log(e.code);
        }
      `,
    });
    await using proc = Bun.spawn({
      cmd: [bunExe(), path.join(String(dir), "double-close-fixture.mjs")],
      env: bunEnv,
      stderr: "pipe",
      stdout: "pipe",
    });
    const [stdout, , exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect(stdout.trim()).toBe("EBADF");
    expect(exitCode).toBe(0);
  });
});

// A throw inside a node-style async callback must surface as an
// uncaughtException, as in node, where these callbacks run off the libuv
// request completion rather than from a promise reaction.
describe("a throw from a node-style callback is an uncaughtException", () => {
  const dir = tempDirWithFiles("callback-throw-uncaught", { "file.txt": "hello" });
  const file = JSON.stringify(join(dir, "file.txt"));
  const dirLit = JSON.stringify(dir);

  async function runScript(source: string) {
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", source], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    // Drain stderr too so a noisy child can't fill the pipe and deadlock.
    const [stdout, , exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { stdout: stdout.trim(), exitCode };
  }

  const cases: Array<[string, string]> = [
    ["fs.exists", `require("fs").exists("/definitely/not/here", () => { throw new Error("boom"); })`],
    ["fs.stat", `require("fs").stat("/definitely/not/here", () => { throw new Error("boom"); })`],
    ["fs.stat (success)", `require("fs").stat(${file}, () => { throw new Error("boom"); })`],
    ["fs.readFile", `require("fs").readFile(${file}, () => { throw new Error("boom"); })`],
    ["fs.readdir", `require("fs").readdir(${dirLit}, () => { throw new Error("boom"); })`],
    ["fs.open", `require("fs").open("/definitely/not/here", "r", () => { throw new Error("boom"); })`],
    ["fs.access", `require("fs").access(${file}, () => { throw new Error("boom"); })`],
    ["fs.realpath", `require("fs").realpath(${file}, () => { throw new Error("boom"); })`],
    [
      "fs.close",
      `const fs = require("fs"); fs.open(${file}, "r", (e, fd) => fs.close(fd, () => { throw new Error("boom"); }))`,
    ],
    [
      "fs.read",
      `const fs = require("fs"); fs.open(${file}, "r", (e, fd) => fs.read(fd, Buffer.alloc(4), 0, 4, 0, () => { throw new Error("boom"); }))`,
    ],
    // Both symlink overloads: the 4-argument form takes a different path.
    ["fs.symlink (3-arg)", `require("fs").symlink(${file}, ${dirLit} + "/l3", () => { throw new Error("boom"); })`],
    [
      "fs.symlink (4-arg)",
      `require("fs").symlink(${file}, ${dirLit} + "/l4", "file", () => { throw new Error("boom"); })`,
    ],
    ["dns.lookup", `require("dns").lookup("localhost", () => { throw new Error("boom"); })`],
    ["dns.reverse", `require("dns").reverse("127.0.0.1", () => { throw new Error("boom"); })`],
    ["crypto.pbkdf2", `require("crypto").pbkdf2("pw", "salt", 10, 16, "sha256", () => { throw new Error("boom"); })`],
  ];

  it.each(cases)("%s", async (_name, snippet) => {
    const { stdout, exitCode } = await runScript(`
      process.on("uncaughtException", e => { console.log("UNCAUGHT:" + e.message); process.exit(0); });
      process.on("unhandledRejection", e => { console.log("REJECTED:" + (e && e.message)); process.exit(0); });
      setTimeout(() => { console.log("NOTHING"); process.exit(0); }, 5000);
      ${snippet};
    `);
    expect(stdout).toBe("UNCAUGHT:boom");
    expect(exitCode).toBe(0);
  });

  it("keeps a non-throwing callback in the same place in the event loop", async () => {
    const { stdout, exitCode } = await runScript(`
      const fs = require("fs");
      const log = [];
      fs.stat(${file}, (err, st) => {
        log.push("fs-cb:" + (err === null) + ":" + st.isFile());
        setTimeout(() => log.push("setTimeout"), 1);
        setImmediate(() => log.push("setImmediate"));
        process.nextTick(() => log.push("tick-from-fs-cb"));
        // The timer is due now, so it would come first if this callback ran among the immediates.
        Bun.sleepSync(5);
      });
      process.on("exit", () => console.log(log.join(",")));
    `);
    expect(stdout).toBe("fs-cb:true:true,tick-from-fs-cb,setImmediate,setTimeout");
    expect(exitCode).toBe(0);
  });

  it("is transparent to fs.Dir callbacks", async () => {
    const { stdout, exitCode } = await runScript(`
      const odir = require("fs").mkdtempSync(require("os").tmpdir() + "/cb-throw-opendir-");
      require("fs").writeFileSync(odir + "/file.txt", "x");
      require("fs").opendir(odir, (err, dir) => {
        if (err) throw err;
        dir.read((e, ent) => {
          console.log(ent && ent.name);
          dir.close(() => console.log("closed"));
        });
      });
    `);
    expect(stdout.split("\n")).toEqual(["file.txt", "closed"]);
    expect(exitCode).toBe(0);
  });

  it("leaves a non-callable symlink callback as an ignored handler, like node", async () => {
    const { stdout, exitCode } = await runScript(`
      require("fs").symlink(${file}, ${dirLit} + "/lnc", "file", "notafunc");
      setTimeout(() => console.log("quiet"), 50);
    `);
    expect(stdout).toBe("quiet");
    expect(exitCode).toBe(0);
  });
});

// Node calls an fs callback from the event loop, then runs the process.nextTick
// queue, then the microtasks.
describe("a process.nextTick queued by an fs callback runs before a microtask it queues", () => {
  type Start = (dir: string, callback: () => void) => void;

  // The first process.nextTick() of a process runs right after the microtask
  // that queued it, which hides a callback that runs inside a microtask.
  function tickQueueExists() {
    return new Promise<void>(resolve => process.nextTick(resolve));
  }

  function withFd(name: string, flags: string, start: (fd: number, callback: () => void) => void): Start {
    return (dir, callback) => {
      const fd = openSync(join(dir, name), flags);
      start(fd, () => {
        closeSync(fd);
        callback();
      });
    };
  }

  const cases: Array<[string, Start]> = [
    ["access", (dir, cb) => fs.access(join(dir, "file.txt"), cb)],
    ["appendFile", (dir, cb) => fs.appendFile(join(dir, "file.txt"), "x", cb)],
    ["chmod", (dir, cb) => fs.chmod(join(dir, "file.txt"), 0o644, cb)],
    ["close", (dir, cb) => fs.close(openSync(join(dir, "file.txt"), "r"), cb)],
    ["copyFile", (dir, cb) => fs.copyFile(join(dir, "file.txt"), join(dir, "copy.txt"), cb)],
    ["cp", (dir, cb) => fs.cp(join(dir, "file.txt"), join(dir, "cp.txt"), cb)],
    ["exists", (dir, cb) => fs.exists(join(dir, "file.txt"), cb)],
    ["exists (missing)", (dir, cb) => fs.exists(join(dir, "missing"), cb)],
    ["fdatasync", withFd("file.txt", "r+", (fd, cb) => fs.fdatasync(fd, cb))],
    ["fstat", withFd("file.txt", "r", (fd, cb) => fs.fstat(fd, cb))],
    ["fsync", withFd("file.txt", "r+", (fd, cb) => fs.fsync(fd, cb))],
    ["ftruncate", withFd("file.txt", "r+", (fd, cb) => fs.ftruncate(fd, 1, cb))],
    ["futimes", withFd("file.txt", "r+", (fd, cb) => fs.futimes(fd, 1, 1, cb))],
    ["lstat", (dir, cb) => fs.lstat(join(dir, "file.txt"), cb)],
    ["lutimes", (dir, cb) => fs.lutimes(join(dir, "file.txt"), 1, 1, cb)],
    ["mkdir", (dir, cb) => fs.mkdir(join(dir, "a", "b"), { recursive: true }, cb)],
    ["mkdtemp", (dir, cb) => fs.mkdtemp(join(dir, "tmp-"), cb)],
    [
      "open",
      (dir, cb) =>
        fs.open(join(dir, "file.txt"), "r", (err, fd) => {
          closeSync(fd);
          cb();
        }),
    ],
    ["read", withFd("file.txt", "r", (fd, cb) => fs.read(fd, Buffer.alloc(4), 0, 4, 0, cb))],
    ["readv", withFd("file.txt", "r", (fd, cb) => fs.readv(fd, [Buffer.alloc(4)], 0, cb))],
    ["readdir", (dir, cb) => fs.readdir(dir, cb)],
    ["readdir (recursive)", (dir, cb) => fs.readdir(dir, { recursive: true }, cb)],
    ["readFile", (dir, cb) => fs.readFile(join(dir, "file.txt"), cb)],
    ["realpath", (dir, cb) => fs.realpath(join(dir, "file.txt"), cb)],
    ["realpath.native", (dir, cb) => fs.realpath.native(join(dir, "file.txt"), cb)],
    ["rename", (dir, cb) => fs.rename(join(dir, "file.txt"), join(dir, "renamed.txt"), cb)],
    ["rm", (dir, cb) => fs.rm(join(dir, "file.txt"), cb)],
    ["rmdir", (dir, cb) => fs.rmdir(join(dir, "empty"), cb)],
    ["stat", (dir, cb) => fs.stat(join(dir, "file.txt"), cb)],
    ["stat (missing)", (dir, cb) => fs.stat(join(dir, "missing"), cb)],
    ["statfs", (dir, cb) => fs.statfs(dir, cb)],
    ["truncate", (dir, cb) => fs.truncate(join(dir, "file.txt"), 1, cb)],
    ["unlink", (dir, cb) => fs.unlink(join(dir, "file.txt"), cb)],
    ["utimes", (dir, cb) => fs.utimes(join(dir, "file.txt"), 1, 1, cb)],
    ["write", withFd("file.txt", "r+", (fd, cb) => fs.write(fd, Buffer.from("x"), 0, 1, 0, cb))],
    ["write (string)", withFd("file.txt", "r+", (fd, cb) => fs.write(fd, "x", 0, "utf8", cb))],
    ["writev", withFd("file.txt", "r+", (fd, cb) => fs.writev(fd, [Buffer.from("x")], 0, cb))],
    ["writeFile", (dir, cb) => fs.writeFile(join(dir, "written.txt"), "x", cb)],
    [
      "Dir.read",
      (dir, cb) => {
        const handle = fs.opendirSync(dir);
        handle.read(() => {
          cb();
          handle.close(() => {});
        });
      },
    ],
    ["Dir.close", (dir, cb) => fs.opendirSync(dir).close(cb)],
  ];
  if (!isWindows) {
    cases.push(
      ["link", (dir, cb) => fs.link(join(dir, "file.txt"), join(dir, "hardlink"), cb)],
      ["readlink", (dir, cb) => fs.readlink(join(dir, "symlink"), cb)],
      ["symlink", (dir, cb) => fs.symlink(join(dir, "file.txt"), join(dir, "symlink-2"), cb)],
    );
  }

  it.each(cases)("%s", async (_name, start) => {
    using dir = tempDir("fs-callback-order", { "file.txt": "hello", "empty": {} });
    if (!isWindows) symlinkSync(join(String(dir), "file.txt"), join(String(dir), "symlink"));
    await tickQueueExists();

    const { promise, resolve } = Promise.withResolvers<string[]>();
    const order: string[] = [];
    const step = (name: string) => () => {
      order.push(name);
      if (order.length === 3) resolve(order);
    };
    start(String(dir), () => {
      step("callback")();
      process.nextTick(step("nextTick"));
      queueMicrotask(step("microtask"));
    });

    expect(await promise).toEqual(["callback", "nextTick", "microtask"]);
  });

  it("and both run before the callback of the next operation", async () => {
    using dir = tempDir("fs-callback-order", { "file.txt": "hello" });
    await tickQueueExists();

    const { promise, resolve } = Promise.withResolvers<string[]>();
    const order: string[] = [];
    let callbacks = 0;
    for (let i = 0; i < 3; i++) {
      fs.stat(join(String(dir), "file.txt"), () => {
        const n = callbacks++;
        order.push(`callback ${n}`);
        process.nextTick(() => order.push(`nextTick ${n}`));
        queueMicrotask(() => {
          order.push(`microtask ${n}`);
          if (n === 2) resolve(order);
        });
      });
    }

    expect(await promise).toEqual([
      "callback 0",
      "nextTick 0",
      "microtask 0",
      "callback 1",
      "nextTick 1",
      "microtask 1",
      "callback 2",
      "nextTick 2",
      "microtask 2",
    ]);
  });

  // In a subprocess: the replacement must not reach the other tests, and a held
  // callback ends the process with no output instead of a hang.
  it("while user code has replaced process.nextTick", async () => {
    using dir = tempDir("fs-callback-order", { "file.txt": "hello" });
    const script = `
      const fs = require("fs");
      const realNextTick = process.nextTick;
      const order = [];
      process.on("exit", () => console.log(order.join(" ")));
      // The tick queue exists before the operation starts.
      realNextTick(() => {
        // What a fake-timer library does: hold the job until the fake clock runs.
        process.nextTick = () => {};
        fs.stat(${JSON.stringify(join(String(dir), "file.txt"))}, () => {
          order.push("callback");
          realNextTick(() => order.push("nextTick"));
          queueMicrotask(() => order.push("microtask"));
        });
      });
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("callback nextTick microtask");
    expect(exitCode).toBe(0);
  });

  // These APIs are promise chains in JS and reach their callback through process.nextTick.
  it("while user code has replaced process.nextTick, for the APIs that are promise chains", async () => {
    using dir = tempDir("fs-callback-order", {
      "file.txt": "hello",
      "rm.txt": "x",
      "list/f0": "",
      "list/f1": "",
    });
    const script = `
      const fs = require("fs");
      const path = require("path");
      const dir = ${JSON.stringify(String(dir))};
      const ran = [];
      process.on("exit", () => console.log(ran.sort().join(" ")));
      const list = path.join(dir, "list");
      const buffered = fs.opendirSync(list);
      buffered.readSync();
      // What a fake-timer library does: hold the job until the fake clock runs.
      process.nextTick = () => {};
      fs.cp(path.join(dir, "file.txt"), path.join(dir, "cp.txt"), () => ran.push("cp"));
      fs.rm(path.join(dir, "rm.txt"), () => ran.push("rm"));
      fs.opendir(list, (err, handle) => (handle.closeSync(), ran.push("opendir")));
      const first = fs.opendirSync(list);
      first.read(() => (first.closeSync(), ran.push("Dir.read")));
      buffered.read(() => (buffered.closeSync(), ran.push("Dir.read(buffered)")));
      fs.opendirSync(list).close(() => ran.push("Dir.close"));
      fs.glob("*.txt", { cwd: dir }, () => ran.push("glob"));
    `;
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);

    expect(stderr).toBe("");
    expect(stdout.trim()).toBe("Dir.close Dir.read Dir.read(buffered) cp glob opendir rm");
    expect(exitCode).toBe(0);
  });
});

// The operation pins the buffer while it runs. Node can transfer it from the callback.
describe("the buffer of a finished operation can be transferred from its callback", () => {
  type Start = (fd: number, view: Uint8Array, callback: () => void) => void;
  const cases: Array<[string, Start]> = [
    ["read", (fd, view, cb) => fs.read(fd, view, 0, view.byteLength, 0, cb)],
    ["readv", (fd, view, cb) => fs.readv(fd, [view], 0, cb)],
    ["write", (fd, view, cb) => fs.write(fd, view, 0, view.byteLength, 0, cb)],
    ["writev", (fd, view, cb) => fs.writev(fd, [view], 0, cb)],
  ];

  it.each(cases)("%s", async (_name, start) => {
    using dir = tempDir("fs-callback-transfer", { "file.txt": "hello world" });
    const fd = openSync(join(String(dir), "file.txt"), "r+");
    try {
      const buffer = new ArrayBuffer(8);
      const { promise, resolve } = Promise.withResolvers<{ source: number; moved: number }>();
      start(fd, new Uint8Array(buffer), () => {
        const moved = structuredClone(buffer, { transfer: [buffer] });
        resolve({ source: buffer.byteLength, moved: moved.byteLength });
      });
      expect(await promise).toEqual({ source: 0, moved: 8 });
    } finally {
      closeSync(fd);
    }
  });
});

describe("fs.Utf8Stream", () => {
  // A write started from the reopen 'ready' listener is still in flight when the
  // reopen path announces 'drain'; the write's own completion is what must emit it.
  it("does not emit 'drain' after reopen while a write started in 'ready' is in flight", async () => {
    using dir = tempDir("utf8stream-reopen-drain", {});
    const dest = path.join(String(dir), "out.log");

    let heldWrite: (() => void) | undefined;
    let holdWrites = false;
    const stream = new fs.Utf8Stream({
      dest,
      sync: false,
      fs: {
        write(...args: any[]) {
          if (!holdWrites) return (fs.write as any)(...args);
          const cb = args.pop();
          heldWrite = () => (fs.write as any)(...args, cb);
        },
      },
    });

    const { promise: done, resolve, reject } = Promise.withResolvers<void>();
    stream.on("error", reject);
    stream.write("before reopen\n");
    stream.once("drain", () => {
      (stream as any).reopen();
      stream.once("ready", () => {
        holdWrites = true;
        stream.write("after reopen\n");
        expect(stream.writing).toBe(true);

        let drainedWhileHeld = false;
        const onEarlyDrain = () => (drainedWhileHeld = true);
        stream.on("drain", onEarlyDrain);
        // The reopen path schedules its 'drain' with process.nextTick; give it
        // (and anything queued behind it) a full turn to fire.
        setImmediate(() => {
          stream.off("drain", onEarlyDrain);
          try {
            expect(drainedWhileHeld).toBe(false);
            expect(heldWrite).toBeFunction();
          } catch (e) {
            return reject(e);
          }
          stream.once("drain", () => {
            try {
              expect(fs.readFileSync(dest, "utf8")).toBe("before reopen\nafter reopen\n");
            } catch (e) {
              return reject(e);
            }
            stream.once("close", resolve);
            stream.end();
          });
          holdWrites = false;
          heldWrite!();
        });
      });
    });
    await done;
  });

  const textOf = (data: string | NodeJS.ArrayBufferView) =>
    typeof data === "string" ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString();

  // node:fs, with each write, fsync and close that the stream makes appended to `calls`.
  const recordingFs = (calls: string[]) => ({
    write(fd: number, data: string | NodeJS.ArrayBufferView, ...rest: any[]) {
      calls.push(`write ${JSON.stringify(textOf(data))}`);
      return (fs.write as any)(fd, data, ...rest);
    },
    fsync(fd: number, callback: (err: Error | null) => void) {
      calls.push("fsync");
      return fs.fsync(fd, callback);
    },
    close(fd: number, callback: (err: Error | null) => void) {
      calls.push("close");
      return fs.close(fd, callback);
    },
  });

  // An fs.write that puts the data in the file at once and keeps the stream's
  // callback, so the stream has a write in flight until finish() is called.
  function heldWrite() {
    const held = {
      writes: [] as string[],
      finish: () => {},
      write(fd: number, data: string | NodeJS.ArrayBufferView, ...rest: any[]) {
        const callback = rest.pop();
        held.writes.push(textOf(data));
        const written = writeSync(fd, data as string);
        held.finish = () => callback(null, written);
      },
    };
    return held;
  }

  describe.each(["utf8", "buffer"] as const)("contentMode %s", contentMode => {
    const chunk = (text: string) => (contentMode === "buffer" ? Buffer.from(text) : text);

    it.concurrent.each([0, 10])(
      "write(), flush(cb), end() before 'ready' with minLength %d: one write, the callback, then the close",
      async minLength => {
        using dir = tempDir("utf8stream-flush-end", {});
        const dest = path.join(String(dir), "out.log");
        const calls: string[] = [];
        using stream = new fs.Utf8Stream({ dest, minLength, contentMode, fs: recordingFs(calls) });
        stream.write(chunk("abc"));
        stream.flush(err => calls.push(`flush callback ${err ?? "ok"}`));
        stream.end();
        await once(stream, "close");
        expect(calls).toEqual([`write "abc"`, "fsync", "flush callback ok", "fsync", "close"]);
        expect(readFileSync(dest, "utf8")).toBe("abc");
      },
    );

    it.concurrent("flush(cb) with a write in flight: the callback comes after that write", async () => {
      using dir = tempDir("utf8stream-flush-in-flight", {});
      const dest = path.join(String(dir), "out.log");
      const held = heldWrite();
      const calls: string[] = [];
      using stream = new fs.Utf8Stream({ dest, contentMode, fs: { write: held.write } });
      await once(stream, "ready");
      const { promise: flushed, resolve, reject } = Promise.withResolvers<void>();
      stream.on("error", reject);
      stream.write(chunk("abc"));
      stream.flush(err => {
        calls.push(`flush callback ${err ?? "ok"}`);
        resolve();
      });
      calls.push("flush() returned");
      held.finish();
      await flushed;
      expect(calls).toEqual(["flush() returned", "flush callback ok"]);
      expect(held.writes).toEqual(["abc"]);
      stream.end();
      await once(stream, "close");
    });

    it.concurrent(
      "destroy() with a write in flight: when that write completes in full, no other write starts",
      async () => {
        using dir = tempDir("utf8stream-destroy-in-flight", {});
        const dest = path.join(String(dir), "out.log");
        const held = heldWrite();
        using stream = new fs.Utf8Stream({ dest, contentMode, fs: { write: held.write } });
        await once(stream, "ready");
        stream.write(chunk("a"));
        stream.write(chunk("b"));
        stream.destroy();
        held.finish();
        await once(stream, "close");
        expect({ writes: held.writes, writing: stream.writing }).toEqual({ writes: ["a"], writing: false });
        expect(readFileSync(dest, "utf8")).toBe("a");
      },
    );
  });

  it.concurrent("sync: 'drain' comes to a listener added after a write that found no listener", async () => {
    using dir = tempDir("utf8stream-sync-drain", {});
    using stream = new fs.Utf8Stream({ dest: path.join(String(dir), "out.log"), sync: true });
    stream.write("a");
    // The 'drain' of the first write runs in this turn and finds no listener.
    await new Promise(resolve => setImmediate(resolve));
    stream.write("b");
    const onDrain = mock();
    stream.once("drain", onDrain);
    await new Promise(resolve => setImmediate(resolve));
    expect(onDrain).toHaveBeenCalledTimes(1);
  });

  // fs.fsync() fails on a pipe and on the null device. flush(cb) reports no error for that.
  describe.if(isPosix)("flush(cb) on an fd that cannot be synced", () => {
    it.concurrent.each(["pipe", "ignore"] as const)("stdout: %s", async stdout => {
      const script = `
        const fs = require("node:fs");
        const stream = new fs.Utf8Stream({ fd: 1, minLength: 4096 });
        stream.write("hello\\n");
        stream.flush(err => fs.writeSync(2, "flush: " + (err ? err.code : "ok")));
      `;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, stdout, stderr: "pipe" });
      const [out, err, exitCode] = await Promise.all([proc.stdout?.text() ?? "", proc.stderr.text(), proc.exited]);
      expect({ stdout: out, stderr: err, exitCode }).toEqual({
        stdout: stdout === "pipe" ? "hello\n" : "",
        stderr: "flush: ok",
        exitCode: 0,
      });
    });
  });

  // The rows and their traces are in the fixture. The traces are those of Node.js v26.12.1.
  it.concurrent.each(Object.entries(utf8StreamCallOrders))("call order: %s", async (_name, row) => {
    expect(await traceOf(row)).toEqual(row.expected);
  });

  it.concurrent("periodicFlush writes what is below minLength", async () => {
    using dir = tempDir("utf8stream-periodic-flush", {
      "periodic-flush-fixture.mjs": `
        import { once } from "node:events";
        import fs from "node:fs";
        // The stream's interval is unref'd. This handle keeps the process alive until both streams have written.
        const keepAlive = setInterval(() => {}, 1000);
        async function written(contentMode) {
          const dest = contentMode + ".log";
          const stream = new fs.Utf8Stream({ dest, contentMode, minLength: 100, periodicFlush: 10 });
          stream.write(contentMode === "buffer" ? Buffer.from("abc") : "abc");
          await once(stream, "write");
          const text = fs.readFileSync(dest, "utf8");
          stream.destroy();
          return text;
        }
        Promise.all([written("utf8"), written("buffer")]).then(([utf8, buffer]) => {
          clearInterval(keepAlive);
          console.log(JSON.stringify({ utf8, buffer }));
        });
      `,
    });
    expect(await bunRun(join(String(dir), "periodic-flush-fixture.mjs"))).toSpawn(`{"utf8":"abc","buffer":"abc"}`);
  });

  // https://github.com/oven-sh/bun/issues/45719
  it.concurrent("end() writes every queued non-ASCII chunk", async () => {
    using dir = tempDir("utf8stream-non-ascii-end", {});
    const dest = path.join(String(dir), "out.log");
    using stream = new fs.Utf8Stream({ dest, sync: false, minLength: 0 });
    // 1000 times "€😀": 3000 UTF-16 code units in 7000 bytes.
    const text = Buffer.alloc(7000, "€😀").toString();
    for (let i = 0; i < 50; i++) stream.write(text);
    stream.end();
    await once(stream, "close");
    const written = readFileSync(dest, "utf8");
    expect(written.length).toBe(150_000);
    expect(written === Buffer.alloc(350_000, "€😀").toString()).toBe(true);
  });

  it.concurrent("sync: end() writes every queued non-ASCII chunk", async () => {
    using dir = tempDir("utf8stream-non-ascii-sync", {});
    const dest = path.join(String(dir), "out.log");
    // minLength holds the first chunk back. maxWrite gives each chunk its own queue entry.
    using stream = new fs.Utf8Stream({ dest, sync: true, minLength: 4, maxWrite: 5 });
    stream.write("€€€");
    stream.write("€€€");
    stream.write("€€€");
    stream.end();
    await once(stream, "close");
    expect(readFileSync(dest, "utf8")).toBe("€€€€€€€€€");
  });

  it.concurrent("contentMode buffer writes every chunk, and the bytes of a view that is not a Buffer", async () => {
    using dir = tempDir("utf8stream-buffer-views", {});
    const dest = path.join(String(dir), "out.log");
    using stream = new fs.Utf8Stream({ dest, contentMode: "buffer" });
    stream.write(Buffer.from("ab"));
    stream.write(new Uint8Array([0x63]));
    stream.write(new DataView(new Uint8Array([0x64]).buffer));
    stream.write(new Uint16Array(new Uint8Array([0x65, 0x66]).buffer));
    expect(() => stream.write("gh" as any)).toThrow(
      expect.objectContaining({
        code: "ERR_INVALID_ARG_TYPE",
        message: `The "data" argument must be an instance of Buffer, TypedArray, or DataView. Received type string ('gh')`,
      }),
    );
    stream.end();
    await once(stream, "close");
    expect(readFileSync(dest, "utf8")).toBe("abcdef");
  });
});

describe.if(isPosix)("fs.read into a view over a WebAssembly.Memory that grows during the read", () => {
  // The fifo is empty, so the pool thread waits in read(2) until the memory has grown.
  async function run(view: string, env: Record<string, string>, result = "view") {
    using dir = tempDir("fs-read-wasm-grow", {
      "run.mjs": `
        import fs from "node:fs";
        const fd = fs.openSync(process.argv[2], fs.constants.O_RDWR);
        const mem = new WebAssembly.Memory({ initial: 1, maximum: 4 });
        const view = new Uint8Array(${view});
        view.fill(0x2e);
        const { promise, resolve } = Promise.withResolvers();
        fs.read(fd, view, 64, 4096, null, (err, bytesRead) => resolve({ err, bytesRead }));
        mem.grow(1);
        fs.writeSync(fd, Buffer.alloc(100, 0x41));
        const { err, bytesRead } = await promise;
        const result = ${result};
        const bytes = result.byteLength ? Buffer.from(result).subarray(0, 65536) : Buffer.alloc(0);
        console.log(JSON.stringify({
          err: err?.code ?? null,
          bytesRead,
          first: bytes.indexOf(0x41),
          count: bytes.filter(b => b === 0x41).length,
          untouched: bytes.filter(b => b === 0x2e).length,
        }));
        fs.closeSync(fd);
      `,
    });
    const fifo = join(String(dir), "fifo");
    mkfifo(fifo, 0o666);
    await using proc = Bun.spawn({
      cmd: [bunExe(), "run.mjs", fifo],
      // Without fast memory, grow() moves the block and frees the old one.
      env: { ...bunEnv, BUN_JSC_useWasmFastMemory: "0", ...env },
      cwd: String(dir),
      stderr: "inherit",
    });
    const [stdout, exitCode] = await Promise.all([proc.stdout.text(), proc.exited]);
    return { stdout: JSON.parse(stdout), exitCode };
  }

  it.concurrent("writes the bytes into a view that tracks the memory", async () => {
    expect(await run("mem.toResizableBuffer()", {})).toEqual({
      stdout: { err: null, bytesRead: 100, first: 64, count: 100, untouched: 65436 },
      exitCode: 0,
    });
  });

  it.concurrent("doesn't read into a detached view's freed block", async () => {
    // Without the Gigacage, the freed block is unmapped and read(2) into it fails with EFAULT.
    expect(await run("mem.buffer", { Malloc: "1" })).toEqual({
      stdout: { err: null, bytesRead: 100, first: -1, count: 0, untouched: 0 },
      exitCode: 0,
    });
  });

  it.concurrent.each(["0", "1"])("writes the bytes into the grown memory, useWasmFastMemory=%s", async fastMemory => {
    const env = { BUN_JSC_useWasmFastMemory: fastMemory };
    expect(await run("mem.buffer, 16, 8192", env, "new Uint8Array(mem.buffer)")).toEqual({
      stdout: { err: null, bytesRead: 100, first: 80, count: 100, untouched: 8092 },
      exitCode: 0,
    });
  });
});

describe("module init", () => {
  it("fs.promises is a lazy getter that resolves to node:fs/promises", () => {
    const desc = Object.getOwnPropertyDescriptor(fs, "promises")!;
    expect(typeof desc.get).toBe("function");
    expect(desc.enumerable).toBe(true);
    expect(fs.promises).toBe(_promises);
  });

  it("every exported function keeps its own name", () => {
    // FileReadStream/FileWriteStream are aliases of ReadStream/WriteStream, as in Node.
    const mismatched = Object.keys(fs).filter(
      k => !k.startsWith("File") && typeof fs[k] === "function" && fs[k].name !== k,
    );
    expect(mismatched).toStrictEqual([]);
  });
});

// Expected values match Node.js on NTFS.
describe.skipIf(!isWindows)("Node.js compatibility on Windows", () => {
  const { O_RDONLY, O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND, O_EXCL } = fs.constants;
  const UV_FS_O = {
    RANDOM: 0x10,
    SEQUENTIAL: 0x20,
    TEMPORARY: 0x40,
    SHORT_LIVED: 0x1000,
    DSYNC: 0x4000000,
    SYNC: 0x8000000,
    EXLOCK: 0x10000000,
    FILEMAP: 0x20000000,
  };
  const formatError = (error: any) => `${error.code} ${error.errno} ${error.syscall}`;
  function attempt<T>(fn: () => T): T | string {
    try {
      return fn() ?? "ok";
    } catch (error) {
      return formatError(error);
    }
  }
  function withFd<T>(path: string, flags: string | number, fn: (fd: number) => T): T {
    const fd = fs.openSync(path, flags);
    try {
      return fn(fd);
    } finally {
      fs.closeSync(fd);
    }
  }
  const formatMode = (stats: fs.Stats) => stats.mode.toString(8);
  const tryFchmod = (fd: number, newMode: number) =>
    attempt(() => {
      fs.fchmodSync(fd, newMode);
      return formatMode(fs.fstatSync(fd));
    });
  /** Runs each row in a new directory with a file `f` ("abc"), an empty directory `d` and a file `full/x`. */
  function defineTests(
    rows: [string, (tmpPath: (name: string) => string) => unknown, unknown][],
    test: Pick<typeof it, "each"> = it,
  ) {
    test.each(rows)("%s", async (_, fn, expected) => {
      using dir = tempDir("fs-windows", { "f": "abc", "d": {}, "full/x": "x" });
      const result = await Promise.try(fn, (name: string) => join(String(dir), name)).catch(formatError);
      expect(result ?? "ok").toEqual(expected);
    });
  }

  describe.each([
    [
      "sync",
      async (path: string, flags: string | number) => {
        const fd = fs.openSync(path, flags);
        return {
          read: async (buffer: Buffer, position: number | null) => fs.readSync(fd, buffer, 0, buffer.length, position),
          write: async (buffer: Buffer, position: number | null) =>
            fs.writeSync(fd, buffer, 0, buffer.length, position),
          [Symbol.asyncDispose]: async () => fs.closeSync(fd),
        };
      },
    ],
    [
      "promises",
      async (path: string, flags: string | number) => {
        const handle = await fs.promises.open(path, flags);
        return {
          read: async (buffer: Buffer, position: number | null) =>
            (await handle.read(buffer, 0, buffer.length, position)).bytesRead,
          write: async (buffer: Buffer, position: number | null) =>
            (await handle.write(buffer, 0, buffer.length, position)).bytesWritten,
          [Symbol.asyncDispose]: () => handle.close(),
        };
      },
    ],
  ])("open, read and write (%s)", (_, open) => {
    const catchErrorCode = (promise: Promise<unknown>) => promise.catch(error => error.code);
    const stringFlags = ["r", "rs", "r+", "rs+", "w", "wx", "w+", "wx+", "a", "ax", "as", "a+", "ax+", "as+"];
    /** Returns the open error code, or the results of writing "X" and reading at 0, then the file contents. */
    async function probeFlags(path: string, flags: string | number) {
      let results;
      try {
        await using file = await open(path, flags);
        results = [
          await catchErrorCode(file.write(Buffer.from("X"), null)),
          await catchErrorCode(file.read(Buffer.alloc(8), 0)),
        ];
      } catch (error: any) {
        return error.code;
      }
      return [...results, ...(fs.statSync(path).isFile() ? [fs.readFileSync(path, "utf8")] : [])].join(" ");
    }
    const probeStringFlags = async (getPath: (i: number) => string) =>
      Object.fromEntries(
        await Promise.all(stringFlags.map(async (flag, i) => [flag, await probeFlags(getPath(i), flag)])),
      );

    it("string flags on a missing file", async () => {
      using dir = tempDir("fs-open-flags", {});
      expect(await probeStringFlags(i => join(String(dir), `${i}`))).toEqual({
        "r": "ENOENT",
        "rs": "ENOENT",
        "r+": "ENOENT",
        "rs+": "ENOENT",
        "w": "1 EBADF X",
        "wx": "1 EBADF X",
        "w+": "1 1 X",
        "wx+": "1 1 X",
        "a": "1 EBADF X",
        "ax": "1 EBADF X",
        "as": "1 EBADF X",
        "a+": "1 1 X",
        "ax+": "1 1 X",
        "as+": "1 1 X",
      });
    });

    it("string flags on an existing file", async () => {
      using dir = tempDir("fs-open-flags", Object.fromEntries(stringFlags.map((_, i) => [`${i}`, "abc"])));
      expect(await probeStringFlags(i => join(String(dir), `${i}`))).toEqual({
        "r": "EBADF 3 abc",
        "rs": "EBADF 3 abc",
        "r+": "1 3 Xbc",
        "rs+": "1 3 Xbc",
        "w": "1 EBADF X",
        "wx": "EEXIST",
        "w+": "1 1 X",
        "wx+": "EEXIST",
        "a": "1 EBADF abcX",
        "ax": "EEXIST",
        "as": "1 EBADF abcX",
        "a+": "1 4 abcX",
        "ax+": "EEXIST",
        "as+": "1 4 abcX",
      });
    });

    it("string flags on a directory", async () => {
      using dir = tempDir("fs-open-flags", {});
      expect(await probeStringFlags(() => String(dir))).toEqual({
        "r": "EBADF EISDIR",
        "rs": "EBADF EISDIR",
        "r+": "EISDIR EISDIR",
        "rs+": "EISDIR EISDIR",
        "w": "EISDIR",
        "wx": "EEXIST",
        "w+": "EISDIR",
        "wx+": "EEXIST",
        "a": "EISDIR EBADF",
        "ax": "EEXIST",
        "as": "EISDIR EBADF",
        "a+": "EISDIR EISDIR",
        "ax+": "EEXIST",
        "as+": "EISDIR EISDIR",
      });
    });

    describe.each([
      ["default", 0],
      ["UV_FS_O_FILEMAP", UV_FS_O.FILEMAP],
    ])("file position (%s)", (_, extraFlags) => {
      const readText = async (file: Awaited<ReturnType<typeof open>>, length: number, position: number | null) => {
        const buffer = Buffer.alloc(length);
        return buffer.toString("latin1", 0, await file.read(buffer, position));
      };

      it("positional calls do not move the current position", async () => {
        using dir = tempDir("fs-position", { f: "0123456789" });
        await using file = await open(join(String(dir), "f"), O_RDWR | extraFlags);
        expect([
          await readText(file, 2, null),
          await readText(file, 2, 6),
          await file.write(Buffer.from("X"), 8),
          await readText(file, 2, null),
          await readText(file, 2, 50),
          await readText(file, 20, null),
          await readText(file, 2, null),
        ]).toEqual(["01", "67", 1, "23", "", "4567X9", ""]);
      });

      it("positional and sequential writes can be interleaved", async () => {
        using dir = tempDir("fs-position", {});
        {
          await using file = await open(join(String(dir), "f"), O_RDWR | O_CREAT | extraFlags);
          for (const [letter, position] of [
            ["a", 0],
            ["a", null],
            ["b", null],
            ["c", 2],
            ["d", 3],
            ["e", 1],
          ] as const)
            await file.write(Buffer.from(letter), position);
          expect(await readText(file, 2, null)).toBe("cd");
        }
        expect(fs.readFileSync(join(String(dir), "f"), "utf8")).toBe("aecd");
      });

      it("O_APPEND writes ignore the position argument", async () => {
        using dir = tempDir("fs-position", { f: "ab" });
        {
          await using file = await open(join(String(dir), "f"), O_RDWR | O_APPEND | extraFlags);
          await file.write(Buffer.from("c"), 0);
          expect(await readText(file, 1, null)).toBe("a");
          await file.write(Buffer.from("d"), null);
          await file.write(Buffer.from("e"), 1);
        }
        expect(fs.readFileSync(join(String(dir), "f"), "utf8")).toBe("abcde");
      });

      it("a write past EOF zero-fills the gap and an empty write does not extend the file", async () => {
        using dir = tempDir("fs-position", { f: "ab" });
        {
          await using file = await open(join(String(dir), "f"), O_RDWR | extraFlags);
          expect([await file.write(Buffer.from("z"), 5), await file.write(Buffer.alloc(0), 20)]).toEqual([1, 0]);
        }
        expect(fs.readFileSync(join(String(dir), "f"), "latin1")).toBe("ab\0\0\0z");
      });

      it("writing a read-only fd and reading a write-only fd fail with EBADF", async () => {
        using dir = tempDir("fs-position", { r: "abc", w: "abc" });
        await using readable = await open(join(String(dir), "r"), O_RDONLY | extraFlags);
        await using writable = await open(join(String(dir), "w"), O_WRONLY | extraFlags);
        expect([
          await catchErrorCode(readable.write(Buffer.from("X"), null)),
          await catchErrorCode(writable.read(Buffer.alloc(1), null)),
        ]).toEqual(["EBADF", "EBADF"]);
      });
    });

    it.each(["RANDOM", "SEQUENTIAL", "SHORT_LIVED", "DSYNC", "SYNC"] as const)("accepts UV_FS_O_%s", async name => {
      using dir = tempDir("fs-open-flags", {});
      expect(await probeFlags(join(String(dir), "new"), O_RDWR | O_CREAT | UV_FS_O[name])).toBe("1 1 X");
    });
  });

  it("async calls resolve a rooted path against the drive that is current at the call", async () => {
    using dir = tempDir("fs-rooted-path", { "file": "", "other/empty": "" });
    const subst = (...args: string[]) => spawnSync({ cmd: ["subst", ...args] }).exitCode === 0;
    const drive = [..."PONMLKJI"]
      .map(letter => `${letter}:`)
      .find(drive => !fs.existsSync(`${drive}\\`) && subst(drive, join(String(dir), "other")));
    expect(drive).toBeDefined();
    try {
      const script = `
        const cwd = process.cwd(), rooted = cwd.slice(2) + "\\\\file";
        for (let i = 0; i < 20; i++) {
          process.chdir(cwd);
          const calls = [fs.promises.open(rooted).then(handle => handle.close()), fs.promises.statfs(rooted)];
          process.chdir("${drive}\\\\");
          await Promise.all(calls);
        }
        console.log("ok");`;
      await using proc = Bun.spawn({ cmd: [bunExe(), "-e", script], env: bunEnv, cwd: String(dir), stderr: "inherit" });
      expect(await proc.stdout.text()).toBe("ok\n");
      expect(await proc.exited).toBe(0);
    } finally {
      subst(drive!, "/D");
    }
  });

  describe("open", () => {
    const openAndClose = (path: string, flags: string | number, mode?: number) =>
      fs.closeSync(fs.openSync(path, flags, mode));
    defineTests([
      [
        "O_WRONLY | O_RDWR fails with EINVAL",
        tmpPath => openAndClose(tmpPath("f"), O_WRONLY | O_RDWR),
        "EINVAL -4071 open",
      ],
      ["O_EXCL without O_CREAT opens an existing file", tmpPath => openAndClose(tmpPath("f"), O_RDONLY | O_EXCL), "ok"],
      [
        "O_RDONLY | O_CREAT creates the file",
        tmpPath => {
          openAndClose(tmpPath("n"), O_RDONLY | O_CREAT);
          return fs.existsSync(tmpPath("n"));
        },
        true,
      ],
      [
        "O_APPEND | O_TRUNC | O_CREAT truncates the file",
        tmpPath => {
          openAndClose(tmpPath("f"), O_WRONLY | O_APPEND | O_TRUNC | O_CREAT);
          return fs.readFileSync(tmpPath("f"), "utf8");
        },
        "",
      ],
      [
        "mode 0o444 creates a read-only file",
        tmpPath => {
          openAndClose(tmpPath("n"), "w", 0o444);
          return formatMode(fs.statSync(tmpPath("n")));
        },
        "100444",
      ],
      [
        "r+ on a read-only file fails with EPERM",
        tmpPath => {
          fs.chmodSync(tmpPath("f"), 0o444);
          return openAndClose(tmpPath("f"), "r+");
        },
        "EPERM -4048 open",
      ],
      ["a path below a file fails with ENOENT", tmpPath => openAndClose(tmpPath("f\\x"), "r"), "ENOENT -4058 open"],
      [
        "a name containing ? fails with ENOENT",
        tmpPath => [attempt(() => openAndClose(tmpPath("a?b"), "r")), attempt(() => openAndClose(tmpPath("a?b"), "w"))],
        ["ENOENT -4058 open", "ENOENT -4058 open"],
      ],
      [
        "openSync fails with ELOOP on a self-referencing symlink",
        tmpPath => {
          fs.symlinkSync("l", tmpPath("l"));
          return openAndClose(tmpPath("l"), "r");
        },
        "ELOOP -4067 open",
      ],
      [
        "fs.promises.open rejects with ELOOP on a self-referencing symlink",
        tmpPath => {
          fs.symlinkSync("l", tmpPath("l"));
          return fs.promises.open(tmpPath("l"));
        },
        "ELOOP -4067 open",
      ],
      [
        "reuses the lowest free fd",
        tmpPath => {
          const lowFd = fs.openSync(tmpPath("f"), "r");
          const highFd = fs.openSync(tmpPath("f"), "r");
          fs.closeSync(lowFd);
          const reopenedFd = fs.openSync(tmpPath("f"), "r");
          [reopenedFd, highFd].forEach(fd => fs.closeSync(fd));
          return reopenedFd === lowFd;
        },
        true,
      ],
    ]);

    it("fails with EMFILE at 8192 fds and recovers after a close", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("fs");
           const fds = [];
           const errorCode = fn => { try { fn(); return "ok"; } catch (error) { return error.code; } };
           let syncCode;
           while ((syncCode = errorCode(() => fds.push(fs.openSync("\\\\\\\\.\\\\NUL", "r")))) === "ok");
           const asyncCode = await fs.promises.open(process.execPath).catch(error => error.code);
           fs.closeSync(fds[0]);
           console.log(syncCode, asyncCode, fds.at(-1), errorCode(() => fs.openSync(process.execPath, "r")));`,
        ],
        env: bunEnv,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "EMFILE EMFILE 8191 ok\n", stderr: "", exitCode: 0 });
    });
  });

  describe("file descriptors", () => {
    defineTests([
      [
        "closing twice fails with EBADF",
        tmpPath => {
          const fd = fs.openSync(tmpPath("f"), "r");
          fs.closeSync(fd);
          fs.closeSync(fd);
        },
        "EBADF -4083 close",
      ],
      [
        "calls on an unopened fd fail with EBADF, except fchown",
        () => [
          attempt(() => fs.closeSync(9999)),
          attempt(() => fs.fstatSync(9999)),
          attempt(() => fs.fsyncSync(9999)),
          attempt(() => fs.ftruncateSync(9999)),
          attempt(() => fs.fchmodSync(9999, 0o666)),
          attempt(() => fs.futimesSync(9999, 1, 1)),
          attempt(() => fs.fchownSync(9999, 1, 1)),
          attempt(() => fs.readSync(9999, Buffer.alloc(1))),
          attempt(() => fs.writeSync(9999, "x")),
        ],
        [
          "EBADF -4083 close",
          "EBADF -4083 fstat",
          "EBADF -4083 fsync",
          "EBADF -4083 ftruncate",
          "EBADF -4083 fchmod",
          "EBADF -4083 futime",
          "ok",
          "EBADF -4083 read",
          "EBADF -4083 write",
        ],
      ],
      [
        "a read-only fd rejects ftruncate, fsync and futimes but allows fchmod",
        tmpPath =>
          withFd(tmpPath("f"), "r", fd => [
            attempt(() => fs.ftruncateSync(fd)),
            attempt(() => fs.fsyncSync(fd)),
            attempt(() => fs.futimesSync(fd, 1, 1)),
            tryFchmod(fd, 0o444),
            tryFchmod(fd, 0o666),
          ]),
        ["EPERM -4048 ftruncate", "EPERM -4048 fsync", "EPERM -4048 futime", "100444", "100666"],
      ],
      [
        "an append-only fd rejects ftruncate but allows fdatasync",
        tmpPath =>
          withFd(tmpPath("f"), "a", fd => [attempt(() => fs.ftruncateSync(fd)), attempt(() => fs.fdatasyncSync(fd))]),
        ["EPERM -4048 ftruncate", "ok"],
      ],
      [
        "a directory fd allows fsync only with r+ and rejects ftruncate and fchmod",
        tmpPath => [
          withFd(tmpPath("d"), "r", fd => attempt(() => fs.fsyncSync(fd))),
          withFd(tmpPath("d"), "r+", fd => attempt(() => fs.fsyncSync(fd))),
          withFd(tmpPath("d"), "r+", fd => attempt(() => fs.ftruncateSync(fd))),
          withFd(tmpPath("d"), "r+", fd => attempt(() => fs.fchmodSync(fd, 0o444))),
        ],
        ["EPERM -4048 fsync", "ok", "EINVAL -4071 ftruncate", "EPERM -4048 fchmod"],
      ],
      [
        "readv fills buffers up to EOF",
        tmpPath => {
          fs.writeFileSync(tmpPath("f"), "abcde");
          const buffers = [Buffer.alloc(3), Buffer.alloc(3), Buffer.alloc(3)];
          return withFd(tmpPath("f"), "r", fd => [fs.readvSync(fd, buffers), buffers.join("|")]);
        },
        [5, "abc|de\0|\0\0\0"],
      ],
      [
        "ftruncate shrinks and grows a file opened with UV_FS_O_FILEMAP",
        tmpPath =>
          withFd(tmpPath("f"), O_RDWR | UV_FS_O.FILEMAP, fd =>
            [1, 0, 3].map(length => {
              fs.ftruncateSync(fd, length);
              const buffer = Buffer.alloc(8);
              return buffer.toString("latin1", 0, fs.readSync(fd, buffer, 0, 8, 0));
            }),
          ),
        ["a", "", "\0\0\0"],
      ],
    ]);
  });

  describe("stat, fstat, statfs", () => {
    const FILE_DEVICE_NULL = 0x15;
    const summarizeStats = ({ mode, size, nlink, blksize, rdev }: fs.Stats) => ({
      mode: mode.toString(8),
      size,
      nlink,
      blksize,
      rdev,
    });
    defineTests([
      [
        "stat fields of a file",
        tmpPath => summarizeStats(fs.statSync(tmpPath("f"))),
        { mode: "100666", size: 3, nlink: 1, blksize: 4096, rdev: 0 },
      ],
      ["stat mode of a directory", tmpPath => formatMode(fs.statSync(tmpPath("d"))), "40666"],
      [
        "stat reports NUL as a character device",
        () => summarizeStats(fs.statSync("\\\\.\\NUL")),
        { mode: "20666", size: 0, nlink: 1, blksize: 4096, rdev: FILE_DEVICE_NULL << 16 },
      ],
      [
        "fstat reports NUL as a character device",
        () => withFd("\\\\.\\NUL", "r", fd => summarizeStats(fs.fstatSync(fd))),
        { mode: "20666", size: 0, nlink: 1, blksize: 4096, rdev: FILE_DEVICE_NULL << 16 },
      ],
      [
        "stat ignores trailing slashes on a file path",
        tmpPath => [fs.statSync(tmpPath("f") + "\\").size, fs.statSync(tmpPath("f") + "//").size],
        [3, 3],
      ],
      [
        "stat fails with ENOENT on invalid paths",
        tmpPath => ["f\\x", "a?b", "*"].map(name => attempt(() => fs.statSync(tmpPath(name)))),
        ["ENOENT -4058 stat", "ENOENT -4058 stat", "ENOENT -4058 stat"],
      ],
      [
        "stat reports root and parent paths as directories",
        tmpPath => {
          const drive = tmpPath("").slice(0, 2);
          return [
            "\\",
            "/",
            drive,
            drive + "\\",
            `\\\\?\\${drive}\\`,
            "..",
            "..\\",
            "..\\..\\..\\..\\..\\..\\..\\..\\..\\..",
          ].filter(path => !fs.statSync(path).isDirectory());
        },
        [],
      ],
      [
        "dev and ino are equal by path, symlink and fd",
        tmpPath => {
          fs.symlinkSync("f", tmpPath("l"));
          const fileId = ({ dev, ino }: fs.BigIntStats) => `${dev}:${ino}`;
          const options = { bigint: true } as const;
          return new Set([
            fileId(fs.statSync(tmpPath("f"), options)),
            fileId(fs.lstatSync(tmpPath("f"), options)),
            fileId(fs.statSync(tmpPath("l"), options)),
            withFd(tmpPath("f"), "r", fd => fileId(fs.fstatSync(fd, options))),
          ]).size;
        },
        1,
      ],
      [
        "statfs fields of a directory and a file",
        tmpPath => {
          const { type, files, ffree, bsize, blocks, bfree, bavail } = fs.statfsSync(tmpPath("d"));
          return {
            type,
            files,
            ffree,
            isOrdered: bavail <= bfree && bfree <= blocks,
            isSameForFile: fs.statfsSync(tmpPath("f")).bsize === bsize,
          };
        },
        { type: 0, files: 0, ffree: 0, isOrdered: true, isSameForFile: true },
      ],
    ]);

    it("fstat fields of a pipe", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-p",
          `const stats = fs.fstatSync(1); [stats.mode.toString(8), stats.size, stats.nlink, stats.rdev >> 16].join()`,
        ],
        env: bunEnv,
        stdout: "pipe",
      });
      // 17 is FILE_DEVICE_NAMED_PIPE.
      expect(await proc.stdout.text()).toBe("10000,0,1,17\n");
    });
  });

  describe("links", () => {
    defineTests([
      [
        "lstat and readlink report a junction as a symlink",
        tmpPath => {
          fs.symlinkSync(tmpPath("d"), tmpPath("j"), "junction");
          const { size } = fs.lstatSync(tmpPath("j"));
          return [
            formatMode(fs.lstatSync(tmpPath("j"))),
            fs.readlinkSync(tmpPath("j")) === tmpPath("d"),
            size === Buffer.byteLength(tmpPath("d")),
          ];
        },
        ["120666", true, true],
      ],
      [
        "lstat does not follow a junction with a trailing slash",
        tmpPath => {
          fs.symlinkSync(tmpPath("d"), tmpPath("j"), "junction");
          return formatMode(fs.lstatSync(tmpPath("j") + "\\"));
        },
        "120666",
      ],
      [
        "creating a junction over an existing file fails with EEXIST",
        tmpPath => fs.symlinkSync(tmpPath("d"), tmpPath("f"), "junction"),
        "EEXIST -4075 symlink",
      ],
      [
        "a dangling junction fails stat with ENOENT and mkdir with EEXIST",
        tmpPath => {
          fs.symlinkSync(tmpPath("missing"), tmpPath("j"), "junction");
          return [attempt(() => fs.statSync(tmpPath("j"))), attempt(() => fs.mkdirSync(tmpPath("j")))];
        },
        ["ENOENT -4058 stat", "EEXIST -4075 mkdir"],
      ],
      [
        "unlink and rmdir remove a junction but not its target",
        tmpPath =>
          [fs.unlinkSync, fs.rmdirSync].map(remove => {
            fs.symlinkSync(tmpPath("full"), tmpPath("j"), "junction");
            remove(tmpPath("j"));
            return [fs.existsSync(tmpPath("j")), fs.existsSync(tmpPath("full\\x"))];
          }),
        [
          [false, true],
          [false, true],
        ],
      ],
      [
        "unlink removes a directory symlink",
        tmpPath => {
          fs.symlinkSync("full", tmpPath("l"), "dir");
          fs.unlinkSync(tmpPath("l"));
          return fs.readdirSync(tmpPath("")).sort();
        },
        ["d", "f", "full"],
      ],
      [
        "readlink fails on non-links and missing paths",
        tmpPath => ["f", "d", "missing"].map(name => attempt(() => fs.readlinkSync(tmpPath(name)))),
        ["EINVAL -4071 readlink", "EINVAL -4071 readlink", "ENOENT -4058 readlink"],
      ],
      [
        "lstat and readlink report a relative symlink target",
        tmpPath => {
          fs.symlinkSync("f", tmpPath("l"));
          return [
            formatMode(fs.lstatSync(tmpPath("l"))),
            fs.lstatSync(tmpPath("l")).size,
            fs.readlinkSync(tmpPath("l")),
          ];
        },
        ["120666", 1, "f"],
      ],
      [
        "readlink returns an absolute symlink target",
        tmpPath => {
          fs.symlinkSync(tmpPath("f"), tmpPath("l"));
          return fs.readlinkSync(tmpPath("l")) === tmpPath("f");
        },
        true,
      ],
      [
        "readlink returns a target with a lowercase drive letter",
        tmpPath =>
          (["file", "junction"] as const).map(type => {
            const target = tmpPath(type === "file" ? "f" : "d").replace(/^./, letter => letter.toLowerCase());
            fs.symlinkSync(target, tmpPath(type), type);
            return fs.readlinkSync(tmpPath(type)).toLowerCase() === target.toLowerCase();
          }),
        [true, true],
      ],
      [
        "readlink returns a UNC target",
        tmpPath => {
          fs.symlinkSync("\\\\localhost\\missing\\x", tmpPath("l"));
          return fs.readlinkSync(tmpPath("l"));
        },
        "\\\\localhost\\missing\\x",
      ],
      [
        "stat fails with ELOOP on a symlink loop",
        tmpPath => {
          fs.symlinkSync("b", tmpPath("a"));
          fs.symlinkSync("a", tmpPath("b"));
          return fs.statSync(tmpPath("a"));
        },
        "ELOOP -4067 stat",
      ],
      [
        "symlink targets keep non-BMP characters",
        tmpPath => {
          fs.mkdirSync(tmpPath("\u{1F600}\u00e9"));
          fs.symlinkSync("\u{1F600}\u00e9", tmpPath("l"), "dir");
          return [
            fs.readlinkSync(tmpPath("l")),
            fs.lstatSync(tmpPath("l")).size,
            path.basename(fs.realpathSync.native(tmpPath("l"))),
          ];
        },
        ["\u{1F600}\u00e9", 6, "\u{1F600}\u00e9"],
      ],
      [
        "link increments nlink",
        tmpPath => {
          fs.linkSync(tmpPath("f"), tmpPath("h"));
          return fs.statSync(tmpPath("f")).nlink;
        },
        2,
      ],
      [
        "link fails on an existing destination, a directory and a missing source",
        tmpPath =>
          [
            ["f", "full\\x"],
            ["d", "h"],
            ["missing", "h"],
          ].map(([from, to]) => attempt(() => fs.linkSync(tmpPath(from), tmpPath(to)))),
        ["EEXIST -4075 link", "EPERM -4048 link", "ENOENT -4058 link"],
      ],
      [
        "realpath.native resolves case, junctions and drive roots",
        tmpPath => {
          fs.symlinkSync(tmpPath("d"), tmpPath("j"), "junction");
          const base = fs.realpathSync.native(tmpPath(""));
          const root = base.slice(0, 3);
          return [
            fs.realpathSync.native(tmpPath("F")) === join(base, "f"),
            fs.realpathSync.native(tmpPath("j")) === join(base, "d"),
            fs.realpathSync.native(root) === root,
            attempt(() => fs.realpathSync.native(tmpPath("missing"))),
          ];
        },
        [true, true, true, "ENOENT -4058 realpath"],
      ],
      [
        "realpath.native keeps a UNC path",
        tmpPath => {
          const base = fs.realpathSync.native(tmpPath("f"));
          const uncPath = `\\\\localhost\\${base[0]}$${base.slice(2)}`;
          return fs.realpathSync.native(uncPath).toLowerCase() === uncPath.toLowerCase();
        },
        true,
      ],
    ]);
  });

  describe("mkdir, rmdir, unlink", () => {
    defineTests([
      [
        "mkdir error codes",
        tmpPath =>
          ["d", "f", "f\\x", "missing\\x", "a?b", "a:b"].map(name => attempt(() => fs.mkdirSync(tmpPath(name)))),
        [
          "EEXIST -4075 mkdir",
          "EEXIST -4075 mkdir",
          "ENOENT -4058 mkdir",
          "ENOENT -4058 mkdir",
          "EINVAL -4071 mkdir",
          "EINVAL -4071 mkdir",
        ],
      ],
      ["mkdir fails with EPERM on a drive root", tmpPath => fs.mkdirSync(tmpPath("").slice(0, 3)), "EPERM -4048 mkdir"],
      [
        "mkdtemp error codes",
        tmpPath => ["missing\\x", "a?b"].map(name => attempt(() => fs.mkdtempSync(tmpPath(name)))),
        ["ENOENT -4058 mkdtemp", "ENOENT -4058 mkdtemp"],
      ],
      [
        "mkdtemp accepts a non-BMP prefix",
        tmpPath => /^\u{1F600}[0-9a-z]{6}$/iu.test(path.basename(fs.mkdtempSync(tmpPath("\u{1F600}")))),
        true,
      ],
      [
        "rmdir error codes",
        tmpPath => ["f", "missing", "full"].map(name => attempt(() => fs.rmdirSync(tmpPath(name)))),
        ["ENOENT -4058 rmdir", "ENOENT -4058 rmdir", "ENOTEMPTY -4051 rmdir"],
      ],
      [
        "unlink error codes",
        tmpPath => ["d", "missing"].map(name => attempt(() => fs.unlinkSync(tmpPath(name)))),
        ["EPERM -4048 unlink", "ENOENT -4058 unlink"],
      ],
      [
        "unlink and rmdir remove read-only entries",
        tmpPath => {
          fs.chmodSync(tmpPath("f"), 0o444);
          fs.chmodSync(tmpPath("d"), 0o444);
          fs.unlinkSync(tmpPath("f"));
          fs.rmdirSync(tmpPath("d"));
          return fs.readdirSync(tmpPath(""));
        },
        ["full"],
      ],
      [
        "unlink frees the name of an open file immediately",
        tmpPath =>
          withFd(tmpPath("f"), "r", fd => {
            fs.unlinkSync(tmpPath("f"));
            const afterUnlink = [fs.existsSync(tmpPath("f")), fs.fstatSync(fd).nlink];
            fs.writeFileSync(tmpPath("f"), "new");
            return [...afterUnlink, fs.readFileSync(fd, "utf8"), fs.readFileSync(tmpPath("f"), "utf8")];
          }),
        [false, 0, "abc", "new"],
      ],
      [
        "rmdir succeeds after unlinking an open file",
        tmpPath =>
          withFd(tmpPath("full\\x"), "r", () => {
            fs.unlinkSync(tmpPath("full\\x"));
            fs.rmdirSync(tmpPath("full"));
            return fs.existsSync(tmpPath("full"));
          }),
        false,
      ],
    ]);
  });

  describe("rename", () => {
    defineTests([
      [
        "replaces an existing file",
        tmpPath => {
          fs.renameSync(tmpPath("f"), tmpPath("full\\x"));
          return fs.readFileSync(tmpPath("full\\x"), "utf8");
        },
        "abc",
      ],
      [
        "renames an open file",
        tmpPath => withFd(tmpPath("f"), "r", () => fs.renameSync(tmpPath("f"), tmpPath("g"))),
        "ok",
      ],
      [
        "fails with EPERM over an open file",
        tmpPath => withFd(tmpPath("full\\x"), "r", () => fs.renameSync(tmpPath("f"), tmpPath("full\\x"))),
        "EPERM -4048 rename",
      ],
      [
        "fails with EPERM over a read-only file",
        tmpPath => {
          fs.chmodSync(tmpPath("full\\x"), 0o444);
          return fs.renameSync(tmpPath("f"), tmpPath("full\\x"));
        },
        "EPERM -4048 rename",
      ],
      [
        "fails with EPERM for a file over a directory",
        tmpPath => fs.renameSync(tmpPath("f"), tmpPath("d")),
        "EPERM -4048 rename",
      ],
      [
        "replaces a file with a directory",
        tmpPath => {
          fs.renameSync(tmpPath("d"), tmpPath("f"));
          return fs.statSync(tmpPath("f")).isDirectory();
        },
        true,
      ],
      [
        "fails with EPERM for a directory over an empty directory",
        tmpPath => fs.renameSync(tmpPath("full"), tmpPath("d")),
        "EPERM -4048 rename",
      ],
      [
        "fails with EPERM for a directory over a non-empty directory",
        tmpPath => fs.renameSync(tmpPath("d"), tmpPath("full")),
        "EPERM -4048 rename",
      ],
      [
        "fails with EPERM for a directory containing an open file",
        tmpPath => withFd(tmpPath("full\\x"), "r", () => fs.renameSync(tmpPath("full"), tmpPath("g"))),
        "EPERM -4048 rename",
      ],
      [
        "removes the source when the destination is a hard link to it",
        tmpPath => {
          fs.linkSync(tmpPath("f"), tmpPath("h"));
          fs.renameSync(tmpPath("f"), tmpPath("h"));
          return [fs.existsSync(tmpPath("f")), fs.existsSync(tmpPath("h"))];
        },
        [false, true],
      ],
      [
        "changes the case of a name",
        tmpPath => {
          fs.renameSync(tmpPath("f"), tmpPath("F"));
          return fs.readdirSync(tmpPath("")).sort();
        },
        ["F", "d", "full"],
      ],
      [
        "fails with ENOENT for a missing source",
        tmpPath => fs.renameSync(tmpPath("missing"), tmpPath("g")),
        "ENOENT -4058 rename",
      ],
    ]);
  });

  describe("chmod, utimes, copyFile", () => {
    const setAndGetMtime = (tmpPath: (name: string) => string, time: number | Date) => {
      fs.utimesSync(tmpPath("f"), time, time);
      return fs.statSync(tmpPath("f"), { bigint: true }).mtimeNs;
    };
    defineTests([
      [
        "chmod uses only the write bit",
        tmpPath =>
          [0o444, 0o200, 0].map(bits => {
            fs.chmodSync(tmpPath("f"), bits);
            return formatMode(fs.statSync(tmpPath("f")));
          }),
        ["100444", "100666", "100444"],
      ],
      [
        "chmod fails with ENOENT and chown succeeds on a missing path",
        tmpPath => [
          attempt(() => fs.chmodSync(tmpPath("missing"), 0)),
          attempt(() => fs.chownSync(tmpPath("missing"), 1, 1)),
        ],
        ["ENOENT -4058 chmod", "ok"],
      ],
      [
        "utimes preserves microseconds",
        tmpPath => [0, 1713037251.36, 1713037251.123456, 2147483648].map(time => setAndGetMtime(tmpPath, time)),
        [0n, 1713037251360000000n, 1713037251123456000n, 2147483648000000000n],
      ],
      [
        "utimes wraps seconds at 32 bits",
        tmpPath => [setAndGetMtime(tmpPath, 4294967301), setAndGetMtime(tmpPath, new Date(-1000))],
        [5000000000n, 4294967295000000000n],
      ],
      [
        "utimes fails with EINVAL on out-of-range times",
        tmpPath => [1e12, 1e300].map(time => attempt(() => setAndGetMtime(tmpPath, time))),
        ["EINVAL -4071 utime", "EINVAL -4071 utime"],
      ],
      [
        "utimes works on a directory and a read-only file",
        tmpPath => {
          fs.chmodSync(tmpPath("f"), 0o444);
          fs.utimesSync(tmpPath("d"), 1, 1);
          return setAndGetMtime(tmpPath, 5);
        },
        5000000000n,
      ],
      [
        "lutimes on a junction does not change its target",
        tmpPath => {
          fs.symlinkSync(tmpPath("d"), tmpPath("j"), "junction");
          fs.utimesSync(tmpPath("d"), 1e9, 1e9);
          fs.lutimesSync(tmpPath("j"), 2e9, 2e9);
          return [fs.lstatSync(tmpPath("j")).mtimeMs, fs.statSync(tmpPath("d")).mtimeMs];
        },
        [2e12, 1e12],
      ],
      [
        "copyFile preserves mtime",
        tmpPath => {
          setAndGetMtime(tmpPath, 1e9);
          fs.copyFileSync(tmpPath("f"), tmpPath("g"));
          return fs.statSync(tmpPath("g")).mtimeMs;
        },
        1e12,
      ],
      [
        "copyFile onto itself keeps the contents",
        tmpPath => {
          fs.copyFileSync(tmpPath("f"), tmpPath("f"));
          return fs.readFileSync(tmpPath("f"), "utf8");
        },
        "abc",
      ],
      [
        "Bun.write() of a file onto itself keeps the contents",
        async tmpPath => {
          await Bun.write(Bun.file(tmpPath("f")), Bun.file(tmpPath("f")));
          return fs.readFileSync(tmpPath("f"), "utf8");
        },
        "abc",
      ],
      [
        "copyFile from or to a directory fails with EPERM",
        tmpPath => [
          attempt(() => fs.copyFileSync(tmpPath("d"), tmpPath("g"))),
          attempt(() => fs.copyFileSync(tmpPath("f"), tmpPath("d"))),
        ],
        ["EPERM -4048 copyfile", "EPERM -4048 copyfile"],
      ],
    ]);
  });

  describe("files created or held open through Win32 APIs", () => {
    const GENERIC_READ = 0x80000000;
    const GENERIC_WRITE = 0x40000000;
    const DELETE = 0x10000;
    const FILE_WRITE_ATTRIBUTES = 0x100;
    const FILE_SHARE_READ = 1;
    const FILE_SHARE_WRITE = 2;
    const FILE_SHARE_DELETE = 4;
    const FILE_SHARE_ALL = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
    const OPEN_EXISTING = 3;
    const FILE_FLAG_BACKUP_SEMANTICS = 0x02000000;
    const FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000;
    const FILE_ATTRIBUTE_READONLY = 1;
    const FileBasicInfo = 0;
    const FileDispositionInfo = 4;
    const FSCTL_SET_REPARSE_POINT = 0x900a4;
    const IO_REPARSE_TAG_APPEXECLINK = 0x8000001b;
    const openKernel32 = () =>
      dlopen("kernel32.dll", {
        CreateFileW: { args: ["ptr", "u32", "u32", "ptr", "u32", "u32", "ptr"], returns: "i64" },
        DeviceIoControl: { args: ["i64", "u32", "ptr", "u32", "ptr", "u32", "ptr", "ptr"], returns: "i32" },
        SetFileInformationByHandle: { args: ["i64", "i32", "ptr", "u32"], returns: "i32" },
        SetFileAttributesW: { args: ["ptr", "u32"], returns: "i32" },
        GetFileAttributesW: { args: ["ptr"], returns: "u32" },
        CloseHandle: { args: ["i64"], returns: "i32" },
      });
    const toWide = (text: string) => Buffer.from(text + "\0", "utf16le");
    function withHandle<T>(
      path: string,
      shareMode: number,
      fn: (handle: bigint, k32: ReturnType<typeof openKernel32>["symbols"]) => T,
    ) {
      const { symbols, close } = openKernel32();
      const handle = symbols.CreateFileW(
        toWide(path),
        (GENERIC_READ | GENERIC_WRITE) >>> 0,
        shareMode,
        null,
        OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
        null,
      ) as bigint;
      try {
        expect(handle).not.toBe(-1n);
        return fn(handle, symbols);
      } finally {
        symbols.CloseHandle(handle);
        close();
      }
    }
    function setReparsePoint(path: string, tag: number, data: Buffer) {
      // Non-Microsoft tags use REPARSE_GUID_DATA_BUFFER, which has a GUID before the data.
      const header = Buffer.alloc(tag >= 0x80000000 ? 8 : 24, 1);
      header.writeUInt32LE(tag, 0);
      header.writeUInt32LE(data.length, 4);
      const buffer = Buffer.concat([header, data]);
      withHandle(path, FILE_SHARE_ALL, (handle, k32) =>
        expect(
          k32.DeviceIoControl(
            handle,
            FSCTL_SET_REPARSE_POINT,
            buffer,
            buffer.length,
            null,
            0,
            new Uint32Array(1),
            null,
          ),
        ).toBe(1),
      );
    }
    const buildAppExecLink = (stringCount: number, ...strings: string[]) =>
      Buffer.concat([Buffer.from([stringCount, 0, 0, 0]), ...strings.map(toWide)]);

    defineTests([
      [
        "a delete-pending file fails open and unlink with EPERM but allows stat",
        tmpPath => {
          const { symbols, close } = openKernel32();
          const handle = symbols.CreateFileW(
            toWide(tmpPath("f")),
            DELETE,
            FILE_SHARE_ALL,
            null,
            OPEN_EXISTING,
            0,
            null,
          ) as bigint;
          try {
            expect(symbols.SetFileInformationByHandle(handle, FileDispositionInfo, Buffer.from([1, 0, 0, 0]), 4)).toBe(
              1,
            );
            return [
              attempt(() => fs.readFileSync(tmpPath("f")).length),
              attempt(() => fs.statSync(tmpPath("f")).size),
              attempt(() => fs.lstatSync(tmpPath("f")).size),
              fs.existsSync(tmpPath("f")),
              fs.readdirSync(tmpPath(".")),
              attempt(() => fs.unlinkSync(tmpPath("f"))),
            ];
          } finally {
            symbols.CloseHandle(handle);
            close();
          }
        },
        // The entry stays listed until the last handle closes, but GetFileAttributesW (existsSync) fails on it.
        ["EPERM -4048 open", 3, 3, false, ["d", "f", "full"], "EPERM -4048 unlink"],
      ],
      [
        "a file opened without sharing fails with EBUSY, except stat",
        tmpPath =>
          withHandle(tmpPath("f"), 0, () => [
            attempt(() => fs.readFileSync(tmpPath("f"))),
            attempt(() => fs.unlinkSync(tmpPath("f"))),
            attempt(() => fs.renameSync(tmpPath("f"), tmpPath("g"))),
            attempt(() => fs.copyFileSync(tmpPath("f"), tmpPath("g"))),
            attempt(() => fs.statSync(tmpPath("f")).size),
          ]),
        ["EBUSY -4082 open", "EBUSY -4082 unlink", "EBUSY -4082 rename", "EBUSY -4082 copyfile", 3],
      ],
      [
        "fchmod and unlink work on a read-only file without the archive attribute",
        tmpPath => {
          const { symbols, close } = openKernel32();
          symbols.SetFileAttributesW(toWide(tmpPath("f")), FILE_ATTRIBUTE_READONLY);
          symbols.SetFileAttributesW(toWide(tmpPath("full\\x")), FILE_ATTRIBUTE_READONLY);
          withFd(tmpPath("f"), "r", fd => fs.fchmodSync(fd, 0o666));
          fs.unlinkSync(tmpPath("full\\x"));
          const readOnlyBit = symbols.GetFileAttributesW(toWide(tmpPath("f"))) & FILE_ATTRIBUTE_READONLY;
          close();
          return [readOnlyBit, fs.readdirSync(tmpPath("full"))];
        },
        [0, []],
      ],
      [
        "an app execution alias is reported as a symlink",
        tmpPath => {
          fs.writeFileSync(tmpPath("alias"), "");
          setReparsePoint(
            tmpPath("alias"),
            IO_REPARSE_TAG_APPEXECLINK,
            buildAppExecLink(3, "package", "app", "C:\\target.exe"),
          );
          const results = [
            formatMode(fs.lstatSync(tmpPath("alias"))),
            fs.readlinkSync(tmpPath("alias")),
            attempt(() => fs.statSync(tmpPath("alias"))),
          ];
          fs.unlinkSync(tmpPath("alias"));
          return results;
        },
        ["120666", "C:\\target.exe", "EACCES -4092 stat"],
      ],
      [
        "readlink fails with EINVAL on an app execution alias without an absolute target",
        tmpPath =>
          [buildAppExecLink(3, "package", "app", "target.exe"), buildAppExecLink(3, "package", "", "")].map(
            (data, i) => {
              fs.writeFileSync(tmpPath(`alias${i}`), "");
              setReparsePoint(tmpPath(`alias${i}`), IO_REPARSE_TAG_APPEXECLINK, data);
              const result = attempt(() => fs.readlinkSync(tmpPath(`alias${i}`)));
              fs.unlinkSync(tmpPath(`alias${i}`));
              return result;
            },
          ),
        ["EINVAL -4071 readlink", "EINVAL -4071 readlink"],
      ],
      [
        "readlink fails with EINVAL on an unknown reparse tag",
        tmpPath => {
          fs.writeFileSync(tmpPath("other"), "");
          setReparsePoint(tmpPath("other"), 0x9913, Buffer.alloc(8));
          const result = attempt(() => fs.readlinkSync(tmpPath("other")));
          fs.unlinkSync(tmpPath("other"));
          return result;
        },
        "EINVAL -4071 readlink",
      ],
    ]);

    it.each([
      ["file", "r+", ["100444", "100666"]],
      ["file", "a", ["100444", "100666"]],
      ["file", "r", ["100444", "100666"]],
      ["directory", "r+", ["EPERM -4048 fchmod", "EPERM -4048 fchmod"]],
    ])("fchmod on a delete-pending %s (flags %s) keeps ctime", (name, flags, expected) => {
      using dir = tempDir("fs-windows", { file: "abc", directory: {} });
      const file = join(String(dir), name);
      const { symbols, close } = openKernel32();
      const handle = symbols.CreateFileW(
        toWide(file),
        DELETE | FILE_WRITE_ATTRIBUTES,
        FILE_SHARE_ALL,
        null,
        OPEN_EXISTING,
        FILE_FLAG_BACKUP_SEMANTICS,
        null,
      );
      try {
        const results = withFd(file, flags, fd => {
          // FILE_BASIC_INFO with a ChangeTime in 1997.
          const basicInfo = new BigInt64Array([0n, 0n, 0n, 125_000_000_000_000_000n, 0n]);
          expect([
            symbols.SetFileInformationByHandle(handle, FileBasicInfo, basicInfo, 40),
            symbols.SetFileInformationByHandle(handle, FileDispositionInfo, Buffer.from([1, 0, 0, 0]), 4),
          ]).toEqual([1, 1]);
          return [tryFchmod(fd, 0o444), tryFchmod(fd, 0o666), fs.fstatSync(fd).ctime.getUTCFullYear()];
        });
        expect(results).toEqual([...expected, 1997]);
      } finally {
        symbols.CloseHandle(handle);
        close();
      }
    });

    // The SMB server refuses to reopen a deleted file, which makes fchmod fail in Node.js.
    it("fchmod on a deleted UNC file succeeds only through a writable fd", async () => {
      await using dir = tempDir("fs-windows", { "r+": "abc", "a": "abc", "r": "abc", "directory": {} });
      const realDir = fs.realpathSync(String(dir));
      const chmodDeleted = (name: string, flags: string, remove: (path: string) => void) => {
        const path = `\\\\localhost\\${realDir[0]}$${realDir.slice(2)}\\${name}`;
        return withFd(path, flags, fd => {
          remove(path);
          return [0o444, 0o666].map(newMode => tryFchmod(fd, newMode));
        });
      };
      const EPERM = "EPERM -4048 fchmod";
      expect([
        chmodDeleted("r+", "r+", fs.unlinkSync),
        chmodDeleted("a", "a", fs.unlinkSync),
        chmodDeleted("r", "r", fs.unlinkSync),
        chmodDeleted("directory", "r+", fs.rmdirSync),
      ]).toEqual([
        ["100444", "100666"],
        ["100444", "100666"],
        [EPERM, EPERM],
        [EPERM, EPERM],
      ]);
    });

    it("fchmod and utimes agree when the ACL denies FILE_WRITE_ATTRIBUTES", () => {
      using dir = tempDir("fs-windows", { f: "abc" });
      const file = join(String(dir), "f");
      const icacls = (...args: string[]) => Bun.spawnSync({ cmd: ["icacls", file, ...args] }).exitCode;
      const results = withFd(file, "r+", fd => {
        expect(icacls("/deny", "*S-1-1-0:(WA)")).toBe(0);
        try {
          return [
            attempt(() => fs.utimesSync(file, 1, 1)),
            attempt(() => fs.fchmodSync(fd, 0o444)),
            formatMode(fs.fstatSync(fd)),
          ];
        } finally {
          icacls("/remove:d", "*S-1-1-0");
        }
      });
      // SeRestorePrivilege takes precedence over the ACL.
      expect(results).toEqual(
        results[0] === "ok" ? ["ok", "ok", "100444"] : ["EPERM -4048 utime", "EPERM -4048 fchmod", "100666"],
      );
    });

    it.concurrent("fchmod does not block on a pending pipe read", async () => {
      await using proc = Bun.spawn({
        cmd: [
          bunExe(),
          "-e",
          `const fs = require("fs");
           fs.read(0, () => {});
           const results = new Set();
           for (let i = 0; i < 200; i++) {
             await new Promise(setImmediate);
             try { fs.fchmodSync(0, 0o666); results.add("ok"); } catch (error) { results.add(error.code); }
           }
           console.log(...results);
           process.exit(0);`,
        ],
        env: bunEnv,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      expect({ stdout, stderr, exitCode }).toEqual({ stdout: "EBUSY\n", stderr: "", exitCode: 0 });
    });
  });

  describe("known differences from Node.js", () => {
    defineTests(
      [
        [
          "COPYFILE_FICLONE_FORCE fails with ENOSYS",
          tmpPath => fs.copyFileSync(tmpPath("f"), tmpPath("g"), fs.constants.COPYFILE_FICLONE_FORCE),
          "ENOSYS -4054 copyfile",
        ],
        [
          "readlink omits the trailing slash of a junction target",
          tmpPath => {
            fs.symlinkSync(tmpPath("d") + "\\", tmpPath("j"), "junction");
            return fs.readlinkSync(tmpPath("j")) === tmpPath("d");
          },
          true,
        ],
      ],
      it.todo,
    );
  });
});

describe("flush: true", () => {
  class Options {
    #encoding = "hex";
    flush = true;
    get encoding() {
      return this.#encoding;
    }
  }
  describe.each([
    ["an inherited encoding", "6869", Object.create({ encoding: "hex", flush: true })],
    ["an encoding from a getter", "6869", new Options()],
    ["an ArrayBuffer", new Uint8Array([104, 105]).buffer, { flush: true }],
  ])("%s", (_, data: any, options: any) => {
    it.each([
      ["writeFileSync", fs.writeFileSync],
      ["appendFileSync", fs.appendFileSync],
      ["writeFile", promisify(fs.writeFile)],
      ["appendFile", promisify(fs.appendFile)],
      ["promises.appendFile", (file: string) => _promises.appendFile(file, [data] as any, options)],
    ])("%s", async (_, write: Function) => {
      using dir = tempDir("fs-flush", {});
      await write(join(String(dir), "a"), data, options);
      expect(fs.readFileSync(join(String(dir), "a"), "utf8")).toBe("hi");
    });
  });
});

// More than 255 names leave the sort one byte less of each at a time.
it.skipIf(isWindows).each([14, 40])("readdirSync sorts names by their bytes, with prefixes of %d lengths", count => {
  const names = Array.from({ length: count }, (_, length) => Buffer.alloc(length, "m").toString()).flatMap(prefix =>
    ["m", "0", "z", "0a", "\u4e2d", "\u{1f600}", "\uff5e"].map(end => prefix + end),
  );
  using dir = tempDir("readdir-order", Object.fromEntries(names.map(name => [name, ""])));
  expect(fs.readdirSync(String(dir))).toEqual(names.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
});

it.each([
  [2.5, 2],
  [4.5, 4],
  [-0.5, 0],
  [NaN, 0],
  [Infinity, 0],
  [-Infinity, 0],
  [2 ** 32 + 2, 2],
])("read() truncates a length of %p to %p", async (length, expected) => {
  await using handle = await promises.open(import.meta.filename);
  const buffer = Buffer.alloc(4);
  expect(readSync(handle.fd, buffer, 0, length, 0)).toBe(expected);
  expect((await promisify(fs.read)(handle.fd, buffer, 0, length, 0)).bytesRead).toBe(expected);
});

describe("the share of a short result's bytes that counts towards the next collection", () => {
  async function expectShare(call: string, share: number) {
    using dir = tempDir("fs-short-result", {});
    const fixture = `
      const fs = require("node:fs");
      const buffer = Buffer.alloc(240, "a");
      const name = buffer.toString().slice(fs.realpathSync.native(".").length);
      fs.writeFileSync(name, buffer);
      const canonical = fs.realpathSync.native(name);
      const loop = Buffer.alloc(240, "b").toString();
      if (process.platform !== "win32") for (const link of ["link", loop]) fs.symlinkSync(loop, link);
      fs.mkdirSync("d");
      for (let i = 0; i < 32; i++) fs.writeFileSync("d/" + String(i).padEnd(100, "a"), "");
      const read = () => fs.${call};
      await read();
      const before = process.memoryUsage().external;
      let size = 0;
      while (size < 1024 * 1024) {
        const result = await read();
        size += Array.isArray(result) ? result.length * 100 : result.length;
      }
      console.log(Math.round((4 * (process.memoryUsage().external - before)) / size) / 4);
    `;
    // A collection resets the count.
    const env = { ...bunEnv, BUN_JSC_useGC: "0" };
    await using proc = Bun.spawn({ cmd: [bunExe(), "-e", fixture], cwd: String(dir), env, stderr: "pipe" });
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${share}\n`, stderr: "", exitCode: 0 });
  }

  it.concurrent.each([
    [`readFileSync(name, "utf8")`, 0.25],
    [`readFileSync(name, { encoding: "utf8", buffer })`, 0.25],
    [`promises.readFile(name, "utf8")`, 0.25],
    [`readdirSync("d")`, 0.25],
    [`readdirSync("d", { recursive: true })`, 0.25],
    [`readdirSync("d", { withFileTypes: true })`, 0.25],
    [`promises.readdir("d")`, 0.25],
  ])("%s", expectShare);

  // A path that is not ASCII becomes a 16-bit string of more than 256 bytes, which counts in full.
  it.concurrent.skipIf(/[^ -~]/.test(fs.realpathSync.native(os.tmpdir()))).each([
    [`realpathSync.native(name)`, 0.25],
    [`realpathSync.native(canonical)`, 0],
  ])("%s", expectShare);

  // Creating a symlink needs a privilege on Windows.
  it.concurrent.skipIf(isWindows).each([
    [`readlinkSync("link")`, 0.25],
    [`readlinkSync(loop)`, 0],
  ])("%s", expectShare);
});

it.concurrent.each([
  `readFile("file", done)`,
  `readFile("file", "utf8", done)`,
  `readFile("file", { encoding: "utf8", buffer }, done)`,
])("a large result does not outlive the next one: %s", async call => {
  const size = 4 * 1024 * 1024;
  using dir = tempDir("fs-large-result", {
    "file": Buffer.alloc(size, "a"),
    // Smaller reads tell one early result that stays (4 MB) from the previous result of each read (3 MB).
    "explain.js": `
      const fs = require("fs");
      const { generateHeapSnapshotForDebugging } = require("bun:jsc");
      module.exports = survivors => {
        console.error("survivors " + survivors);
        fs.truncateSync("file", 3 << 20);
        const heapMB = [];
        fs.${call};
        function done(error) {
          if (error) throw error;
          heapMB.push((process.memoryUsage().heapUsed - buffer.length) >> 20);
          if (heapMB.length < 16) return fs.${call};
          console.error("then MB " + heapMB);
          const snapshot = generateHeapSnapshotForDebugging();
          const rows = (flat, n) => Array.from({ length: flat.length / n }, (_, i) => flat.slice(i * n, i * n + n));
          const nodes = rows(snapshot.nodes, 7);
          const name = id => snapshot.nodeClassNames[nodes.find(node => node[0] === id)[2]];
          for (const [id, size, , , , address] of nodes.filter(node => node[1] > 1 << 20)) {
            const edges = rows(snapshot.edges, 4).filter(edge => edge[1] === id).map(edge => name(edge[0]));
            const roots = rows(snapshot.roots, 3).filter(root => root[0] === id).map(root => snapshot.labels[root[1]]);
            console.error(name(id), size >> 20, "MB", address, "edges [" + edges + "] roots [" + roots + "]");
          }
        }
      };
    `,
  });
  const script = `
    const fs = require("fs");
    globalThis.buffer = Buffer.alloc(${size});
    const survivors = [];
    const read = () => fs.${call};
    function done(error) {
      if (error) throw error;
      survivors.push(Math.floor((process.memoryUsage().heapUsed - buffer.length) / ${size}));
      if (survivors.length < 24) read();
      else report();
    }
    function report() {
      const median = survivors.toSorted()[12];
      console.log(median);
      if (median !== 1) require("./explain.js")(survivors);
    }
    read();
  `;
  await using proc = Bun.spawn({
    cmd: [bunExe(), "-e", script],
    // `heapUsed` is then what survived a full collection that a result started.
    env: {
      ...bunEnv,
      BUN_GC_TIMER_DISABLE: "1",
      BUN_JSC_percentCPUPerMBForEdenTimer: "0",
      BUN_JSC_percentCPUPerMBForFullTimer: "0",
      BUN_JSC_useConcurrentGC: "0",
      BUN_JSC_useGenerationalGC: "0",
    },
    cwd: String(dir),
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "1\n", stderr: "", exitCode: 0 });
});
