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
  "node/worker_threads#emitter": [
    [/^[^]*(?=function injectFakeEmitter)/, "const SafeMap = Map;\n"],
    [/(?<=\n\})\n[^]*/, "\nmodule.exports = { injectFakeEmitter };\n"],
  ],
  // For threads.js. A worker that only the engine can run needs the engine's ports. A static one has its own descriptors.
  "node/worker_threads": [
    [/function isJSTransferableMarker[^]*(?=const kRestoreJSTransferables)/, ""],
    [/function packJSTransferables[^]*unpackJSTransferables\(_workerData\)/, "let workerData = _workerData"],
    [
      "options = packJSTransferables(options);",
      `var isStatic = !!require("./workers").scriptOf(filename, options);
      const MessageChannel = require("./threadPorts")[isStatic ? "MessageChannel" : "ChannelOfEngine"];`,
    ],
    [
      `const { Console } = require("node:console")`,
      `const Console = (require("./consoles"), $provided("console.Console"))`,
    ],
    ["channel.portToWorker", "isStatic ? $& : new MessageChannel().port2"],
    [/this\.#messagingThreadId = this\.#worker\.threadId;\n.*/, "if (isStatic) { $& }"],
    [/require\("internal\/trace_events"\).*/, ""],
  ],
  "internal/worker/messaging": [[/Atomics\.store\(status, (\w+), (\w+)\)/g, "status[$1] = $2"]],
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
  "internal/streams/native-readable": [
    [/\$newCppFunction\([^)]*\)/, `require("./adapters").transferToNativeReadable`],
    [/\$putByIdDirectPrivate\(.*/, `require("./adapters").handles.set(stream, bunNativePtr);`],
    [/(\w+)\.\$bunNativePtr/g, `require("./adapters").handles.get($1)`],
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
