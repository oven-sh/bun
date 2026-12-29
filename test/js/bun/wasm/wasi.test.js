import { spawnSync } from "bun";
import { describe, expect, it, spyOn } from "bun:test";
import { bunEnv, bunExe, isLinux, isMacOS, isWindows, tempDir } from "harness";
import { mkfifo } from "mkfifo";
import fs from "node:fs";
import path from "node:path";
import { WASI } from "node:wasi";

it("Should support printing 'hello world'", () => {
  const { stdout, stderr, exitCode } = spawnSync({
    cmd: [bunExe(), import.meta.dir + "/hello-wasi.wasm"],
    stdout: "pipe",
    stderr: "pipe",
    env: bunEnv,
  });

  expect({
    stdout: stdout.toString(),
    stderr: stderr.toString(),
    exitCode: exitCode,
  }).toEqual({
    stdout: "hello world\n",
    stderr: "",
    exitCode: 0,
  });
});

it("fd_fdstat_set_rights only narrows the rights of a descriptor", () => {
  using dir = tempDir("wasi-set-rights", {
    "inside.txt": "inside",
  });
  const wasi = new WASI({ preopens: { "/": String(dir) } });
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));

  const WASI_ESUCCESS = 0;
  const WASI_EPERM = 63;
  const WASI_RIGHT_FD_READ = BigInt(2);
  const allRights = BigInt.asIntN(64, BigInt("0xffffffffffffffff"));

  const stdinRights = wasi.FD_MAP.get(0).rights;
  const baseBefore = stdinRights.base;
  const inheritingBefore = stdinRights.inheriting;

  expect(wasi.wasiImport.fd_fdstat_set_rights(0, allRights, allRights)).toBe(WASI_EPERM);
  expect(wasi.FD_MAP.get(0).rights).toEqual({ base: baseBefore, inheriting: inheritingBefore });

  expect(wasi.wasiImport.fd_fdstat_set_rights(0, WASI_RIGHT_FD_READ, BigInt(0))).toBe(WASI_ESUCCESS);
  expect(wasi.FD_MAP.get(0).rights).toEqual({ base: WASI_RIGHT_FD_READ, inheriting: BigInt(0) });
});

it("random_get fills only the requested window", () => {
  const wasi = new WASI({});
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));

  const WASI_ESUCCESS = 0;
  const bufPtr = 1024;
  const bufLen = 16;

  const before = new Uint8Array(wasi.memory.buffer.slice(0));
  expect(wasi.wasiImport.random_get(bufPtr, bufLen)).toBe(WASI_ESUCCESS);
  const after = new Uint8Array(wasi.memory.buffer);

  // Every byte outside [bufPtr, bufPtr + bufLen) must be untouched: passing the
  // whole ArrayBuffer randomized all of linear memory.
  let changedOutside = 0;
  for (let i = 0; i < after.length; i++) {
    if (i >= bufPtr && i < bufPtr + bufLen) continue;
    if (after[i] !== before[i]) changedOutside++;
  }
  expect(changedOutside).toBe(0);

  // ...and the window itself is filled (all-zero is a 1-in-2^128 false failure).
  expect(after.subarray(bufPtr, bufPtr + bufLen).some(b => b !== 0)).toBe(true);
});

it("path_open reports the host errno to the guest when the open fails", () => {
  using dir = tempDir("wasi-path-open-errno", {
    "exists.txt": "x",
  });
  const wasi = new WASI({ preopens: { "/": String(dir) } });
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
  const memory = Buffer.from(wasi.memory.buffer);
  const view = new DataView(wasi.memory.buffer);

  const WASI_EEXIST = 20;
  const WASI_O_CREAT = 1 << 0;
  const WASI_O_EXCL = 1 << 2;
  const WASI_RIGHT_FD_READ = BigInt(2);
  const preopenFd = 3;
  const pathPtr = 1024;
  const fdPtr = 16384;
  const sentinel = 0x12345678;

  const len = memory.write("exists.txt", pathPtr);
  view.setUint32(fdPtr, sentinel, true);

  expect(
    wasi.wasiImport.path_open(
      preopenFd,
      0,
      pathPtr,
      len,
      WASI_O_CREAT | WASI_O_EXCL,
      WASI_RIGHT_FD_READ,
      BigInt(0),
      0,
      fdPtr,
    ),
  ).toBe(WASI_EEXIST);
  expect(new DataView(wasi.memory.buffer).getUint32(fdPtr, true)).toBe(sentinel);
  expect(wasi.FD_MAP.has(4)).toBe(false);
});

it("path_* syscalls cannot escape the preopened directory", () => {
  using dir = tempDir("wasi-sandbox", {
    "secret.txt": "outside",
    "sandbox/inside.txt": "inside",
  });
  const root = String(dir);
  const sandbox = path.join(root, "sandbox");
  if (!isWindows) {
    // a symlink that already exists inside the preopen and points outside of it
    fs.symlinkSync(path.join("..", "secret.txt"), path.join(sandbox, "escape"));
  }

  const wasi = new WASI({ preopens: { "/": sandbox } });
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
  const memory = Buffer.from(wasi.memory.buffer);

  const WASI_ESUCCESS = 0;
  const WASI_ENOTCAPABLE = 76;
  const WASI_RIGHT_FD_READ = BigInt(2);
  const preopenFd = 3;
  const pathPtr = 1024;
  const statBufPtr = 8192;
  const fdPtr = 16384;
  const writePath = p => memory.write(p, pathPtr);

  // (1) absolute guest path naming an arbitrary host file must not reach it
  let len = writePath(path.join(root, "secret.txt"));
  expect(wasi.wasiImport.path_filestat_get(preopenFd, 1, pathPtr, len, statBufPtr)).not.toBe(WASI_ESUCCESS);

  // (2) ".." traversal out of the preopen
  len = writePath("../secret.txt");
  expect(wasi.wasiImport.path_filestat_get(preopenFd, 0, pathPtr, len, statBufPtr)).toBe(WASI_ENOTCAPABLE);
  expect(wasi.wasiImport.path_unlink_file(preopenFd, pathPtr, len)).toBe(WASI_ENOTCAPABLE);
  expect(fs.existsSync(path.join(root, "secret.txt"))).toBe(true);

  // (3) a pre-placed symlink inside the preopen that points outside of it
  if (!isWindows) {
    len = writePath("escape");
    expect(wasi.wasiImport.path_filestat_get(preopenFd, 1, pathPtr, len, statBufPtr)).toBe(WASI_ENOTCAPABLE);
    expect(wasi.wasiImport.path_open(preopenFd, 0, pathPtr, len, 0, WASI_RIGHT_FD_READ, BigInt(0), 0, fdPtr)).toBe(
      WASI_ENOTCAPABLE,
    );
    expect(wasi.FD_MAP.has(4)).toBe(false);
  }

  // a path that stays inside the preopen still works
  len = writePath("inside.txt");
  expect(wasi.wasiImport.path_filestat_get(preopenFd, 0, pathPtr, len, statBufPtr)).toBe(WASI_ESUCCESS);
  expect(wasi.wasiImport.path_open(preopenFd, 0, pathPtr, len, 0, WASI_RIGHT_FD_READ, BigInt(0), 0, fdPtr)).toBe(
    WASI_ESUCCESS,
  );
  expect(wasi.FD_MAP.has(4)).toBe(true);
});

