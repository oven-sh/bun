import { getSystemErrorMap } from "node:util";
import type { Area } from "../../src/system";

const constants = (process as any).binding("constants");
const errors = getSystemErrorMap();

export const data: Area["data"] = {
  systemErrors: `\n${[...errors].map(([errno, words]) => `${errno} ${words.join(" ")}\n`).join("")}`,
  otherErrors: Object.fromEntries(
    Object.entries<number>(constants.os.errno).flatMap(([name, n]) => (errors.has(-n) ? [] : [[n, name]])),
  ),
  constantsOfSystem: constants.os,
  fileConstants: constants.fs,
  /** With these or O_PATH, opening a pipe does not wait. */
  promptFlags: constants.fs.O_NONBLOCK | constants.fs.O_DIRECTORY | 0o10000000,
  zlibConstants: constants.zlib,
};

export const compiles = ["node:fs", "node:fs/promises", "node:zlib"];

export const patches: Area["patches"] = {
  "node:fs": [
    [/(fs\.\w+Sync)\.bind\(fs\)/g, "$1"],
    [/^setName\(\w+(?<!Sync), .*/gm, ""],
    [/\$ERR_DIR_CLOSED\(\)/g, `require("./errors").codedError(Error, "ERR_DIR_CLOSED", "Directory handle was closed")`],
  ],
  "node:fs/promises": [
    ["$createFIFO()", "[]"],
    [/new FinalizationRegistry/g, `new (require("./files").HandleRegistry)`],
    [
      "[kTransferList]() {",
      `[Symbol.for("::bunStaticTransfer::")](name, data) { return this[private_symbols[name]](data); } $&`,
    ],
    // Each tier has its own FileHandle.
    [
      /if \((\w+)\?\.\[kFd\] !== undefined\)/g,
      `if ($prelude.isHost($1) && $1.constructor?.name === "FileHandle") $1 = { [kFd]: $1.fd, handle: $1 }; $&`,
    ],
    [
      /private_symbols\.FileHandle = FileHandle;/,
      `$& $prelude.showToEngine(FileHandle.prototype, "kFd", o => o[kFd]);
      $prelude.addUnexported("FileHandle", FileHandle.prototype);`,
    ],
    ["Bun.file(fd).writer()", `require("./files").appenderTo(fd)`],
    [/\$data: private_symbols\s*\};/, `};\nObject.defineProperty(exports, "$$data", { value: private_symbols });`],
  ],
  "internal/fs/cp-sync": [[/\$(ERR_FS_\w+)\(/g, `require("./errors").codedError(Error, "$1", `]],
  "node:zlib": [
    [/\$requireMap.*\?\? /, ""],
    [/require\("internal\/zip"\)/g, `$$inEngine("node:zlib")`],
    ["Buffer.copyBytesFrom(buffer, offset, have)", "Buffer.from(buffer.subarray(offset, offset + have))"],
    [
      /\$ERR_BUFFER_TOO_LARGE\((\w+)\)/g,
      `require("./errors").codedError(RangeError, "ERR_BUFFER_TOO_LARGE", "Cannot create a Buffer larger than " + $1 + " bytes")`,
    ],
    ["input.buffer.resizable", "($prelude.isHost(input) && $&)"],
    // A call that converts all at once has no use for a chunk. Those of a burst would cause most of its collections.
    [
      /function ignoreResult\(/,
      `const noChunkYet = Buffer.alloc(0);
      let isForOneCall = false;
      function forOneCall(ctor, opts) {
        try { return (isForOneCall = true), new ctor(opts); } finally { isForOneCall = false; }
      }
      function needChunk(self) {
        if (self?._outBuffer === noChunkYet) self._outBuffer = Buffer.allocUnsafe(Z_DEFAULT_CHUNK);
      }
      $&`,
    ],
    ["zlibBuffer(new ctor(opts),", "zlibBuffer(forOneCall(ctor, opts),"],
    [/this\._outBuffer = /, "$&isForOneCall && chunkSize === Z_DEFAULT_CHUNK ? noChunkYet : "],
    [/engine\.end\(buffer\)/, "(engine[kAllInput] || needChunk(engine), $&)"],
    [/function processChunk(Sync)?\(self.*{/g, "$& needChunk(self);"],
    // The pieces may fit into the heap where the whole does not.
    [/buf = .*Buffer\.concat\(bufs, this\.nread\);/, "try { $& } catch (error) { return void this.destroy(error); }"],
  ],
};
