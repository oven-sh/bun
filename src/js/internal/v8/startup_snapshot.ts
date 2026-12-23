// The callbacks are ordinary state of this module, so the snapshot carries them like the rest of the heap.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/v8/startup_snapshot.js
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/mksnapshot.js
const { validateFunction } = require("internal/validators");
const isBuildingSnapshot: () => boolean = $newCppFunction("StartupSnapshot.cpp", "jsFunctionIsBuildingSnapshot", 0);
const startedAsNode = $bindgen("node_options_binding.bind.ts", "startedAsNode");

type Callback = [callback: Function, data: unknown];
const serializeCallbacks: Callback[] = [];
const deserializeCallbacks: Callback[] = [];
let deserializeMain: Callback | undefined;

const { shift } = Array.prototype;

function runCallbacks(callbacks: Callback[]) {
  while (callbacks.length !== 0) {
    const { 0: callback, 1: data } = shift.$call(callbacks);
    callback(data);
  }
}

function compileBuilder(source: string, filename: string) {
  const { compileFunction } = $cpp("NodeVM.cpp", "Bun::createNodeVMBinding") as typeof import("node:vm");
  if (source.startsWith("#!")) source = "//" + source.slice(2);
  try {
    return compileFunction(source, ["require", "__filename", "__dirname"], { filename });
  } catch (error) {
    try {
      // Without parameters, the error is a SyntaxError whose stack starts with its position.
      compileFunction(source, [], { filename });
    } catch (syntaxError: any) {
      // Bun prints the frames of a stack only.
      if (!startedAsNode()) syntaxError.message += ` at ${syntaxError.stack.split("\n", 1)[0]}`;
      throw syntaxError;
    }
    throw error;
  }
}

const verifiedModules = new Set([
  "assert",
  "assert/strict",
  "buffer",
  "console",
  "constants",
  "crypto",
  "diagnostics_channel",
  "dns",
  "events",
  "fs",
  "fs/promises",
  "net",
  "os",
  "path",
  "path/posix",
  "path/win32",
  "process",
  "punycode",
  "querystring",
  "stream",
  "stream/promises",
  "string_decoder",
  "sys",
  "timers",
  "timers/promises",
  "url",
  "util",
  "util/types",
  "v8",
  "zlib",
]);
const warnedModules = new Set<string>();
const { getBuiltinModule } = process;

function requireForUserSnapshot(id: string) {
  if (isBuildingSnapshot() && require("node:module").isBuiltin(id)) {
    const name = id.startsWith("node:") ? id.slice(5) : id;
    if (!verifiedModules.$has(name) && !warnedModules.$has(name)) {
      warnedModules.$add(name);
      // Without Node's last line, which points to its issue tracker.
      process.emitWarning(
        `It's not yet fully verified whether built-in module "${id}" works in user snapshot builder scripts.\n` +
          "It may still work in some cases, but in other cases certain run-time states may be out-of-sync after snapshot deserialization.",
      );
    }
  }
  const exports = getBuiltinModule(id);
  if (exports === undefined) {
    const error: any = new Error(`Cannot find module '${id}'. `);
    error.code = "MODULE_NOT_FOUND";
    throw error;
  }
  return exports;
}

let initialStackTraceLimit: PropertyDescriptor | undefined;

export default {
  addSerializeCallback(callback, data) {
    validateFunction(callback, "callback");
    $arrayPush(serializeCallbacks, [callback, data]);
  },
  addDeserializeCallback(callback, data) {
    validateFunction(callback, "callback");
    $arrayPush(deserializeCallbacks, [callback, data]);
  },
  setDeserializeMainFunction(callback, data) {
    validateFunction(callback, "callback");
    if (deserializeMain) {
      throw $ERR_DUPLICATE_STARTUP_SNAPSHOT_MAIN_FUNCTION("Deserialize main function is already configured.");
    }
    deserializeMain = [callback, data];
  },
  hasDeserializeMain: () => deserializeMain !== undefined,
  runBuilder(source: string) {
    initialStackTraceLimit = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit");
    const { resolve, dirname } = require("node:path");
    const filename = resolve(process.argv[1]);
    const main = compileBuilder(source, filename);
    if (!startedAsNode()) {
      return void main(requireForUserSnapshot, filename, dirname(filename));
    }
    try {
      main(requireForUserSnapshot, filename, dirname(filename));
    } catch (error: any) {
      // Node.js prints what ends the builder without the code in brackets.
      if (Error.isError(error) && typeof error.stack === "string" && typeof (error as any).code === "string") {
        error.stack = error.stack.replace(`${error.name} [${(error as any).code}]`, error.name);
      }
      throw error;
    }
  },
  runSerializeCallbacks() {
    runCallbacks(serializeCallbacks);
    const initial = initialStackTraceLimit;
    if (!initial) return;
    initialStackTraceLimit = undefined;
    const current = Object.getOwnPropertyDescriptor(Error, "stackTraceLimit");
    if (!current || ["value", "configurable", "writable", "enumerable"].every(key => current[key] === initial[key]))
      return;
    (process as any)._rawDebug(
      "Error.stackTraceLimit has been modified by the snapshot builder script.\n" +
        "It will be preserved after snapshot deserialization and override --stack-trace-limit passed into the deserialized application.\n" +
        "To allow --stack-trace-limit override in the deserialized application, delete Error.stackTraceLimit.",
    );
  },
  runDeserializeCallbacks() {
    runCallbacks(deserializeCallbacks);
  },
  runDeserializeMain() {
    const { 0: callback, 1: data } = deserializeMain!;
    callback(data);
  },
};