it("poll_oneoff waits on a clock subscription and reports the event", () => {
  const sleeps = [];
  const wasi = new WASI({ sleep: ms => sleeps.push(ms) });
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
  const view = new DataView(wasi.memory.buffer);

  const WASI_ESUCCESS = 0;
  const WASI_EVENTTYPE_CLOCK = 0;
  const WASI_CLOCK_MONOTONIC = 1;
  const subscriptionPtr = 1024;
  const eventPtr = 2048;
  const neventsPtr = 4096;
  const userdata = BigInt("0x1122334455667788");

  // subscription: userdata u64, tag u8, clock { id u32, timeout u64 (ns), precision u64, flags u16 }
  view.setBigUint64(subscriptionPtr, userdata, true);
  view.setUint8(subscriptionPtr + 8, WASI_EVENTTYPE_CLOCK);
  view.setUint32(subscriptionPtr + 16, WASI_CLOCK_MONOTONIC, true);
  // The injected sleep() returns at once, so a long timeout costs nothing and the time already spent in
  // poll_oneoff cannot use it up.
  view.setBigUint64(subscriptionPtr + 24, BigInt(60_000_000_000), true);

  expect(wasi.wasiImport.poll_oneoff(subscriptionPtr, eventPtr, 1, neventsPtr)).toBe(WASI_ESUCCESS);
  expect(sleeps).toHaveLength(1);
  expect(sleeps[0]).toBeGreaterThan(59_000);
  expect(sleeps[0]).toBeLessThanOrEqual(60_000);

  const after = new DataView(wasi.memory.buffer);
  expect({
    nevents: after.getUint32(neventsPtr, true),
    userdata: after.getBigUint64(eventPtr, true),
    errno: after.getUint16(eventPtr + 8, true),
    type: after.getUint8(eventPtr + 10),
  }).toEqual({
    nevents: 1,
    userdata,
    errno: WASI_ESUCCESS,
    type: WASI_EVENTTYPE_CLOCK,
  });
});

it("fd_pread counts each byte once and reads the next iov from where the last one ended", () => {
  using dir = tempDir("wasi-fd-pread", { "data.txt": "0123456789abcdef" });
  const wasi = new WASI({ preopens: { "/": String(dir) } });
  wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
  const memory = Buffer.from(wasi.memory.buffer);
  const view = new DataView(wasi.memory.buffer);

  const WASI_ESUCCESS = 0;
  const WASI_RIGHT_FD_READ = BigInt(2);
  const WASI_RIGHT_FD_SEEK = BigInt(4);
  const preopenFd = 3;
  const pathPtr = 1024;
  const fdPtr = 1536;
  const iovsPtr = 2048;
  const nreadPtr = 3072;
  const firstBuf = 4096;
  const secondBuf = 4104;

  const len = memory.write("data.txt", pathPtr);
  expect(
    wasi.wasiImport.path_open(
      preopenFd,
      0,
      pathPtr,
      len,
      0,
      WASI_RIGHT_FD_READ | WASI_RIGHT_FD_SEEK,
      BigInt(0),
      0,
      fdPtr,
    ),
  ).toBe(WASI_ESUCCESS);
  const fd = view.getUint32(fdPtr, true);

  // two iovs of 4 bytes: { buf: u32, buf_len: u32 }
  view.setUint32(iovsPtr, firstBuf, true);
  view.setUint32(iovsPtr + 4, 4, true);
  view.setUint32(iovsPtr + 8, secondBuf, true);
  view.setUint32(iovsPtr + 12, 4, true);

  expect(wasi.wasiImport.fd_pread(fd, iovsPtr, 2, BigInt(2), nreadPtr)).toBe(WASI_ESUCCESS);
  expect({
    nread: view.getUint32(nreadPtr, true),
    first: memory.toString("latin1", firstBuf, firstBuf + 4),
    second: memory.toString("latin1", secondBuf, secondBuf + 4),
  }).toEqual({ nread: 8, first: "2345", second: "6789" });
});

const errno = {
  AGAIN: 6,
  BADF: 8,
  INTR: 27,
  INVAL: 28,
  IO: 29,
  ISDIR: 31,
  NOSPC: 51,
  OVERFLOW: 61,
  PIPE: 64,
  SPIPE: 70,
};
const rights = { READ: 2n, SEEK: 4n, TELL: 32n, WRITE: 64n, SET_SIZE: 1n << 22n };
const readWrite = rights.READ | rights.SEEK | rights.TELL | rights.WRITE;
const whence = { SET: 0, CUR: 1, END: 2 };
const [WASI_FDFLAG_APPEND, WASI_FDFLAG_NONBLOCK] = [1, 4];
const [S_IFCHR, S_IFBLK, S_IFREG] = [0o20000, 0o60000, 0o100000];
const everythingIs = mode => ({ fstatSync: fd => Object.assign(fs.fstatSync(fd), { mode }) });

// All guests use the `fs` of the one that was created last, so `fsOverrides` holds until the next one is.
function createGuest(dir, { fsOverrides, ...options } = {}) {
  const pauses = [];
  const bindings = { ...new WASI({}).bindings, fs: fsOverrides ? { __proto__: fs, ...fsOverrides } : fs };
  const wasi = new WASI({ preopens: { "/": String(dir) }, sleep: ms => pauses.push(ms), bindings, ...options });
  wasi.setMemory(new WebAssembly.Memory({ initial: 32 }));
  const memory = Buffer.from(wasi.memory.buffer);
  const [resultPtr, iovsPtr, dataPtr] = [0, 64, 32768];

  function transfer(name, fd, lengths, offset) {
    let at = dataPtr;
    lengths.forEach((length, i) => {
      memory.writeUInt32LE(at, iovsPtr + i * 8);
      memory.writeUInt32LE(length, iovsPtr + i * 8 + 4);
      at += length;
    });
    return wasi.wasiImport[name](fd, iovsPtr, lengths.length, ...(offset === undefined ? [] : [offset]), resultPtr);
  }

  return {
    wasi,
    pauses,
    fs: bindings.fs,
    /** The descriptor, or the errno negated. */
    open(name, base, oflags = 0, fdflags = 0) {
      const length = memory.write(name, dataPtr);
      return (
        -wasi.wasiImport.path_open(3, 1, dataPtr, length, oflags, base, 0n, fdflags, resultPtr) ||
        memory.readUInt32LE(resultPtr)
      );
    },
    /** The text, or the errno. */
    read(fd, lengths, offset) {
      return (
        transfer(offset === undefined ? "fd_read" : "fd_pread", fd, lengths, offset) ||
        memory.toString("latin1", dataPtr, dataPtr + memory.readUInt32LE(resultPtr))
      );
    },
    /** The number of bytes, or the errno negated. */
    write(fd, texts, offset) {
      memory.write(texts.join(""), dataPtr, "latin1");
      const lengths = texts.map(text => text.length);
      return (
        -transfer(offset === undefined ? "fd_write" : "fd_pwrite", fd, lengths, offset) ||
        memory.readUInt32LE(resultPtr)
      );
    },
    /** The new offset, or the errno negated. */
    seek(fd, offset, from) {
      return -wasi.wasiImport.fd_seek(fd, offset, from, resultPtr) || Number(memory.readBigUInt64LE(resultPtr));
    },
    /** The offset, or the errno negated. */
    tell(fd) {
      return -wasi.wasiImport.fd_tell(fd, resultPtr) || Number(memory.readBigUInt64LE(resultPtr));
    },
    [Symbol.dispose]() {
      for (const fd of wasi.FD_MAP.keys()) if (fd > 2) wasi.wasiImport.fd_close(fd);
    },
  };
}

