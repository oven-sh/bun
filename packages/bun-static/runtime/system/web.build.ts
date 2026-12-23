import { readFileSync } from "node:fs";
import { join } from "node:path";
import { constants } from "node:zlib";
import type { Area } from "../../src/system";

export const unshared = ["thirdparty:node-fetch", "thirdparty:isomorphic-fetch", "node:undici"];
export const compiles = ["node:stream/consumers", "node:stream/web", "node:timers/promises", ...unshared];

export const patches: Area["patches"] = {
  // The class is the prelude's.
  "node/events": [
    [/(var defaultMaxListeners.*)[^]*(?=async function once\()/, "$1\n"],
    [/const getEventListenersForEventTarget[^]*(?=function eventTargetAgnosticRemoveListener)/, ""],
    [/const promise = \$newPromise\(\)/, "const { promise, resolve, reject } = Promise.withResolvers()"],
    [/\$(resolve|reject)Promise\w*\(promise, /g, "$1("],
    [/function checkListener[^]*/, "module.exports = { on, once };\n"],
  ],
  // Only what it adds to MessagePort.
  "node/worker_threads": [
    [/^[^]*(?=function injectFakeEmitter)/, "const SafeMap = Map;\n"],
    [/(?<=\n\})\n[^]*/, "\nmodule.exports = { injectFakeEmitter };\n"],
  ],
  // That module brings in all of crypto. A program without it has no Agent but the engine's or its own.
  "thirdparty:node-fetch": [
    [`require("internal/tls")`, `$optional("internal/tls")`],
    [
      "const tls = tlsFromAgent(",
      `if (!$optional("internal/tls")) return $prelude.engine("module", "node-fetch")(url, init); $&`,
    ],
  ],
  "node:stream/consumers": [["new Blob(", `new (require("./blobs").Blob)(`]],
  "internal/fixed_queue": [[/\$newArrayWithSize/g, "new Array"]],
  "node:timers/promises": [[/globalThis\.(\w+)/g, `require("./signals").timers.$1`]],
  "internal/streams/native-readable": [
    [/\$newCppFunction\([^)]*\)/, `require("./adapters").transferToNativeReadable`],
    [/\$putByIdDirectPrivate\(.*/, `require("./interfaces").hide(stream, "$$bunNativePtr", bunNativePtr);`],
  ],
  "internal/webstreams_adapters": [
    [`require("internal/primordials")`, `require("./adapters")`],
    [/\$bindgen\([^)]*"normalizeEncoding"\)/, `require("./adapters").normalizeEncoding`],
    [
      "$processBindingConstants.zlib",
      JSON.stringify(Object.fromEntries(Object.entries(constants).filter(([, value]) => value < 0))),
    ],
    [
      "const nativeReadable =",
      `$& require("./adapters").readableInEngine(readableStream, { highWaterMark, encoding, objectMode, signal }) ??`,
    ],
    ["readableStream.$bunNativePtr !== undefined", `require("./adapters").claimNativeStream(readableStream)`],
    ["? readableStream.getReader() :", `? require("./adapters").readerOfNativeStream(readableStream) :`],
  ],
};

const headerNames = readFileSync(join(import.meta.dir, "../../../../src/jsc/webcore/FetchHeaders.bind.ts"), "utf8");
const knownHeaders = ` ${headerNames.match(/(?<=^  ")[\w-]+(?=",$)/gm)!.join(" ")} `;
export const data = {
  /** With the spelling that they are sent in. */
  knownHeaders,
  knownHeaderKeys: knownHeaders.toLowerCase(),
  userAgent: navigator.userAgent,
  exceptionConstants: Object.keys(DOMException).join(" "),
};
