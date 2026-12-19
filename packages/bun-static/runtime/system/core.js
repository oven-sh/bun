// What most modules of src/js need of native code.

const nothing = () => {};
$provide("NodeAsyncHooks.cpp:jsSetAsyncHooksEnabled", nothing);
$provide("ModuleGraph.cpp:jsFunctionIsFrameOfStoppedModuleGraph", nothing);
$provide("ModuleGraph.cpp:jsFunctionModuleGraphOfFrame", nothing);
$provide("ModuleGraph.cpp:jsFunctionModuleGraphFrameOfFrame", nothing);
$provide("BunProcess.cpp:jsFunctionReportUncaughtException", $prelude.report);
$provide("reportError", $prelude.reportAndGoOn);
$provideLazily("Bun.fileURLToPath", () => require("support").$fileURLToPath);
$provideLazily("node:timers.promises", () => require("node:timers/promises"));
$provideLazily("node:util/types", () => require("node:util").types);
$provide("process.getBuiltinModule", function getBuiltinModule(name) {
  return (typeof name === "string" && $prelude.knownModule(name)) || $prelude.engine("module", name);
});
$provide("node:module.createRequire", function createRequire(path) {
  const real = $prelude.original("node:module.createRequire")(path);
  const load = (...args) => (typeof args[0] === "string" && $prelude.knownModule(args[0])) || real(...args);
  Object.defineProperties(load, Object.getOwnPropertyDescriptors(real));
  return Object.setPrototypeOf(load, Object.getPrototypeOf(real));
});
$provideLazily("node:util.promisify", () => {
  const { promisify: ours } = require("internal/promisify");
  const promisify = f =>
    ($prelude.comesFromHost(f) && ![setTimeout, setImmediate].includes(f)
      ? $prelude.original("node:util.promisify")
      : ours)(f);
  return Object.assign(promisify, ours);
});

/** The engine looks at whatever fails the test, and words the error. */
const validator =
  (name, test, result = nothing) =>
  (...args) =>
    test(...args) ? result(...args) : $engineNative(`node_validators.bind.ts:${name}`)(...args);
const isBetween = (x, least, most) => typeof x === "number" && !(x < least || x > most);
const isInteger = (x, least, most) => Number.isSafeInteger(x) && isBetween(x, least, most);
const isGiven = x => x !== undefined && x === x;
$provide(
  "node_validators.bind.ts:validateObject",
  validator("validateObject", (x, _, flags) =>
    x === null
      ? flags & 1
      : Array.isArray(x)
        ? flags & 2
        : typeof x === "object" || (typeof x === "function" && flags & 4),
  ),
);
$provide(
  "node_validators.bind.ts:validateInteger",
  validator("validateInteger", (x, _, least, most) => isInteger(x, least, most)),
);
$provide(
  "node_validators.bind.ts:validateNumber",
  validator("validateNumber", (x, _, least, most) => x === x && isBetween(x, least, most)),
);
$provide(
  "node_validators.bind.ts:validateFiniteNumber",
  validator("validateFiniteNumber", x => !isGiven(x) || Number.isFinite(x), isGiven),
);
$provide(
  "node_validators.bind.ts:checkRangesOrGetDefault",
  validator(
    "checkRangesOrGetDefault",
    (x, _, least, most) => !isGiven(x) || (Number.isFinite(x) && isBetween(x, least, most)),
    (x, ...rest) => (isGiven(x) ? x : rest[3]),
  ),
);
$provide(
  "node_validators.bind.ts:validatePort",
  validator(
    "validatePort",
    (x, _, allowsZero = true) => isInteger(typeof x === "string" && x.trim() ? +x : x, +!allowsZero, 65535),
    x => x | 0,
  ),
);
$provide(
  "node_validators.bind.ts:validateAbortSignal",
  validator("validateAbortSignal", x => x === undefined || (typeof x === "object" && x && "aborted" in x)),
);
$provide(
  "node_validators.bind.ts:validateArray",
  validator("validateArray", (x, _, least = 0) => Array.isArray(x) && x.length >= least),
);
$provide(
  "node_validators.bind.ts:validateInt32",
  validator("validateInt32", (x, _, least = -(2 ** 31), most = 2 ** 31 - 1) => isInteger(x, least, most)),
);
$provide(
  "node_validators.bind.ts:validateUint32",
  validator("validateUint32", (x, _, isPositive) => isInteger(x, +!!isPositive, 2 ** 32 - 1)),
);
$provide(
  "node_validators.bind.ts:validateEncoding",
  validator(
    "validateEncoding",
    (x, encoding) => typeof x === "string" && !$isObject(encoding) && !(x.length & 1 && /^hex$/i.test(encoding)),
  ),
);
$provide(
  "node_validators.bind.ts:validateBuffer",
  validator("validateBuffer", x => ArrayBuffer.isView(x)),
);
$provide(
  "node_validators.bind.ts:validateOneOf",
  validator("validateOneOf", (x, _, choices) => choices.includes(x)),
);