describe("fd_read", () => {
  it.each([
    ["a directory", ".", "r", errno.ISDIR],
    ["a file that is open for writing", "data.txt", "a", errno.BADF],
    ["the end of a file", "empty.txt", "r", ""],
  ])("of stdin answers for %s, after a pause", (_, name, flags, expected) => {
    using dir = tempDir("wasi-stdin-errno", { "data.txt": "0123", "empty.txt": "" });
    using guest = createGuest(dir);
    const real = (guest.wasi.FD_MAP.get(0).real = fs.openSync(path.join(String(dir), name), flags));
    try {
      expect({ nothing: guest.read(0, [0]), pauses: guest.pauses }).toEqual({ nothing: "", pauses: [] });
      expect({ reads: [guest.read(0, [4]), guest.read(0, [4, 4])], pauses: guest.pauses }).toEqual({
        reads: [expected, expected],
        pauses: [50, 50],
      });
    } finally {
      fs.closeSync(real);
    }
  });

  // Windows has no FIFOs.
  it.skipIf(isWindows).each(["stdin", "another descriptor"])("of a non-blocking pipe as %s", kind => {
    using dir = tempDir("wasi-fifo-read", {});
    mkfifo(path.join(String(dir), "fifo"));
    using guest = createGuest(dir);
    let fd = guest.open("fifo", rights.READ, 0, WASI_FDFLAG_NONBLOCK);
    if (kind === "stdin") {
      guest.wasi.FD_MAP.get(0).real = guest.wasi.FD_MAP.get(fd).real;
      fd = 0;
    }
    const writer = fs.openSync(path.join(String(dir), "fifo"), "w");
    const results = [];
    try {
      results.push(guest.read(fd, [4, 4]));
      expect(guest.pauses).toEqual(kind === "stdin" ? [50] : []);
      for (const text of ["abcd", "efghij", "klmnopqrs"]) {
        fs.writeSync(writer, text);
        results.push(guest.read(fd, [4, 4]));
      }
      results.push(guest.read(fd, [4]), guest.read(fd, [4]));
    } finally {
      fs.closeSync(writer);
    }
    results.push(guest.read(fd, [4, 4]));

    expect(results).toEqual([errno.AGAIN, "abcd", "efghij", "klmnopqr", "s", errno.AGAIN, ""]);
    expect(guest.wasi.lastStdin > 0).toBe(kind === "stdin");
  });

  it("of a pipe that has filled the first iov does not wait for the second one", async () => {
    await using proc = Bun.spawn({
      cmd: [
        bunExe(),
        "-e",
        `const wasi = new (require("node:wasi").WASI)({});
        wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
        const words = new Uint32Array(wasi.memory.buffer);
        words.set([64, 4, 68, 4]);
        console.log(wasi.wasiImport.fd_read(0, 0, 2, 16), words[4]);`,
      ],
      env: bunEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    proc.stdin.write("abcd");
    await proc.stdin.flush();
    const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
    expect({ stdout, stderr, exitCode }).toEqual({ stdout: "0 4\n", stderr: "", exitCode: 0 });
  });

  it("of a file goes on where the last one ended", () => {
    using dir = tempDir("wasi-file-read", { "data.txt": "0123456789" });
    using guest = createGuest(dir);
    const fd = guest.open("data.txt", readWrite);
    const reads = [[2, 0, 2], [], [1, 1], [0], [2], [2, 2], [4]].map(lengths => guest.read(fd, lengths));
    expect(reads).toEqual(["0123", "", "45", "", "67", "89", ""]);
  });

  it("of a file fills any number of iovs", () => {
    const text = Buffer.alloc(3001, "0123456789abc").toString();
    using dir = tempDir("wasi-many-iovs", { "data.txt": text });
    using guest = createGuest(dir);
    const fd = guest.open("data.txt", readWrite);
    const reads = [guest.read(fd, [...Array(1024).fill(0), 4], 0n), guest.read(fd, Array(3000).fill(1))];
    expect(reads).toEqual(["0123", text.slice(0, 3000)]);
    expect(guest.wasi.wasiImport.fd_read(fd, 0, -1, 0)).toBe(errno.INVAL);
  });

  it("of stdin fills every iov if that is a file", () => {
    const text = Buffer.alloc(150000, "0123456789abc").toString();
    using dir = tempDir("wasi-stdin-file", { "data.txt": text });
    using guest = createGuest(dir);
    guest.wasi.FD_MAP.get(0).real = guest.wasi.FD_MAP.get(guest.open("data.txt", rights.READ)).real;
    const reads = [guest.read(0, [70000, 1024]), guest.read(0, [1, 70000])];
    expect(reads.map(read => read.length)).toEqual([71024, 70001]);
    expect(text.startsWith(reads.join(""))).toBe(true);
  });

  it.each([0, 1000])("of stdin does not depend on a stat of %p", real => {
    using dir = tempDir("wasi-stdin-no-stat", {});
    let left = Buffer.from("0123456789abc");
    let calls = 0;
    using guest = createGuest(dir, {
      fsOverrides: {
        fstatSync() {
          throw Object.assign(new Error("EBADF"), { code: "EBADF" });
        },
        readSync(_, buffer, start) {
          calls++;
          const read = left.copy(buffer, start);
          left = left.subarray(read);
          return read;
        },
      },
    });
    guest.wasi.FD_MAP.get(0).real = real;
    const reads = [guest.read(0, [4, 4]), guest.read(0, [2]), guest.read(0, [4, 4])];
    expect({ reads, calls }).toEqual({ reads: ["01234567", "89", "abc"], calls: 3 });
  });

  it.each([
    ["another file system", { code: "EBADF", syscall: "read" }],
    ["a patched node:fs", { code: "EOF" }],
    ["a patched node:fs", {}],
  ])("of stdin ends if %s has none, and throws %j", (kind, error) => {
    using dir = tempDir("wasi-no-stdin", { "data.txt": "0123" });
    function readSync() {
      throw Object.assign(new Error("no stdin"), error);
    }
    const isPatched = kind.includes("patched");
    using guest = createGuest(dir, isPatched ? {} : { fsOverrides: { readSync } });
    using patch = isPatched ? spyOn(fs, "readSync").mockImplementation(readSync) : null;
    guest.wasi.FD_MAP.get(0).real = guest.wasi.FD_MAP.get(guest.open("data.txt", rights.READ)).real;
    expect({ read: guest.read(0, [4]), pauses: guest.pauses }).toEqual({ read: "", pauses: [50] });
  });

  it.each([
    [{}, ""],
    [{ code: "EIO", syscall: "read" }, errno.IO],
  ])("of stdin reports what it has read before %j was thrown", (error, next) => {
    using dir = tempDir("wasi-stdin-ends", { "data.txt": "0123" });
    using guest = createGuest(dir);
    guest.wasi.FD_MAP.get(0).real = guest.wasi.FD_MAP.get(guest.open("data.txt", rights.READ)).real;
    const { readSync } = fs;
    let calls = 0;
    using patch = spyOn(fs, "readSync").mockImplementation((...args) => {
      if (++calls > 1) throw Object.assign(new Error("no more"), error);
      return readSync(...args);
    });
    expect([guest.read(0, [4, 4]), guest.read(0, [4, 4])]).toEqual(["0123", next]);
  });

  it("of stdin ends if readSync() is a stub", () => {
    using dir = tempDir("wasi-stub-stdin", {});
    using guest = createGuest(dir, { fsOverrides: { ...everythingIs(S_IFCHR), readSync() {} } });
    expect([guest.read(0, [4]), guest.read(0, [4, 4])]).toEqual(["", ""]);
  });

  it.each([
    [[0, 4, 0], 4, 4],
    [[2, 0, 3, 4], 9, 9],
    [[65535, 1024], 65536, 66559],
    [[1, 70000], 65536, 70001],
    [[70000, 1024], 70000, 71024],
  ])("takes what one call gives for %j if a second one could block", (lengths, oneCall, all) => {
    const text = Buffer.alloc(80000, "0123456789abc").toString();
    using dir = tempDir("wasi-one-call", { "data.txt": text });
    for (const [mode, expected] of [
      [S_IFCHR, oneCall],
      // Windows has no block devices.
      [S_IFBLK, isWindows ? oneCall : all],
    ]) {
      using guest = createGuest(dir, { fsOverrides: everythingIs(mode) });
      const fd = guest.open("data.txt", readWrite);
      expect(guest.read(fd, lengths) === text.slice(0, expected)).toBe(true);
      expect(guest.read(fd, lengths, 5n) === text.slice(5, 5 + all)).toBe(true);
    }
  });

  it.each([
    ["a file", {}],
    ["what is not a file", everythingIs(S_IFCHR)],
  ])("of %s ends with a short read, and leaves the rest alone", (_, fsOverrides) => {
    using dir = tempDir("wasi-short-read", { "data.txt": "0123456789" });
    const readSync = (fd, buffer, start, _, position) => fs.readSync(fd, buffer, start, 1, position);
    using guest = createGuest(dir, { fsOverrides: { ...fsOverrides, readSync } });
    expect(guest.read(guest.open("data.txt", rights.READ), [2, 2])).toBe("0");
    // open() has left the name where the iovs point.
    expect(Buffer.from(guest.wasi.memory.buffer).includes("0ata.txt")).toBe(true);
  });

  it.each([
    ["fd_read", undefined],
    ["fd_pread", 0n],
  ])("%s reports what it has read before an error, unless that is a bug of the host", (_, offset) => {
    using dir = tempDir("wasi-read-error", { "data.txt": "0123456789" });
    let error = Object.assign(new Error("EIO"), { code: "EIO" });
    let calls = 0;
    using guest = createGuest(dir, {
      fsOverrides: {
        readSync(...args) {
          if (++calls % 3 !== 1) throw error;
          return fs.readSync(...args);
        },
      },
    });
    const fd = guest.open("data.txt", readWrite);
    const read = () => guest.read(fd, [2, 2], offset);
    expect([read(), read(), guest.tell(fd)]).toEqual(["01", errno.IO, offset === undefined ? 2 : 0]);
    error = new TypeError("a bug");
    expect(read).toThrow(error);
  });

  it("of stdin asks getStdin() once at most, if there is one", () => {
    using dir = tempDir("wasi-get-stdin", {});
    const chunks = ["abcdef", "ghij", "", "kl"].map(text => Buffer.from(text));
    using guest = createGuest(dir, { getStdin: () => chunks.shift() });
    const reads = [[0], [2, 0, 2], [4, 4], [4, 4], [4, 4], [4, 4], [4, 4]].map(lengths => guest.read(0, lengths));
    expect({ reads, pauses: guest.pauses, hasRead: guest.wasi.lastStdin > 0 }).toEqual({
      reads: ["", "abcd", "ef", "ghij", "", "kl", ""],
      pauses: [],
      hasRead: true,
    });
  });

  it.each([-1n, -2n, 2n ** 53n])("goes on as before once fd_pread has refused the offset %p", offset => {
    using dir = tempDir("wasi-read-offset", { "data.txt": "0123456789" });
    using guest = createGuest(dir);
    const fd = guest.open("data.txt", readWrite);
    const preads = [guest.read(fd, [4], offset), guest.read(fd, [2, 2], offset)];
    expect([...preads, guest.read(fd, [2, 2])]).toEqual([errno.INVAL, errno.INVAL, "0123"]);
  });
});

describe("fd_write", () => {
  // Windows has no FIFOs.
  it.skipIf(isWindows)("reports what a non-blocking pipe has taken, and then EAGAIN", () => {
    using dir = tempDir("wasi-fifo-write", {});
    const fifo = path.join(String(dir), "fifo");
    mkfifo(fifo);
    using guest = createGuest(dir);
    const reader = fs.openSync(fifo, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    const writer = fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    guest.wasi.FD_MAP.get(1).real = writer;
    try {
      const moreThanFits = Buffer.alloc(1536 * 1024, "x").toString();
      const results = [guest.write(1, [moreThanFits]), guest.write(1, [moreThanFits])];
      let taken = 0;
      expect(() => {
        for (;;) taken += fs.readSync(reader, Buffer.alloc(65536));
      }).toThrow(expect.objectContaining({ code: "EAGAIN" }));
      expect(results).toEqual([taken, -errno.AGAIN]);
    } finally {
      fs.closeSync(writer);
      fs.closeSync(reader);
    }
  });

  it.each([
    ["fd_write", undefined],
    ["fd_pwrite", 1n],
  ])("%s goes on after a short write, and reports what fits on a disk that fills up", (_, offset) => {
    using dir = tempDir("wasi-short-write", { "data.txt": "0123456789" });
    let room = 7;
    using guest = createGuest(dir, {
      fsOverrides: {
        writeSync(fd, buffer, start, length, position) {
          if (room === 0) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
          const written = fs.writeSync(fd, buffer, start, Math.min(length, room, 2), position);
          room -= written;
          return written;
        },
      },
    });
    const fd = guest.open("data.txt", readWrite);
    expect(guest.read(fd, [1])).toBe("0");
    expect({
      writes: [guest.write(fd, ["abc", "", "def", "ghi"], offset), guest.write(fd, ["h"], offset)],
      next: guest.read(fd, [1]),
      file: fs.readFileSync(path.join(String(dir), "data.txt"), "latin1"),
    }).toEqual({ writes: [7, -errno.NOSPC], next: offset ? "a" : "8", file: "0abcdefg89" });
  });

  it.each([-1n, -2n, 2n ** 53n])("fd_pwrite refuses the offset %p", offset => {
    using dir = tempDir("wasi-write-offset", { "data.txt": "0123456789" });
    using guest = createGuest(dir);
    expect({
      write: guest.write(guest.open("data.txt", readWrite), ["ab", "cd"], offset),
      file: fs.readFileSync(path.join(String(dir), "data.txt"), "latin1"),
    }).toEqual({ write: -errno.INVAL, file: "0123456789" });
  });

  it("calls sendStdout() and sendStderr(), if there are any", () => {
    using dir = tempDir("wasi-send", {});
    const sent = [];
    const send = name =>
      function (bytes) {
        sent.push([name, Buffer.from(bytes).toString(), this === guest.wasi]);
      };
    using guest = createGuest(dir, { sendStdout: send("stdout"), sendStderr: send("stderr") });
    expect([guest.write(1, ["ab", "", "c"]), guest.write(2, ["d"])]).toEqual([3, 1]);
    expect(sent).toEqual([
      ["stdout", "ab", true],
      ["stdout", "c", true],
      ["stderr", "d", true],
    ]);
  });

  it.each(["writeSync", "sendStdout"])("reports what %s() has taken before an error, unless that is a bug", name => {
    using dir = tempDir("wasi-write-error", {});
    let error = Object.assign(new Error("EPIPE"), { code: "EPIPE" });
    let calls = 0;
    function take() {
      if (++calls % 3 !== 1) throw error;
      return 2;
    }
    using guest = createGuest(dir, name === "writeSync" ? { fsOverrides: { writeSync: take } } : { sendStdout: take });
    const write = () => guest.write(1, ["ab", "cd"]);
    expect([write(), write()]).toEqual([2, -errno.PIPE]);
    error = new TypeError("a bug");
    expect(write).toThrow(error);
  });
});

function withOwnDescriptors(toOwn, toReal) {
  const { openSync, closeSync, fstatSync, readSync, writeSync } = fs;
  const overrides = { openSync: (...args) => toOwn(openSync(...args), ...args) };
  for (const [name, original] of Object.entries({ closeSync, fstatSync, readSync, writeSync })) {
    overrides[name] = (fd, ...args) => original(toReal(fd), ...args);
  }
  return overrides;
}
const shifted = withOwnDescriptors(
  fd => fd + 2 ** 30,
  fd => fd - 2 ** 30,
);

describe.each([
  ["node:fs", {}],
  ["a wrapper of node:fs", { fsOverrides: {} }],
  ["a file system with descriptors of its own", { fsOverrides: shifted }],
])("the offset, on %s,", (_, options) => {
  const isCounted = options.fsOverrides === shifted;
  function readAsHost(guest, real) {
    const buffer = Buffer.alloc(16);
    return buffer.toString("latin1", 0, guest.fs.readSync(real, buffer));
  }

  it("starts at 0, and moves with fd_read and fd_write", () => {
    using dir = tempDir("wasi-offset", { "data.txt": "" });
    using guest = createGuest(dir, options);
    const fd = guest.open("data.txt", readWrite);
    expect({
      first: [guest.write(fd, ["he", "l"]), guest.write(fd, ["lo"]), guest.tell(fd), guest.read(fd, [1])],
      rewound: [guest.seek(fd, 0n, whence.SET), guest.write(fd, ["J"]), guest.tell(fd), guest.read(fd, [1])],
      positioned: [guest.write(fd, ["!"], 4n), guest.read(fd, [1], 0n), guest.seek(fd, 0n, whence.CUR)],
      last: [guest.write(fd, ["L"]), guest.seek(fd, -1n, whence.CUR), guest.read(fd, [2, 2]), guest.tell(fd)],
      file: fs.readFileSync(path.join(String(dir), "data.txt"), "latin1"),
    }).toEqual({
      first: [3, 2, 5, ""],
      rewound: [0, 1, 1, "e"],
      positioned: [1, "J", 2],
      last: [1, 2, "Ll!", 5],
      file: "JeLl!",
    });
  });

  it("follows an append to the end of the file, and stays there", () => {
    using dir = tempDir("wasi-offset-append", { "log.txt": "abc" });
    using guest = createGuest(dir, options);
    const fd = guest.open("log.txt", readWrite, 0, WASI_FDFLAG_APPEND);
    const first = [guest.tell(fd), guest.write(fd, [""]), guest.tell(fd), guest.write(fd, ["de"])];
    fs.appendFileSync(path.join(String(dir), "log.txt"), "-");
    first.push(guest.seek(fd, 0n, whence.CUR));
    const nothing = [guest.seek(fd, 1n, whence.SET), guest.write(fd, [""]), guest.read(fd, [1])];
    const last = [guest.write(fd, ["f"])];
    fs.appendFileSync(path.join(String(dir), "log.txt"), "theirs");
    last.push(guest.write(fd, ["!"], 13n), guest.tell(fd), guest.read(fd, [8]));
    expect({ first, nothing, last }).toEqual({
      first: [0, 0, 0, 2, 5],
      nothing: [1, 0, "b"],
      last: [1, 1, 7, "theirs!"],
    });
  });

  it("can't be before the start of an empty file, and that is not in the way of the next writes", () => {
    using dir = tempDir("wasi-seek-append", { "log.txt": "" });
    using guest = createGuest(dir, options);
    const fd = guest.open("log.txt", readWrite, 0, WASI_FDFLAG_APPEND);
    expect({
      results: [guest.seek(fd, -1n, whence.END), guest.write(fd, ["one\n"]), guest.write(fd, ["two\n"])],
      file: fs.readFileSync(path.join(String(dir), "log.txt"), "latin1"),
    }).toEqual({ results: [-errno.INVAL, 4, 4], file: "one\ntwo\n" });
  });

  it.each([
    [-1n, whence.SET, -errno.INVAL],
    [-3n, whence.CUR, 0],
    [-4n, whence.CUR, -errno.INVAL],
    [-10n, whence.END, 0],
    [-11n, whence.END, -errno.INVAL],
    [-(2n ** 63n), whence.END, -errno.INVAL],
    [0n, 3, -errno.INVAL],
    [0n, -1, -errno.INVAL],
  ])("moved by %p from %p is %p, or stays if that is an error", (offset, from, expected) => {
    using dir = tempDir("wasi-seek-range", { "data.txt": "0123456789" });
    using guest = createGuest(dir, options);
    const fd = guest.open("data.txt", readWrite);
    expect(guest.read(fd, [3])).toBe("012");
    expect([guest.seek(fd, offset, from), guest.tell(fd), guest.read(fd, [2])]).toEqual(
      expected === 0 ? [0, 0, "01"] : [expected, 3, "34"],
    );
  });

  it("of a file that the host has opened moves with fd_write, if the system keeps it", () => {
    using dir = tempDir("wasi-offset-host", { "data.txt": "0123" });
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "data.txt"), "r+");
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    expect([guest.write(9, ["a"]), guest.read(9, [1]), guest.tell(9)]).toEqual([1, "1", isCounted ? 1 : 2]);
  });

  it("is where the host has stopped reading, also after a read into nothing", () => {
    using dir = tempDir("wasi-offset-host-read", { "data.txt": "0123" });
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "data.txt"), "r");
    guest.fs.readSync(real, Buffer.alloc(2));
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    expect([guest.read(9, [0]), guest.read(9, [2])]).toEqual(["", "23"]);
  });

  it("starts where the host says", () => {
    using dir = tempDir("wasi-offset-given", { "data.txt": "0123456789" });
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "data.txt"), "r");
    guest.wasi.FD_MAP.set(9, { real, offset: 2n, rights: { base: readWrite, inheriting: 0n } });
    const results = [guest.read(9, [2]), guest.tell(9), guest.seek(9, 0n, whence.SET), guest.read(9, [2])];
    expect(results).toEqual(["23", 4, 0, "01"]);
  });

  it.each([undefined, 0n, 5n])("of stdin is where the host has stopped reading, even if it says %p", offset => {
    using dir = tempDir("wasi-offset-stdin", { "data.txt": "0123456789" });
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "data.txt"), "r");
    try {
      guest.fs.readSync(real, Buffer.alloc(2));
      guest.wasi.FD_MAP.set(0, { real, offset, rights: { base: readWrite, inheriting: 0n } });
      const reads = [guest.read(0, [2]), guest.read(0, [2]), readAsHost(guest, real)];
      expect(reads).toEqual(["23", "45", "6789"]);
    } finally {
      guest.fs.closeSync(real);
    }
  });

  it.each([undefined, 0n])("of stdin moves with fd_seek, if the system keeps it, from %p", offset => {
    using dir = tempDir("wasi-offset-stdin-seek", { "data.txt": "0123456789" });
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "data.txt"), "r");
    try {
      guest.wasi.FD_MAP.set(0, { real, offset, rights: { base: readWrite, inheriting: 0n } });
      const results = [guest.read(0, [3]), guest.read(0, [1]), guest.tell(0), guest.seek(0, 2n, whence.CUR)];
      results.push(guest.read(0, [2]), guest.tell(0));
      expect(results).toEqual(["012", "3", 4, 6, isCounted || offset === 0n ? "45" : "67", 8]);
    } finally {
      guest.fs.closeSync(real);
    }
  });

  it.each(["guest", "host"])("of a file that becomes stdin is where the %s has stopped reading", reader => {
    using dir = tempDir("wasi-offset-moved-entry", { "data.txt": "0123" });
    using guest = createGuest(dir, options);
    const fd = guest.open("data.txt", readWrite);
    const entry = guest.wasi.FD_MAP.get(fd);
    if (reader === "guest") guest.read(fd, [2]);
    else guest.fs.readSync(entry.real, Buffer.alloc(2));
    guest.wasi.FD_MAP.set(0, entry);
    expect(guest.read(0, [2])).toBe("23");
  });

  it.each([
    ["fd_tell", "ab", guest => guest.tell(9)],
    ["a read at the end", "", guest => guest.read(9, [2])],
  ])("of what the host has written is 0 after %s, unless the system keeps it", (_, before, call) => {
    using dir = tempDir("wasi-offset-mailbox", {});
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "box.txt"), "w+");
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    guest.fs.writeSync(real, before);
    call(guest);
    guest.fs.writeSync(real, "cd");
    expect(guest.read(9, [4])).toBe(isCounted ? before + "cd" : "");
  });

  it.each([
    ["getStdin", 0],
    ["sendStdout", 1],
    ["sendStderr", 2],
  ])("of the host stays if %s() serves the guest", (name, fd) => {
    using dir = tempDir("wasi-offset-callback", { "data.txt": "0123456789" });
    let sent = "";
    const callback = fd === 0 ? () => Buffer.from("abc") : bytes => (sent += Buffer.from(bytes));
    using guest = createGuest(dir, { ...options, [name]: callback });
    const { real } = guest.wasi.FD_MAP.get(guest.open("data.txt", readWrite));
    guest.fs.readSync(real, Buffer.alloc(6));
    guest.wasi.FD_MAP.set(fd, { real, rights: { base: readWrite, inheriting: 0n } });
    expect({
      served: fd === 0 ? guest.read(fd, [3]) : (guest.write(fd, ["abc"]), sent),
      seeks: [guest.tell(fd), guest.seek(fd, 0n, whence.END), guest.seek(fd, 1n, whence.SET)],
      left: readAsHost(guest, real),
    }).toEqual({ served: "abc", seeks: [fd === 0 ? 3 : 0, 10, 1], left: "6789" });
  });

  it("is shared with a copy of the entry", () => {
    using dir = tempDir("wasi-offset-copy", { "log.txt": "" });
    using guest = createGuest(dir, options);
    const fd = guest.open("log.txt", readWrite);
    guest.write(fd, ["first "]);
    guest.wasi.FD_MAP.set(1, { ...guest.wasi.FD_MAP.get(fd), offset: 0n });
    guest.write(1, ["second"]);
    expect(fs.readFileSync(path.join(String(dir), "log.txt"), "latin1")).toBe("first second");
  });

  it("of a file that the guest has opened moves with fd_seek only, if sendStdout() takes its writes", () => {
    using dir = tempDir("wasi-offset-callback-own", { "data.txt": "0123456789" });
    using guest = createGuest(dir, { ...options, sendStdout() {} });
    const fd = guest.open("data.txt", readWrite);
    guest.wasi.FD_MAP.set(1, guest.wasi.FD_MAP.get(fd));
    const seeks = [guest.seek(fd, 5n, whence.SET), guest.seek(1, 1n, whence.CUR)];
    expect([...seeks, guest.write(1, ["abc"]), guest.read(fd, [2])]).toEqual([5, 6, 3, "67"]);
  });

  it("is where the host has stopped writing, also after a read of nothing", () => {
    using dir = tempDir("wasi-offset-host-wrote", {});
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "log.txt"), "w+");
    guest.fs.writeSync(real, "host ");
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    expect([guest.read(9, [2]), guest.read(9, [0]), guest.write(9, ["a"])]).toEqual(["", "", 1]);
    expect(fs.readFileSync(path.join(String(dir), "log.txt"), "latin1")).toBe("host a");
  });

  it("is shared with a host that seeks by reading, if the system keeps it", () => {
    using dir = tempDir("wasi-offset-shared-read", { "data.txt": "0123456789" });
    using guest = createGuest(dir, options);
    const fd = guest.open("data.txt", readWrite);
    const first = guest.read(fd, [2]);
    guest.fs.readSync(guest.wasi.FD_MAP.get(fd).real, Buffer.alloc(3));
    expect([first, guest.tell(fd), guest.read(fd, [2])]).toEqual(isCounted ? ["01", 2, "23"] : ["01", 5, "56"]);
  });

  it.each([false, true])("is shared with a host that writes to the same descriptor, with a seek: %p", seeks => {
    using dir = tempDir("wasi-offset-shared", {});
    using guest = createGuest(dir, options);
    const real = guest.fs.openSync(path.join(String(dir), "log.txt"), "w");
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    if (seeks) expect(guest.seek(9, 0n, whence.END)).toBe(0);
    for (const text of ["a", "b"]) {
      guest.fs.writeSync(real, "host ");
      guest.write(9, [text]);
    }
    expect(fs.readFileSync(path.join(String(dir), "log.txt"), "latin1")).toBe("host ahost b");
  });

  // Only Linux has /proc, and an offset that is counted has to be passed.
  it.skipIf(!isLinux || isCounted)("is not passed to a file that takes no positioned write", () => {
    using guest = createGuest(`/proc/${process.pid}`, options);
    const fd = guest.open("comm", readWrite);
    const line = guest.read(fd, [64]);
    const name = line.trimEnd();
    const results = [guest.seek(fd, 0n, whence.SET), guest.write(fd, [name]), guest.read(fd, [64])];
    expect(results).toEqual([0, name.length, line]);
  });

  // Windows has no /dev.
  it.skipIf(isWindows)("of /dev/null is not in the way of reads and writes", () => {
    using guest = createGuest("/dev", options);
    const fd = guest.open("null", readWrite);
    // macOS moves a device to -1.
    const expected = isCounted ? -errno.INVAL : isMacOS ? -errno.OVERFLOW : 0;
    expect([guest.seek(fd, -1n, whence.END), guest.write(fd, ["ab"]), guest.read(fd, [2])]).toEqual([expected, 2, ""]);
  });

  // Windows has no FIFOs.
  it.skipIf(isWindows)("of a pipe is not in the way of reads and writes", () => {
    using dir = tempDir("wasi-offset-fifo", {});
    mkfifo(path.join(String(dir), "fifo"));
    using guest = createGuest(dir, options);
    const reader = guest.open("fifo", readWrite & ~rights.WRITE, 0, WASI_FDFLAG_NONBLOCK);
    const writer = guest.open("fifo", readWrite, 0, WASI_FDFLAG_APPEND);
    const seeks = [guest.tell(reader), guest.seek(reader, 0n, whence.SET), guest.seek(writer, 0n, whence.END)];
    expect(seeks).toEqual([-errno.SPIPE, -errno.SPIPE, -errno.SPIPE]);
    expect([guest.write(writer, ["ab"]), guest.write(writer, ["c"]), guest.read(reader, [4])]).toEqual([2, 1, "abc"]);
  });
});

