import { constants } from "node:os";
import type { Area } from "../../src/system";

export const compiles = ["node:child_process", "node:readline", "node:readline/promises", "node:tty"];

export const data = {
  signalNumbers: constants.signals,
  processFeatures: process.features,
  processVersions: process.versions,
  processRevision: process.revision,
};

export const patches: Area["patches"] = {
  "builtins/ProcessObjectInternals": [
    [/^module\.exports\.(?!getStdioWriteStream|getStdinStream|createOnWarning)[^]*?^\}\n/gm, ""],
    ["new fs.WriteStream(", `new ($$classOfStdio(fs, "WriteStream"))(`],
    [`require("node:fs").ReadStream`, `$$classOfStdio(require("node:fs"), "ReadStream")`],
    ["Bun.stdin.stream()", `require("./standardInput").streamOfInput()`],
    ["native.$bunNativePtr", `require("./standardInput").handleOfInput()`],
    ["native.getReader()", `require("./standardInput").lockInputFor(stream)`],
    [/^ *const onConsoleError[^]*?\n    \}\n/m, ""],
    [/\$bindgen\("node_path.bind.ts", "basenamePosix"\)/, "$$prelude.basename"],
  ],
  "internal/fs/streams": [
    ["Bun.file(fd).writer()", `require("./sinks").sinkOf(fd, fastPath === "tty")`],
    [/\$peekPromiseStatus\(maybePromise\)/, "$$prelude.stateOfPromise(maybePromise)[0]"],
    [/\$peekPromiseSettledValue\(maybePromise\)/, "$$prelude.stateOfPromise(maybePromise)[1]"],
    [/\$pokePromiseAsHandled\(maybePromise\)/, "maybePromise.catch(() => {})"],
  ],
  "node:child_process": [
    // That of a worker of node:cluster is the engine's.
    [/^  ChildProcess,$/m, `ChildProcess: $$standsFor(ChildProcess, "node:child_process.ChildProcess"),`],
    [/\bBun\.(?=(spawn\w*))/g, `($$checkOriginal("functions of child_process", "Bun.$1"), require("./spawn")).`],
    ["handle?.[fdToStdioName(i)]", `handle && require("./spawn").outputOf(handle, i)`],
    [`require("internal/streams/native-readable").constructNativeReadable`, `require("./pipes").readableOf`],
    [`require("internal/util/inspect")`, `require("node:util")`],
    [/\$bindgen\(.*"etimedoutErrorCode"\)/, "() => -110"],
    [/\$bindgen\(.*"enobufsErrorCode"\)/, "() => -105"],
    [/\$ERR_CHILD_PROCESS_STDIO_MAXBUFFER/g, `require("./spawn").overflowError`],
  ],
  // Only a function of the engine's own can have an accessor for its prototype.
  "node:tty": [
    [`Object.defineProperty(ReadStream, "prototype", prototypeOfReadStream)`, "prototypeOfReadStream.get()"],
    [/^Object\.defineProperty\(WriteStream, "prototype", /m, "const prototypeOfWriteStream = ("],
    [
      /^  WriteStream,$/m,
      `get WriteStream() { return prototypeOfWriteStream.get(), tty.WriteStream = WriteStream; },
      set WriteStream(value) { Reflect.defineProperty(tty, "WriteStream", { value, writable: true }); },`,
    ],
    // For sinkOf.
    ["fastPath: true", `fastPath: "tty"`],
  ],
  "internal/repl/node-inspect": [
    [`require("internal/util/inspect")`, `require("node:util")`],
    ["= Bun.stripANSI", "= text => Bun.stripANSI(text)"],
    [/\$newCppFunction\(.*\)/, "text => Bun.stringWidth(text)"],
  ],
  "internal/repl/node-primordials": [
    [
      `require("internal/primordials")`,
      "{ SafeSet: Set, SafeStringIterator: iteratorOf, SafeArrayIterator: iteratorOf };\nfunction iteratorOf(x) { return x[Symbol.iterator](); }",
    ],
  ],
};
