import { readFileSync } from "node:fs";
import { join } from "node:path";
import { constants } from "node:zlib";
import type { Area } from "../../src/system";

export const compiles = ["node:stream/consumers", "node:stream/web", "node:timers/promises"];

export const patches: Area["patches"] = {
  // The class is the prelude's.
  "node/events": [
    [/(var defaultMaxListeners.*)[^]*(?=async function once\()/, "$1\n"],
    [/(?<=const AsyncIteratorPrototype = ).*/, "Object.prototype;"],
    [/const getEventListenersForEventTarget[^]*(?=function eventTargetAgnosticRemoveListener)/, ""],
    [/const promise = \$newPromise\(\)/, "const { promise, resolve, reject } = Promise.withResolvers()"],
    [/\$(resolve|reject)Promise\w*\(promise, /g, "$1("],
    [/function checkListener[^]*/, "module.exports = { on, once };\n"],
  ],
  "internal/fixed_queue": [[/\$newArrayWithSize/g, "new Array"]],
  "node:timers/promises": [[/globalThis\.(\w+)/g, `require("./signals").timers.$1`]],
  "internal/webstreams_adapters": [
    [`require("internal/primordials")`, `require("./adapters")`],
    [/\$bindgen\([^)]*"normalizeEncoding"\)/, `require("./adapters").normalizeEncoding`],
    [
      "$processBindingConstants.zlib",
      JSON.stringify(Object.fromEntries(Object.entries(constants).filter(([, value]) => value < 0))),
    ],
    [/const nativeReadable = .*/, "const nativeReadable = undefined;"],
  ],
};

const headerNames = readFileSync(join(import.meta.dir, "../../../../src/jsc/webcore/FetchHeaders.bind.ts"), "utf8");
export const data = {
  /** With the spelling that they are sent in. */
  knownHeaders: ` ${headerNames.match(/(?<=^  ")[\w-]+(?=",$)/gm)!.join(" ")} `,
  userAgent: navigator.userAgent,
  exceptionConstants: Object.keys(DOMException).join(" "),
};