it("a pipe of the host has no offset", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const wasi = new (require("node:wasi").WASI)({});
      wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
      wasi.FD_MAP.get(0).rights.base |= ${readWrite}n;
      console.log(wasi.wasiImport.fd_tell(0, 0), wasi.wasiImport.fd_seek(0, 0n, 2, 0));`,
    ],
    env: bunEnv,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: `${errno.SPIPE} ${errno.SPIPE}\n`, stderr: "", exitCode: 0 });
});

// Only Linux has /proc. The system call answers with the offset, so -4 reads as EINTR.
it.skipIf(!isLinux)("a seek to a negative offset of a file that takes it ends", async () => {
  await using proc = Bun.spawn({
    cmd: [
      bunExe(),
      "-e",
      `const wasi = new (require("node:wasi").WASI)({});
      wasi.setMemory(new WebAssembly.Memory({ initial: 1 }));
      wasi.FD_MAP.set(9, { real: require("node:fs").openSync("/proc/self/mem", "r") });
      console.log(wasi.wasiImport.fd_seek(9, -(2n ** 62n), 0, 0), wasi.wasiImport.fd_seek(9, -4n, 0, 0));`,
    ],
    env: bunEnv,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  expect({ stdout, stderr, exitCode, signalCode: proc.signalCode }).toEqual({
    stdout: `${errno.OVERFLOW} ${errno.INTR}\n`,
    stderr: "",
    exitCode: 0,
    signalCode: null,
  });
});

it.each([
  ["for some files only", () => [(fd, name) => (name.endsWith(".txt") ? fd + 2 ** 30 : fd), fd => fd % 2 ** 30]],
  ["that are out of range", () => [fd => fd + 2 ** 32, fd => fd % 2 ** 32]],
  ["that are objects", () => [fd => ({ fd }), handle => handle.fd ?? handle]],
  [
    "with the number of another file",
    (other, real) => [
      (fd, name) => (name.endsWith(".txt") ? ((real = fd), other) : fd),
      fd => (fd === other ? real : fd),
    ],
  ],
])("the offset is counted if node:fs is patched to have descriptors %s", (_, mapping) => {
  using dir = tempDir("wasi-offset-patched", { "data.txt": "0123456789" });
  const { writeSync, closeSync } = fs;
  const other = fs.openSync(path.join(String(dir), "other.log"), "w");
  writeSync(other, "first ");
  let results;
  {
    using guest = createGuest(dir);
    using patches = new DisposableStack();
    for (const [name, patch] of Object.entries(withOwnDescriptors(...mapping(other)))) {
      patches.use(spyOn(fs, name).mockImplementation(patch));
    }
    const fd = guest.open("data.txt", readWrite);
    results = [guest.read(fd, [2]), guest.seek(fd, 1n, whence.SET), guest.read(fd, [2]), guest.tell(fd)];
    guest.wasi.wasiImport.fd_close(fd);
  }
  writeSync(other, "second");
  closeSync(other);
  expect({ results, other: fs.readFileSync(path.join(String(dir), "other.log"), "latin1") }).toEqual({
    results: ["01", 1, "12", 3],
    other: "first second",
  });
});

it.each([
  ["dev", -1],
  ["ino", -1],
  ["mode", S_IFREG],
])("the offset is counted if the system knows the descriptor with another %s", (key, value) => {
  using dir = tempDir("wasi-offset-other-file", { "data.txt": "0123" });
  const fstatSync = (...args) => Object.assign(fs.fstatSync(...args), { [key]: value });
  using guest = createGuest(dir, { fsOverrides: { fstatSync } });
  const fd = guest.open("data.txt", readWrite);
  const seek = guest.seek(fd, 2n, whence.SET);
  const ofHost = Buffer.alloc(1);
  fs.readSync(guest.wasi.FD_MAP.get(fd).real, ofHost);
  expect([seek, ofHost.toString(), guest.read(fd, [2])]).toEqual([2, "0", "23"]);
});

describe("an offset that is counted", () => {
  /** A wrapper of node:fs with one function of its own. */
  function createSpiedGuest(dir, name, fsOverrides) {
    const positions = [];
    const spy = (...args) => (positions.push(args[4]), fs[name](...args));
    return Object.assign(createGuest(dir, { fsOverrides: { ...fsOverrides, [name]: spy } }), { positions });
  }

  it("is passed to reads once it is known", () => {
    using dir = tempDir("wasi-offset-reads", { "data.txt": "0123" });
    using guest = createSpiedGuest(dir, "readSync");
    const real = fs.openSync(path.join(String(dir), "data.txt"), "r");
    guest.wasi.FD_MAP.set(9, { real, rights: { base: readWrite, inheriting: 0n } });
    const reads = [9, guest.open("data.txt", readWrite)].map(fd => guest.read(fd, [2]) + guest.read(fd, [2]));
    expect({ reads, positions: guest.positions }).toEqual({ reads: ["0123", "0123"], positions: [null, 2, 0, 2] });
  });

  it("is passed to a wrapper in the default bindings too", () => {
    using dir = tempDir("wasi-offset-default", { "data.txt": "0123" });
    const { bindings } = new WASI({});
    using guest = createSpiedGuest(dir, "readSync");
    bindings.fs = guest.fs;
    try {
      expect([guest.read(guest.open("data.txt", readWrite), [2]), guest.positions]).toEqual(["01", [0]]);
    } finally {
      bindings.fs = fs;
    }
  });

  it.each([0, WASI_FDFLAG_APPEND])("is passed to writes after a seek, with fdflags %p", fdflags => {
    using dir = tempDir("wasi-offset-writes", { "data.txt": "abc" });
    using guest = createSpiedGuest(dir, "writeSync");
    const fd = guest.open("data.txt", readWrite, 0, fdflags);
    const results = [guest.write(fd, ["d"]), guest.tell(fd), guest.write(fd, ["e"]), guest.tell(fd)];
    results.push(guest.seek(fd, 0n, whence.SET), guest.write(fd, ["f"]));
    expect({ results, positions: guest.positions }).toEqual(
      fdflags
        ? { results: [1, 4, 1, 5, 0, 1], positions: [null, null, 5] }
        : { results: [1, 1, 1, 2, 0, 1], positions: [null, null, 0] },
    );
  });

  it.each([
    ["a block device", S_IFBLK, 0n, [0, 1]],
    ["a character device", S_IFCHR, 1n, [1, 2]],
    ["a character device", S_IFCHR, 0n, [null, null]],
  ])("is passed to %s, unless that may be a terminal", (_, mode, offset, positions) => {
    using dir = tempDir("wasi-offset-device", { "data.txt": "0123" });
    using guest = createSpiedGuest(dir, "writeSync", everythingIs(mode));
    const fd = guest.open("data.txt", readWrite);
    const results = [guest.seek(fd, offset, whence.SET), guest.write(fd, ["a"]), guest.write(fd, ["b"])];
    expect({ results, positions: guest.positions }).toEqual({ results: [Number(offset), 1, 1], positions });
  });

  it.each([
    [9, "12", [1]],
    [0, "01", [null]],
  ])("is passed to a device as the descriptor %p, unless that is stdin", (fd, read, positions) => {
    using dir = tempDir("wasi-offset-device-read", { "data.txt": "0123" });
    using guest = createSpiedGuest(dir, "readSync", everythingIs(S_IFCHR));
    const opened = guest.open("data.txt", readWrite);
    guest.wasi.FD_MAP.set(fd, { ...guest.wasi.FD_MAP.get(opened) });
    const results = [guest.seek(fd, 1n, whence.SET), guest.read(fd, [2])];
    guest.wasi.FD_MAP.delete(fd);
    expect({ results, positions: guest.positions }).toEqual({ results: [1, read], positions });
  });

  it.each([
    ["a block device", S_IFBLK, [2, 1, [null, 1]]],
    ["a character device", S_IFCHR, [0, -errno.INVAL, [null, null]]],
  ])("moves with the reads of %s, unless that may be a terminal", (_, mode, expected) => {
    using dir = tempDir("wasi-offset-device-tell", { "data.txt": "0123" });
    using guest = createSpiedGuest(dir, "readSync", everythingIs(mode));
    const fd = guest.open("data.txt", readWrite);
    guest.read(fd, [2]);
    const results = [guest.tell(fd), guest.seek(fd, -1n, whence.CUR)];
    guest.read(fd, [1]);
    expect([...results, guest.positions]).toEqual(expected);
  });
});

it("the end of a file can be a BigInt", () => {
  using dir = tempDir("wasi-bigint-size", { "log.txt": "abc" });
  const fstatSync = fd => fs.fstatSync(fd, { bigint: true });
  using guest = createGuest(dir, { fsOverrides: { fstatSync, writeSync: (...args) => fs.writeSync(...args) } });
  const fd = guest.open("log.txt", readWrite, 0, WASI_FDFLAG_APPEND);
  expect([guest.write(fd, ["d"]), guest.tell(fd), guest.seek(fd, -1n, whence.END)]).toEqual([1, 4, 3]);
});

it("an append that is counted writes nothing if the end of the file is unknown", () => {
  using dir = tempDir("wasi-append-no-size", { "log.txt": "abc" });
  const fsOverrides = { ...shifted };
  using guest = createGuest(dir, { fsOverrides: { ...shifted, fstatSync: fd => fsOverrides.fstatSync(fd) } });
  const fd = guest.open("log.txt", readWrite, 0, WASI_FDFLAG_APPEND);
  fsOverrides.fstatSync = () => {
    throw Object.assign(new Error("EIO"), { code: "EIO" });
  };
  expect({
    results: [guest.write(fd, ["d"]), guest.tell(fd)],
    file: fs.readFileSync(path.join(String(dir), "log.txt"), "latin1"),
  }).toEqual({ results: [-errno.IO, 0], file: "abc" });
});

it("fd_seek of wasi_unstable has its own numbers for whence", () => {
  using dir = tempDir("wasi-unstable", { "data.txt": "0123456789" });
  using guest = createGuest(dir);
  const importsOf = name =>
    guest.wasi.getImports(
      new WebAssembly.Module(
        Buffer.from(
          `\0asm\x01\0\0\0\x01\x04\x01\x60\0\0\x02${String.fromCharCode(name.length + 6, 1, name.length)}${name}\x01f\0\0`,
        ),
      ),
    );
  const fd = guest.open("data.txt", readWrite);
  const seeks = () => [0, 1, 2, 3].map(from => (guest.read(fd, [1]), guest.seek(fd, 1n, from)));

  expect(importsOf("wasi_unstable").wasi_unstable).toBe(guest.wasi.wasiImport);
  expect(seeks()).toEqual([2, 11, 1, -errno.INVAL]);
  expect(() => importsOf("env")).toThrow("No WASI namespace found");
  expect(seeks()).toEqual([4, 11, 1, -errno.INVAL]);
  importsOf("wasi_snapshot_preview1");
  expect(seeks()).toEqual([1, 3, 11, -errno.INVAL]);
});

it.each(["fstatSync", "the pointer"])("path_open leaves nothing open if %s fails", name => {
  using dir = tempDir("wasi-open-leak", { "data.txt": "" });
  const open = new Set();
  using guest = createGuest(dir, {
    fsOverrides: {
      openSync: (...args) => (fd => (open.add(fd), fd))(fs.openSync(...args)),
      closeSync(fd) {
        open.delete(fd);
        fs.closeSync(fd);
        throw Object.assign(new Error("EBADF"), { code: "EBADF" });
      },
      fstatSync(fd) {
        if (name === "fstatSync" && open.size > 1) throw Object.assign(new Error("EIO"), { code: "EIO" });
        return fs.fstatSync(fd);
      },
    },
  });
  const length = Buffer.from(guest.wasi.memory.buffer).write("data.txt", 64);
  const pathOpen = () => guest.wasi.wasiImport.path_open(3, 1, 64, length, 0, rights.READ, 0n, 0, 2 ** 31 - 1);
  if (name === "fstatSync") expect(pathOpen()).toBe(errno.IO);
  else expect(pathOpen).toThrow(RangeError);
  expect({ open: open.size, fds: [...guest.wasi.FD_MAP.keys()] }).toEqual({ open: 1, fds: [0, 1, 2, 3] });
});

it("fd_filestat_set_size refuses a negative size", () => {
  using dir = tempDir("wasi-set-size", { "data.txt": "0123" });
  using guest = createGuest(dir);
  const fd = guest.open("data.txt", readWrite | rights.SET_SIZE);
  expect([guest.wasi.wasiImport.fd_filestat_set_size(fd, -1n), guest.read(fd, [8])]).toEqual([errno.INVAL, "0123"]);
});
