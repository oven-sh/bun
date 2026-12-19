// Hardcoded module "node:child_process"
const EventEmitter = require("node:events");
const { asyncWrap, kHandle, builtinChannel, ErrnoException, reportUncaughtException } = require("internal/shared");
const {
  kBunEnv,
  markAsChildProcessOptions,
  parseEnvPairs,
  spawnSync: originalBindingSpawn,
  toPlatformSignal,
} = require("internal/spawn");
const activeResources = IS_COMPILED_AHEAD_OF_TIME ? undefined : require("internal/process/active_resources");
const {
  validateBoolean,
  validateFunction,
  validateInt32,
  validateInteger,
  validateNumber,
  validateString,
  validateAbortSignal,
  validateArray,
  validateObject,
  validateOneOf,
} = require("internal/validators");

var ObjectCreate = Object.create;
var ObjectAssign = Object.assign;
const ObjectKeys = Object.keys;
var BufferConcat = Buffer.concat;
var BufferIsEncoding = Buffer.isEncoding;
const BufferPrototypeUtf8Slice = Buffer.prototype.utf8Slice;

var kEmptyObject = ObjectCreate(null);
let signals;
function getSignals() {
  return (signals ??= require("node:os").constants.signals);
}

var ArrayPrototypeJoin = Array.prototype.join;
var ArrayPrototypeIncludes = Array.prototype.includes;
var ArrayPrototypeSlice = Array.prototype.slice;
var ArrayPrototypeUnshift = Array.prototype.unshift;
const ArrayPrototypeFilter = Array.prototype.filter;
const ArrayPrototypeSort = Array.prototype.sort;
const StringPrototypeToUpperCase = String.prototype.toUpperCase;
const ArrayPrototypePush = Array.prototype.push;
const ArrayPrototypeLastIndexOf = Array.prototype.lastIndexOf;
const ArrayPrototypeSplice = Array.prototype.splice;

var ArrayBufferIsView = ArrayBuffer.isView;

var ObjectHasOwn = Object.hasOwn;
var StringPrototypeIncludes = String.prototype.includes;
const StringPrototypeIndexOf = String.prototype.indexOf;
const StringPrototypeSplit: (separator: string) => string[] = String.prototype.split;
const RegExpPrototypeExec = RegExp.prototype.exec;
var StringPrototypeStartsWith = String.prototype.startsWith;
var Uint8ArrayPrototypeIncludes = Uint8Array.prototype.includes;

// Not the globals, which user code can replace: https://github.com/nodejs/node/blob/v26.12.1/lib/child_process.js#L76
const setTimeout: typeof globalThis.setTimeout = $newCppFunction("node/NodeTimers.cpp", "functionSetTimeout", 1);
const clearTimeout: typeof globalThis.clearTimeout = $newCppFunction("node/NodeTimers.cpp", "functionClearTimeout", 1);
const setImmediate = $newCppFunction("node/NodeTimers.cpp", "functionSetImmediate", 1);
const setNativeImmediate = $newCppFunction("node/NodeTimers.cpp", "functionSetNativeImmediate", 1);

const MAX_BUFFER = 1024 * 1024;

const childProcessChannel = builtinChannel("child_process");
const spawnStartChannel = builtinChannel("tracing:child_process.spawn:start");
const spawnEndChannel = builtinChannel("tracing:child_process.spawn:end");
const spawnErrorChannel = builtinChannel("tracing:child_process.spawn:error");

interface ExecException extends Error {
  cmd?: string;
}

interface ExecResult {
  stdout: string | Buffer;
  stderr: string | Buffer;
}

interface ExecPromiseWithResolvers extends PromiseWithResolvers<ExecResult> {
  promise: Promise<ExecResult> & { child?: ChildProcess };
}

interface SpawnSyncResult {
  signal: string | null;
  status: number | null;
  output: (Buffer | string | null | undefined)[] | null;
  pid: number;
  stdout?: Buffer | string | null;
  stderr?: Buffer | string | null;
  error?: SystemError;
}

const kFromNode = Symbol("kFromNode");

// Sections:
// 1. Exported child_process functions
// 2. child_process helpers
// 3. ChildProcess "class"
// 4. ChildProcess helpers
// 5. Validators
// 6. Random utilities
// 7. Node errors / error polyfills

// TODO:
// Port rest of node tests
// Fix exit codes with Bun.spawn
// ------------------------------
// Fix errors
// Support file descriptors being passed in for stdio
// ------------------------------
// TODO: Look at Pipe to see if we can support passing Node Pipe objects to stdio param

// stdio <Array> | <string> Child's stdio configuration (see options.stdio).
// Support wrapped ipc types (e.g. net.Socket, dgram.Socket, TTY, etc.)
// IPC FD passing support

// From node child_process docs(https://nodejs.org/api/child_process.html#optionsstdio):
// 'ipc': Create an IPC channel for passing messages/file descriptors between parent and child.
// A ChildProcess may have at most one IPC stdio file descriptor. Setting this option enables the subprocess.send() method.
// If the child is a Node.js process, the presence of an IPC channel will enable process.send() and process.disconnect() methods,
// as well as 'disconnect' and 'message' events within the child.

//------------------------------------------------------------------------------
// Section 1. Exported child_process functions
//------------------------------------------------------------------------------

// Copyright Joyent, Inc. and other Node contributors.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.

/**
 * Spawns a new process using the given `file`.
 * @param {string} file
 * @param {string[]} [args]
 * @param {{
 *   cwd?: string;
 *   env?: Record<string, string>;
 *   argv0?: string;
 *   stdio?: Array | string;
 *   detached?: boolean;
 *   uid?: number;
 *   gid?: number;
 *   serialization?: string;
 *   shell?: boolean | string;
 *   windowsHide?: boolean;
 *   windowsVerbatimArguments?: boolean;
 *   signal?: AbortSignal;
 *   timeout?: number;
 *   killSignal?: string | number;
 *   }} [options]
 * @returns {ChildProcess}
 */
function spawn(file, args, options) {
  options = normalizeSpawnArguments(file, args, options);
  const windowsBatchFileError = options.windowsBatchFileError;
  if (windowsBatchFileError) throw windowsBatchFileError;
  validateTimeout(options.timeout);
  validateAbortSignal(options.signal, "options.signal");
  const killSignal = sanitizeKillSignal(options.killSignal);
  const child = new ChildProcess();

  $debug("spawn", options);
  options[kFromNode] = true;
  if (child.spawn !== originalChildProcessSpawn) exposeEnvPairs(options);
  child.spawn(options);

  const timeout = options.timeout;
  if (timeout && timeout > 0) {
    let timeoutId: Timer | null = setTimeout(() => {
      if (timeoutId) {
        timeoutId = null;

        try {
          child.kill(killSignal);
        } catch (err) {
          child.emit("error", err);
        }
      }
    }, timeout);

    const clear = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };
    // Node clears on 'close' alone (https://github.com/nodejs/node/blob/v26.12.1/lib/child_process.js#L874-L880). Here 'exit' is not always followed by 'close'.
    child.once("exit", clear);
    child.once("close", clear);
  }

  const signal: AbortSignal | undefined = options.signal;
  if (signal) {
    if (signal.aborted) {
      process.nextTick(onAbortListener);
    } else {
      signal.addEventListener("abort", onAbortListener, { once: true });
      const remove = () => signal.removeEventListener("abort", onAbortListener);
      child.once("exit", remove);
      child.once("close", remove);
    }

    function onAbortListener() {
      abortChildProcess(child, killSignal, signal!.reason);
    }
  }
  return child;
}

/**
 * Spawns the specified file as a shell.
 * @param {string} file
 * @param {string[]} [args]
 * @param {{
 *   cwd?: string;
 *   env?: Record<string, string>;
 *   encoding?: string;
 *   timeout?: number;
 *   maxBuffer?: number;
 *   killSignal?: string | number;
 *   uid?: number;
 *   gid?: number;
 *   windowsHide?: boolean;
 *   windowsVerbatimArguments?: boolean;
 *   shell?: boolean | string;
 *   signal?: AbortSignal;
 *   }} [options]
 * @param {(
 *   error?: Error,
 *   stdout?: string | Buffer,
 *   stderr?: string | Buffer
 *   ) => any} [callback]
 * @returns {ChildProcess}
 */
type ExecCallback = (error: ExecException | null, stdout: string | Buffer, stderr: string | Buffer) => unknown;

function execFile(file, args, options?, callback?: ExecCallback) {
  ({ file, args, options, callback } = normalizeExecFileArgs(file, args, options, callback));

  options = {
    __proto__: null,
    encoding: "utf8",
    timeout: 0,
    maxBuffer: MAX_BUFFER,
    killSignal: "SIGTERM",
    cwd: null,
    env: null,
    shell: false,
    ...options,
  };

  const maxBuffer = options.maxBuffer;

  // Validate the timeout, if present.
  validateTimeout(options.timeout);

  // Validate maxBuffer, if present.
  validateMaxBuffer(maxBuffer);

  options.killSignal = sanitizeKillSignal(options.killSignal);

  const child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    killSignal: options.killSignal,
    uid: options.uid,
    gid: options.gid,
    cgroup: options.cgroup,
    windowsHide: options.windowsHide,
    windowsVerbatimArguments: options.windowsVerbatimArguments,
    shell: options.shell,
    signal: options.signal,
  });

  let encoding;
  const _stdout: (string | Buffer)[] = [];
  const _stderr: (string | Buffer)[] = [];
  const optionsEncoding = options.encoding;
  if (optionsEncoding !== "buffer" && BufferIsEncoding(optionsEncoding)) {
    encoding = optionsEncoding;
  } else {
    encoding = null;
  }
  let killed = false;
  let exited = false;
  let timeoutId;

  let ex: ExecException | null = null;

  let cmd = file;

  function exitHandler(code = 0, signal?: number | null) {
    if (exited) return;
    exited = true;

    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }

    if (!callback) return;

    // merge chunks
    let stdout;
    let stderr;
    if (encoding || child.stdout?.readableEncoding) {
      stdout = ArrayPrototypeJoin.$call(_stdout, "");
    } else {
      stdout = BufferConcat(_stdout as Buffer[]);
    }

    if (encoding || child.stderr?.readableEncoding) {
      stderr = ArrayPrototypeJoin.$call(_stderr, "");
    } else {
      stderr = BufferConcat(_stderr as Buffer[]);
    }

    if (!ex && code === 0 && signal === null) {
      callback(null, stdout, stderr);
      return;
    }

    if (args?.length) cmd += ` ${ArrayPrototypeJoin.$call(args, " ")}`;
    if (!ex) {
      const { getSystemErrorName } = require("node:util");
      let message = `Command failed: ${cmd}`;
      if (stderr) message += `\n${stderr}`;
      ex = genericNodeError(message, {
        code: code < 0 ? getSystemErrorName(code) : code,
        killed: child.killed || killed,
        signal: signal,
      });
    }

    ex.cmd = cmd;
    callback(ex, stdout, stderr);
  }

  function errorHandler(e) {
    ex = e;

    const { stdout, stderr } = child;

    if (stdout) stdout.destroy();
    if (stderr) stderr.destroy();

    exitHandler();
  }

  function kill() {
    const { stdout, stderr } = child;

    if (stdout) stdout.destroy();
    if (stderr) stderr.destroy();

    killed = true;
    try {
      child.kill(options.killSignal);
    } catch (e) {
      ex = e as Error;
      exitHandler();
    }
  }

  const optionsTimeout = options.timeout;
  if (optionsTimeout > 0) {
    timeoutId = setTimeout(function delayedKill() {
      timeoutId = null;
      kill();
    }, optionsTimeout);
    // Past 'exit' the deadline only bounds the wait for 'close', which Bun can lose, so it stops holding the process.
    child.once("exit", () => timeoutId?.unref());
  }

  function addOnDataListener(child_buffer: $Node.Readable, _buffer: (string | Buffer)[], kind: string) {
    if (encoding) child_buffer.setEncoding(encoding);

    let totalLen = 0;
    if (maxBuffer === Infinity) {
      child_buffer.on("data", function onDataNoMaxBuf(chunk: string | Buffer) {
        $arrayPush(_buffer, chunk);
      });
      return;
    }
    child_buffer.on("data", function onData(chunk: string | Buffer) {
      const encoding = child_buffer.readableEncoding;
      if (encoding) {
        const length = Buffer.byteLength(chunk, encoding);
        totalLen += length;

        if (totalLen > maxBuffer) {
          const truncatedLen = maxBuffer - (totalLen - length);
          $arrayPush(_buffer, String.prototype.slice.$call(chunk, 0, truncatedLen));

          ex = $ERR_CHILD_PROCESS_STDIO_MAXBUFFER(kind);
          kill();
        } else {
          $arrayPush(_buffer, chunk);
        }
      } else {
        const length = chunk.length;
        totalLen += length;

        if (totalLen > maxBuffer) {
          const truncatedLen = maxBuffer - (totalLen - length);
          $arrayPush(_buffer, chunk.slice(0, truncatedLen));

          ex = $ERR_CHILD_PROCESS_STDIO_MAXBUFFER(kind);
          kill();
        } else {
          $arrayPush(_buffer, chunk);
        }
      }
    });
  }

  const childStdout = child.stdout;
  if (childStdout) addOnDataListener(childStdout, _stdout, "stdout");
  const childStderr = child.stderr;
  if (childStderr) addOnDataListener(childStderr, _stderr, "stderr");

  child.addListener("close", exitHandler);
  child.addListener("error", errorHandler);

  return child;
}

/**
 * Spawns a shell executing the given command.
 * @param {string} command
 * @param {{
 *   cmd?: string;
 *   env?: Record<string, string>;
 *   encoding?: string;
 *   shell?: string;
 *   signal?: AbortSignal;
 *   timeout?: number;
 *   maxBuffer?: number;
 *   killSignal?: string | number;
 *   uid?: number;
 *   gid?: number;
 *   windowsHide?: boolean;
 *   windowsVerbatimArguments?: boolean;
 *   }} [options]
 * @param {(
 *   error?: Error,
 *   stdout?: string | Buffer,
 *   stderr?: string | Buffer
 *   ) => any} [callback]
 * @returns {ChildProcess}
 */
function exec(command, options, callback) {
  const opts = normalizeExecArgs(command, options, callback);
  return execFile(opts.file, opts.options, opts.callback);
}

const kCustomPromisifySymbol = Symbol.for("nodejs.util.promisify.custom");

const customPromiseExecFunction = (orig: (...args: any[]) => ChildProcess) => {
  const promisified = (...args: unknown[]) => {
    const { resolve, reject, promise }: ExecPromiseWithResolvers = Promise.withResolvers();

    promise.child = orig(...args, (err, stdout, stderr) => {
      if (err !== null) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });

    return promise;
  };
  return Object.defineProperty(promisified, "name", { __proto__: null, value: orig.name, configurable: true });
};

Object.defineProperty(exec, kCustomPromisifySymbol, {
  __proto__: null,
  configurable: true,
  value: customPromiseExecFunction(exec),
});

exec[kCustomPromisifySymbol][kCustomPromisifySymbol] = exec[kCustomPromisifySymbol];

Object.defineProperty(execFile, kCustomPromisifySymbol, {
  __proto__: null,
  configurable: true,
  value: customPromiseExecFunction(execFile),
});

execFile[kCustomPromisifySymbol][kCustomPromisifySymbol] = execFile[kCustomPromisifySymbol];

/**
 * Spawns a new process synchronously using the given `file`.
 * @param {string} file
 * @param {string[]} [args]
 * @param {{
 *   cwd?: string;
 *   input?: string | Buffer | TypedArray | DataView;
 *   argv0?: string;
 *   stdio?: string | Array;
 *   env?: Record<string, string>;
 *   uid?: number;
 *   gid?: number;
 *   timeout?: number;
 *   killSignal?: string | number;
 *   maxBuffer?: number;
 *   encoding?: string;
 *   shell?: boolean | string;
 *   windowsHide?: boolean;
 *   windowsVerbatimArguments?: boolean;
 *   }} [options]
 * @returns {{
 *   pid: number;
 *   output: Array;
 *   stdout: Buffer | string;
 *   stderr: Buffer | string;
 *   status: number | null;
 *   signal: string | null;
 *   error: Error;
 *   }}
 */
function spawnSync(file, args, options?): SpawnSyncResult {
  options = {
    __proto__: null,
    maxBuffer: MAX_BUFFER,
    ...normalizeSpawnArguments(file, args, options),
  };

  if (options.windowsBatchFileError) {
    const error = new SystemError(
      `spawnSync ${options.file} EINVAL`,
      options.file,
      "spawnSync " + options.file,
      -4071,
      "EINVAL",
    );
    error.spawnargs = ArrayPrototypeSlice.$call(options.args, 1);
    return {
      signal: null,
      status: null,
      output: [null, null, null],
      pid: 0,
      stdout: null,
      stderr: null,
      error,
    };
  }

  $debug("spawnSync", options);

  // Validate the timeout, if present.
  validateTimeout(options.timeout);

  // Validate maxBuffer, if present.
  validateMaxBuffer(options.maxBuffer);

  // Validate and translate the kill signal, if present.
  options.killSignal = sanitizeKillSignal(options.killSignal);

  const bunStdio = getBunStdioFromOptions(options.stdio || "pipe");
  const stdio: ReturnType<typeof bunToBindingStdio>[] = (options.stdio = []);
  for (let i = 0; i < bunStdio.length; i++) {
    $arrayPush(stdio, bunToBindingStdio(i in bunStdio ? bunStdio[i] : nodeToBun(undefined!, i), i));
  }

  const { input } = options;
  if (input) {
    if (ArrayBufferIsView(input)) {
      stdio[0].input = input;
    } else if (typeof input === "string") {
      stdio[0].input = Buffer.from(input, options.encoding || "utf8");
    } else {
      throw $ERR_INVALID_ARG_TYPE(`options.stdio[0]`, ["string", "Buffer", "TypedArray", "DataView"], input);
    }
  }

  if (!IS_COMPILED_AHEAD_OF_TIME) return require("internal/shared").childProcessInternals.spawnSync!(options);
  return spawnSyncValidated(options);
}

if (!IS_COMPILED_AHEAD_OF_TIME) require("internal/shared").childProcessInternals.spawnSync = spawnSyncValidated;

function spawnSyncValidated(options): SpawnSyncResult {
  const binding = require("internal/spawn_sync");
  if (binding.spawn !== originalBindingSpawn) exposeEnvPairs(options);
  const result: SpawnSyncResult = binding.spawn(options);

  const { output, error } = result;
  const { encoding } = options;
  if (output && encoding && encoding !== "buffer") {
    for (let i = 0; i < output.length; i++) {
      if (output[i]) output[i] = output[i]!.toString(encoding);
    }
  }

  result.stdout = output?.[1];
  result.stderr = output?.[2];

  if (typeof error === "number") {
    result.error = new ErrnoException(error, "spawnSync " + options.file) as any;
    result.error!.path = options.file;
  }
  if (error) result.error!.spawnargs = ArrayPrototypeSlice.$call(options.args, 1);

  return result;
}

function bunToBindingStdio(item, index: number): { type: string; fd?: number; input?: ArrayBufferView } {
  if (item === "pipe") {
    return { __proto__: null, type: item, readable: index !== 1 && index !== 2, writable: index !== 0 } as any;
  }
  if (typeof item === "number") return { __proto__: null, type: "fd", fd: item } as any;
  if (item === "inherit") return { __proto__: null, type: item, fd: index } as any;
  return { __proto__: null, type: item ?? "ignore" } as any;
}

// Returns the permission flags, each joined to its value as `--flag=value`.
function extractPermissionFlags(flags: readonly string[]) {
  const found: string[] = [];
  for (let i = 0; i < flags.length; i++) {
    let flag = `${flags[i]}`;
    if (RegExpPrototypeExec.$call(/^--(permission|(no[-_])?allow[-_])/, flag) === null) continue;
    if (i + 1 < flags.length && `${flags[i + 1]}`[0] !== "-") flag += `=${flags[++i]}`;
    ArrayPrototypePush.$call(found, flag);
  }
  return found;
}

function parsePermissionFlags(variable: string | undefined) {
  return extractPermissionFlags(StringPrototypeSplit.$call(`${variable}`, " "));
}

function enforcesPermissions(flags: readonly string[]) {
  for (let i = 0; i < flags.length; i++)
    if (StringPrototypeStartsWith.$call(flags[i] + "=", "--permission=")) return true;
  return false;
}

function isStricter(requested: readonly string[], given: readonly string[]) {
  if (!enforcesPermissions(requested)) return false;
  for (let i = 0; i < given.length; i++) if (!ArrayPrototypeIncludes.$call(requested, given[i])) return true;
  for (let i = 0; i < requested.length; i++) {
    if (!ArrayPrototypeIncludes.$call(given, requested[i]) && !StringPrototypeStartsWith.$call(requested[i], "--allow"))
      return true;
  }
  return false;
}

// A module of this executable gets its permissions from the executable and from BUN_OPTIONS, and from nothing else.
function requestsStricterPermissions(execArgv: readonly string[], env) {
  const requested = extractPermissionFlags(execArgv);
  return (
    isStricter(requested, process.permission ? extractPermissionFlags(process.execArgv) : []) ||
    isStricter(parsePermissionFlags(env.NODE_OPTIONS), parsePermissionFlags(process.env.NODE_OPTIONS)) ||
    ((!!process.permission || enforcesPermissions(requested)) &&
      isStricter(parsePermissionFlags(process.env.BUN_OPTIONS), parsePermissionFlags(env.BUN_OPTIONS)))
  );
}

const moduleToForkInExecutable: (
  path: string,
  cwd: string | undefined,
  beBun: string,
) => { ownModule?: string[]; scriptOnDisk?: string; needsBeBun: boolean } | undefined = $bindgen(
  "node_util_binding.bind.ts",
  "moduleToForkInExecutable",
);

/**
 * Spawns a file as a shell synchronously.
 * @param {string} file
 * @param {string[]} [args]
 * @param {{
 *   cwd?: string;
 *   input?: string | Buffer | TypedArray | DataView;
 *   stdio?: string | Array;
 *   env?: Record<string, string>;
 *   uid?: number;
 *   gid?: number;
 *   timeout?: number;
 *   killSignal?: string | number;
 *   maxBuffer?: number;
 *   encoding?: string;
 *   windowsHide?: boolean;
 *   shell?: boolean | string;
 *   }} [options]
 * @returns {Buffer | string}
 */
function execFileSync(file, args, options) {
  ({ file, args, options } = normalizeExecFileArgs(file, args, options));

  const inheritStderr = !options.stdio;
  const ret = spawnSync(file, args, options);

  let retStderr;
  if (inheritStderr && (retStderr = ret.stderr)) process.stderr.write(retStderr);

  const errArgs = [options.argv0 || file];
  ArrayPrototypePush.$apply(errArgs, args);
  const err = checkExecSyncError(ret, errArgs);

  if (err) throw err;

  return ret.stdout;
}

/**
 * Spawns a shell executing the given `command` synchronously.
 * @param {string} command
 * @param {{
 *   cwd?: string;
 *   input?: string | Buffer | TypedArray | DataView;
 *   stdio?: string | Array;
 *   env?: Record<string, string>;
 *   shell?: string;
 *   uid?: number;
 *   gid?: number;
 *   timeout?: number;
 *   killSignal?: string | number;
 *   maxBuffer?: number;
 *   encoding?: string;
 *   windowsHide?: boolean;
 *   }} [options]
 * @returns {Buffer | string}
 */
function execSync(command, options) {
  const opts = normalizeExecArgs(command, options, null);
  const inheritStderr = !opts.options.stdio;

  const ret = spawnSync(opts.file, opts.options);

  let retStderr;
  if (inheritStderr && (retStderr = ret.stderr)) process.stderr.write(retStderr);

  const err = checkExecSyncError(ret, undefined, command);

  if (err) throw err;

  return ret.stdout;
}

function stdioStringToArray(stdio, channel) {
  let options;

  switch (stdio) {
    case "ignore":
    case "overlapped":
    case "pipe":
      options = [stdio, stdio, stdio];
      break;
    case "inherit":
      options = [0, 1, 2];
      break;
    default:
      throw $ERR_INVALID_ARG_VALUE("stdio", stdio);
  }

  if (channel) $arrayPush(options, channel);

  return options;
}

/**
 * Spawns a new Node.js process + fork.
 * @param {string|URL} modulePath
 * @param {string[]} [args]
 * @param {{
 *   cwd?: string;
 *   detached?: boolean;
 *   env?: Record<string, string>;
 *   execPath?: string;
 *   execArgv?: string[];
 *   gid?: number;
 *   serialization?: string;
 *   signal?: AbortSignal;
 *   killSignal?: string | number;
 *   silent?: boolean;
 *   stdio?: Array | string;
 *   uid?: number;
 *   windowsVerbatimArguments?: boolean;
 *   timeout?: number;
 *   }} [options]
 * @returns {ChildProcess}
 */
function fork(modulePath, args: string[] | Record<string, unknown> | null = [], options?) {
  modulePath = getValidatedPath(modulePath, "modulePath");

  // Get options and args arguments.

  if (args == null) {
    args = [];
  } else if (typeof args === "object" && !$isJSArray(args)) {
    options = args;
    args = [];
  } else {
    validateArray(args, "args");
  }

  if (options != null) {
    validateObject(options, "options");
  }
  options = { __proto__: null, ...options, shell: false };
  options.execPath = options.execPath || process.execPath;
  validateArgumentNullCheck(options.execPath, "options.execPath");

  // Prepare arguments for fork:
  let execArgv = options.execArgv || process.execArgv;
  validateArgumentsNullCheck(execArgv, "options.execArgv");

  let processEval;
  if (execArgv === process.execArgv && (processEval = process._eval) != null) {
    const index = ArrayPrototypeLastIndexOf.$call(execArgv, processEval);
    if (index > 0) {
      // Remove the -e switch to avoid fork bombing ourselves.
      execArgv = ArrayPrototypeSlice.$call(execArgv);
      ArrayPrototypeSplice.$call(execArgv, index - 1, 2);
    }
  }

  const env = options.env || process.env;
  const cwd = options.cwd != null ? getValidatedPath(options.cwd, "options.cwd") : undefined;
  const inExecutable =
    typeof modulePath === "string" && options.execPath === process.execPath
      ? moduleToForkInExecutable(
          modulePath,
          isUint8Array(cwd) ? BufferPrototypeUtf8Slice.$call(cwd) : cwd,
          env.BUN_BE_BUN === undefined ? "" : `${env.BUN_BE_BUN}`,
        )
      : undefined;
  const runsThisProgram =
    inExecutable && (inExecutable.ownModule || !(inExecutable.scriptOnDisk || inExecutable.needsBeBun));
  // An executable reads no options from its command line, so the child would run without the restrictions.
  if (runsThisProgram && requestsStricterPermissions(execArgv, env)) {
    throw $ERR_INVALID_ARG_VALUE("options.execArgv", execArgv, "cannot restrict a module of this executable");
  }
  if (inExecutable?.needsBeBun) options.env = { ...env, BUN_BE_BUN: "1" };
  args = [
    ...(inExecutable?.ownModule ?? [...execArgv, inExecutable?.scriptOnDisk ?? modulePath]),
    ...(args as string[]),
  ];

  if (typeof options.stdio === "string") {
    options.stdio = stdioStringToArray(options.stdio, "ipc");
  } else if (!$isJSArray(options.stdio)) {
    // Use a separate fd=3 for the IPC channel. Inherit stdin, stdout,
    // and stderr from the parent if silent isn't set.
    options.stdio = stdioStringToArray(options.silent ? "pipe" : "inherit", "ipc");
  } else if (!ArrayPrototypeIncludes.$call(options.stdio, "ipc")) {
    throw $ERR_CHILD_PROCESS_IPC_REQUIRED("options.stdio");
  }

  return spawn(options.execPath, args, options);
}

//------------------------------------------------------------------------------
// Section 2. child_process helpers
//------------------------------------------------------------------------------
function convertToValidSignal(signal) {
  if (typeof signal === "number" && getSignalsToNamesMapping()[signal]) return signal;

  if (typeof signal === "string") {
    const signalName = getSignals()[StringPrototypeToUpperCase.$call(signal)];
    if (signalName) return signalName;
  }

  throw ERR_UNKNOWN_SIGNAL(signal);
}

function sanitizeKillSignal(killSignal) {
  if (typeof killSignal === "string" || typeof killSignal === "number") {
    return convertToValidSignal(killSignal);
  } else if (killSignal != null) {
    throw $ERR_INVALID_ARG_TYPE("options.killSignal", ["string", "number"], killSignal);
  }
}

let signalsToNamesMapping;
function getSignalsToNamesMapping() {
  if (signalsToNamesMapping !== undefined) return signalsToNamesMapping;

  signalsToNamesMapping = ObjectCreate(null);
  const names = getSignals();
  for (const key in names) {
    signalsToNamesMapping[names[key]] = key;
  }

  return signalsToNamesMapping;
}

function normalizeExecFileArgs(file, args, options, callback?) {
  if ($isJSArray(args)) {
    args = ArrayPrototypeSlice.$call(args);
  } else if (args != null && typeof args === "object") {
    callback = options;
    options = args;
    args = null;
  } else if (typeof args === "function") {
    callback = args;
    options = null;
    args = null;
  }

  if (args == null) {
    args = [];
  }

  if (typeof options === "function") {
    callback = options;
  } else if (options != null) {
    validateObject(options, "options");
  }

  if (options == null) {
    options = kEmptyObject;
  }

  if (callback != null) {
    validateFunction(callback, "callback");
  }

  // Validate argv0, if present.
  const argv0 = options.argv0;
  if (argv0 != null) {
    validateString(argv0, "options.argv0");
    validateArgumentNullCheck(argv0, "options.argv0");
  }

  return { file, args, options, callback };
}

function normalizeExecArgs(command, options, callback) {
  validateString(command, "command");
  validateArgumentNullCheck(command, "command");

  if (typeof options === "function") {
    callback = options;
    options = undefined;
  }

  // Make a shallow copy so we don't clobber the user's options object.
  options = { __proto__: null, ...options };
  options.shell = typeof options.shell === "string" ? options.shell : true;

  return {
    file: command,
    options: options,
    callback: callback,
  };
}

let emittedDEP0190Already = false;
function normalizeSpawnArguments(file, args, options?) {
  validateString(file, "file");
  validateArgumentNullCheck(file, "file");

  if (file.length === 0) throw $ERR_INVALID_ARG_VALUE("file", file, "cannot be empty");

  if ($isJSArray(args)) {
    args = ArrayPrototypeSlice.$call(args);
  } else if (args == null) {
    args = [];
  } else if (typeof args !== "object") {
    throw $ERR_INVALID_ARG_TYPE("args", "object", args);
  } else {
    options = args;
    args = [];
  }

  validateArgumentsNullCheck(args, "args");

  if (options === undefined) options = {};
  else validateObject(options, "options");

  options = { __proto__: null, ...options };
  let cwd = options.cwd;

  // Validate the cwd, if present.
  if (cwd != null) {
    cwd = getValidatedPath(cwd, "options.cwd");
  }

  // Validate detached, if present.
  const detached = options.detached;
  if (detached != null) {
    validateBoolean(detached, "options.detached");
  }

  // Validate the uid, if present.
  const uid = options.uid;
  if (uid != null) {
    validateInt32(uid, "options.uid");
  }

  // Validate the gid, if present.
  const gid = options.gid;
  if (gid != null) {
    validateInt32(gid, "options.gid");
  }

  // Validate the shell, if present.
  const shell = options.shell;
  if (shell != null && typeof shell !== "boolean" && typeof shell !== "string") {
    throw $ERR_INVALID_ARG_TYPE("options.shell", ["boolean", "string"], shell);
  }

  // Validate argv0, if present.
  const argv0 = options.argv0;
  if (argv0 != null) {
    validateString(argv0, "options.argv0");
    validateArgumentNullCheck(argv0, "options.argv0");
  }

  // Validate windowsHide, if present.
  const windowsHide = options.windowsHide;
  if (windowsHide != null) {
    validateBoolean(windowsHide, "options.windowsHide");
  }

  let { windowsVerbatimArguments } = options;
  if (windowsVerbatimArguments != null) {
    validateBoolean(windowsVerbatimArguments, "options.windowsVerbatimArguments");
  }

  let windowsBatchFileError: Error | undefined;
  // Handle shell
  if (shell) {
    validateArgumentNullCheck(shell, "options.shell");
    if (args.length > 0 && !emittedDEP0190Already) {
      process.emitWarning(
        "Passing args to a child process with shell option true can lead to security " +
          "vulnerabilities, as the arguments are not escaped, only concatenated.",
        "DeprecationWarning",
        "DEP0190",
      );
      emittedDEP0190Already = true;
    }

    const command = ArrayPrototypeJoin.$call([file, ...args], " ");
    // As the program has it now: `process.platform` is a constant in this file.
    const { platform } = process;
    // Set the shell, switches, and commands.
    if (platform === "win32") {
      if (typeof shell === "string") file = shell;
      else file = process.env.comspec || "cmd.exe";
      // '/d /s /c' is used only for cmd.exe.
      if (/^(?:.*\\)?cmd(?:\.exe)?$/i.exec(file) !== null) {
        args = ["/d", "/s", "/c", `"${command}"`];
        windowsVerbatimArguments = true;
      } else {
        args = ["-c", command];
      }
    } else {
      if (typeof shell === "string") file = shell;
      else if (platform === "android") file = "/system/bin/sh";
      else file = "/bin/sh";
      args = ["-c", command];
    }
  } else if (process.platform === "win32" && /\.(?:cmd|bat)[\s.]*$/i.exec(file) !== null) {
    // .bat/.cmd files run through cmd.exe, which re-parses argv
    // with shell metacharacter rules. Reject unless the caller explicitly
    // opted into shell semantics. Surface via the returned options so each
    // caller can deliver the error in its API-appropriate shape (synchronous
    // throw for spawn(), `result.error` for spawnSync()).
    windowsBatchFileError = new SystemError(`spawn ${file} EINVAL`, file, "spawn", -4071, "EINVAL");
  }

  // Handle argv0
  if (typeof argv0 === "string") {
    ArrayPrototypeUnshift.$call(args, argv0);
  } else {
    ArrayPrototypeUnshift.$call(args, file);
  }

  let env = options.env || process.env;
  const bunEnv = {};

  // process.env.NODE_V8_COVERAGE always propagates, making it possible to
  // collect coverage for programs that spawn with white-listed environment.
  const coverageDirectory = process.env.NODE_V8_COVERAGE;
  if (
    coverageDirectory &&
    options.env &&
    Object.hasOwn(process.env, "NODE_V8_COVERAGE") &&
    !Object.hasOwn(options.env, "NODE_V8_COVERAGE") &&
    coverageDirectory !== process.env.BUN_INTERNAL_DOTENV_V8_COVERAGE
  ) {
    env.NODE_V8_COVERAGE = coverageDirectory;
  }

  let envKeys: string[] = [];
  for (const key in env) {
    $arrayPush(envKeys, key);
  }

  if (process.platform === "win32") {
    // On Windows env keys are case insensitive. Filter out duplicates, keeping only the first one (in lexicographic order)
    const sawKey = new Set();
    envKeys = ArrayPrototypeFilter.$call(ArrayPrototypeSort.$call(envKeys), key => {
      const uppercaseKey = StringPrototypeToUpperCase.$call(key);
      if (sawKey.has(uppercaseKey)) {
        return false;
      }
      sawKey.add(uppercaseKey);
      return true;
    });
  }

  for (let i = 0; i < envKeys.length; i++) {
    const key = envKeys[i];
    const value = env[key];
    if (value !== undefined) {
      if (
        StringPrototypeIndexOf.$call(key, "\u0000") !== -1 ||
        (typeof value === "string" && StringPrototypeIndexOf.$call(value, "\u0000") !== -1)
      ) {
        validateArgumentNullCheck(key, `options.env['${key}']`);
        validateArgumentNullCheck(value, `options.env['${key}']`);
      }
      bunEnv[key] = value;
    }
  }

  // `options` is the shallow copy made above, so we don't clobber the user's options object.
  options.args = args;
  options.cwd = cwd;
  options.detached = !!detached;
  options[kBunEnv] = bunEnv;
  options.file = file;
  options.windowsHide = !!windowsHide;
  options.windowsVerbatimArguments = !!windowsVerbatimArguments;
  options.argv0 = argv0;
  options.windowsBatchFileError = windowsBatchFileError;
  return options;
}

function checkExecSyncError(ret: SpawnSyncResult, args: string[] | undefined, cmd?: string) {
  let err;
  const retError = ret.error;
  if (retError) {
    err = retError;
    ObjectAssign(err, ret);
    // ObjectAssign copies ret.error onto err, but err IS ret.error,
    // creating a self-referencing cycle (err.error === err). Remove it.
    delete err.error;
  } else if (ret.status !== 0) {
    let msg = "Command failed: ";
    msg += cmd || ArrayPrototypeJoin.$call(args, " ");
    const stderr = ret.stderr;
    if (stderr && stderr.length > 0) msg += `\n${stderr.toString()}`;
    err = genericNodeError(msg, ret);
  }
  return err;
}

/** Code that sees the options before the process starts finds the environment where Node has it, and can change it there. */
function exposeEnvPairs(options) {
  const env = options[kBunEnv];
  if (!env) return;
  const envPairs: string[] = [];
  for (const key of ObjectKeys(env)) $arrayPush(envPairs, `${key}=${env[key]}`);
  options.envPairs = envPairs;
  options[kBunEnv] = undefined;
}

//------------------------------------------------------------------------------
// Section 3. ChildProcess class
//------------------------------------------------------------------------------
type StdioStream = $Node.Readable | $Node.Writable | $Node.Socket;

let isPollingFailedSpawn = false;

function noop() {}

function brokenPipeError() {
  return new ErrnoException(process.binding("uv").UV_EPIPE, "write");
}

function writeToBrokenPipe(_chunk: unknown, _encoding: string, callback: (error: Error) => void) {
  callback(brokenPipeError());
}

class ChildProcess extends EventEmitter {
  #handle: $Bindgen.Subprocess | null | undefined;
  #processWrap: any;
  #hasRef = true;
  #channelHasRef = false;
  #isHandleClosed = false;
  #closesNeeded = 1;
  #closesGot = 0;
  // Pairs of a message and its handle that found no listener. Undefined without a channel.
  #pendingMessages: unknown[] | undefined;

  declare send?: (message, handle?, options?, callback?) => boolean;
  declare disconnect?: () => void;

  signalCode: string | null = null;
  exitCode: number | null = null;
  spawnfile: string | null = null;
  spawnargs;
  pid;
  channel;
  killed = false;

  constructor() {
    super();
    if (childProcessChannel.hasSubscribers) {
      childProcessChannel.publish({ process: this });
    }
  }

  [Symbol.dispose]() {
    if (!this.killed) {
      this.kill();
    }
  }

  #handleOnExit(exitCode, signalCode, err) {
    if (this.#isHandleClosed) return;
    // Node has read the EOF of the channel by now.
    if (this.#pendingMessages) this.#pendingMessages = [];
    if (typeof signalCode === "string") {
      this.signalCode = signalCode;
    } else {
      // A signal with no name (a number from Bun.spawn) is "" in node, which then stores libuv's exit status, 0: https://github.com/nodejs/node/blob/v26.3.0/src/process_wrap.cc#L410
      this.exitCode = typeof signalCode === "number" ? 0 : exitCode;
    }

    // Drain stdio streams
    {
      if (this.#stdin) {
        this.#stdin.destroy();
      } else if (this.#stdioOptions[0] === "pipe") {
        this.#stdioOptions[0] = "destroyed";
      }

      const stdout = this.#stdout,
        stderr = this.#stderr;

      // If there was an error while spawning the subprocess, then we will never have any IO to drain.
      if (err) {
        if (stdout === undefined && this.#stdioOptions[1] === "pipe") this.#stdioOptions[1] = "destroyed";
        if (stderr === undefined && this.#stdioOptions[2] === "pipe") this.#stdioOptions[2] = "destroyed";
      }

      if (stdout === undefined) {
        this.#stdout = this.#getBunSpawnIo(1, true);
      } else if (stdout && this.#stdioOptions[1] === "pipe" && needsFlush(stdout)) {
        stdout.resume?.();
      }

      if (stderr === undefined) {
        this.#stderr = this.#getBunSpawnIo(2, true);
      } else if (stderr && this.#stdioOptions[2] === "pipe" && needsFlush(stderr)) {
        stderr.resume?.();
      }
    }

    const spawnfile = this.spawnfile;
    if (err) {
      if (spawnfile) err.path = spawnfile;
      err.spawnargs = ArrayPrototypeSlice.$call(this.spawnargs, 1);
      err.pid = this.pid;
      this.emit("error", err);
    } else if (exitCode < 0) {
      const err = new SystemError(
        `Spawned process exited with error code: ${exitCode}`,
        undefined,
        "spawn",
        "EUNKNOWN",
        "ERR_CHILD_PROCESS_UNKNOWN_ERROR",
      );
      err.pid = this.pid;

      if (spawnfile) err.path = spawnfile;

      err.spawnargs = ArrayPrototypeSlice.$call(this.spawnargs, 1);
      this.emit("error", err);
    }

    this.emit("exit", this.exitCode, this.signalCode);

    this.#maybeClose();
  }

  #getBunSpawnIo(i: 0, autoResume?: boolean): $Node.Writable | null | undefined;
  #getBunSpawnIo(i: 1 | 2, autoResume?: boolean): $Node.Readable | null | undefined;
  #getBunSpawnIo(i: number, autoResume?: boolean): StdioStream | null | undefined;
  #getBunSpawnIo(i: number, autoResume = false) {
    if ($debug && this.#handle === null) {
      $debug("ChildProcess: getBunSpawnIo: this.#handle is null. This means the subprocess already exited");
    }

    const handle = this.#handle;
    const io = this.#stdioOptions[i];
    if (!handle && io === "pipe" && this.#createBrokenPipe) return this.#createBrokenPipe(i);
    switch (i) {
      case 0: {
        switch (io) {
          case "pipe": {
            const stdin = handle?.stdin;

            if (!stdin) {
              // This can happen if the process was already killed.
              const Writable = require("internal/streams/writable");
              const stream = new Writable({
                write(chunk, encoding, callback) {
                  // Gracefully handle writes - stream acts as if it's ended
                  if (callback) callback();
                  return false;
                },
              });
              // Mark as destroyed to indicate it's not usable
              stream.destroy();
              return stream;
            }
            return createStdin(stdin as $Node.FileSink);
          }
          case "inherit":
            return null;
          case "destroyed": {
            const Writable = require("internal/streams/writable");
            const stream = new Writable({
              write(chunk, encoding, callback) {
                // Gracefully handle writes - stream acts as if it's ended
                if (callback) callback();
                return false;
              },
            });
            // Mark as destroyed to indicate it's not usable
            stream.destroy();
            return stream;
          }
          case "undefined":
            return undefined;
          default:
            return null;
        }
      }
      case 2:
      case 1: {
        switch (io) {
          case "pipe": {
            const value = handle?.[fdToStdioName(i as 1 | 2)!];
            // This can happen if the process was already killed.
            if (!value) {
              const Readable = require("internal/streams/readable");
              const stream = new Readable({ read() {} });
              // Mark as destroyed to indicate it's not usable
              stream.destroy();
              return stream;
            }

            const pipe: $Node.Readable & { _handle?: OutputPipe | null } =
              require("internal/streams/native-readable").constructNativeReadable(
                value as ReadableStream,
                {},
                // Most children write a few lines, or nothing.
                2048,
              );
            pipe._handle = new OutputPipe(pipe);
            pipe._read = readOutputPipe;
            pipe.read = readAndKeepFlowing;
            pipe[require("internal/streams/native-readable").kOnListenerThrow] = reportAndKeepFlowing;
            this.#closesNeeded++;
            pipe.once("close", () => {
              pipe._handle = null;
              this.#maybeClose();
            });
            if (autoResume) pipe.resume();
            return pipe;
          }
          case "destroyed": {
            const Readable = require("internal/streams/readable");
            const stream = new Readable({ read() {} });
            // Mark as destroyed to indicate it's not usable
            stream.destroy();
            return stream;
          }
          case "undefined":
            return undefined;
          default:
            return null;
        }
      }
      default:
        switch (io) {
          case "pipe":
          case "socket-fd":
            // #spawn mapped "pipe" at i>=3 to "socket-fd", so the parent-end
            // fd in handle.stdio[i] is UnownedFd: we own it and
            // net.connect({fd}) -> usockets will close it on socket close.
            const fd = handle && handle.stdio[i];
            if (fd == null) return null;
            const net = require("node:net");
            try {
              return net.connect({ fd });
            } catch (err) {
              // The child runs already, so only this pipe fails. On Windows `fd` is a HANDLE, which fs can't close.
              if (process.platform !== "win32") require("node:fs").closeSync(fd);
              return new net.Socket().destroy(err as Error);
            }
        }
        return null;
    }
  }

  #stdin: $Node.Writable | null | undefined;
  #stdout: $Node.Readable | null | undefined;
  #stderr: $Node.Readable | null | undefined;
  #stdioObject: (StdioStream | null | undefined)[] | undefined;
  #hasStdioFromBeforeSpawn = false;
  #stdioOptions;
  // For a process that did not start. The second is set until its channel disconnects.
  #createBrokenPipe: ((i: number) => StdioStream) | undefined;
  #serializationOfBrokenChannel: string | undefined;

  #createStdioObject() {
    const opts = this.#stdioOptions;
    const length = opts.length;
    let result = new Array(length);
    for (let i = 0; i < length; i++) {
      const element = opts[i];

      if (element === "undefined") {
        return undefined;
      }
      if (element !== "pipe" && element !== "socket-fd") {
        result[i] = null;
        continue;
      }
      switch (i) {
        case 0:
          result[i] = this.stdin;
          continue;
        case 1:
          result[i] = this.stdout;
          continue;
        case 2:
          result[i] = this.stderr;
          continue;
        default:
          result[i] = this.#getBunSpawnIo(i, false);
          continue;
      }
    }
    return result;
  }

  get stdin() {
    return (this.#stdin ??= this.#getBunSpawnIo(0, false));
  }

  get stdout() {
    return (this.#stdout ??= this.#getBunSpawnIo(1, false));
  }

  get stderr() {
    return (this.#stderr ??= this.#getBunSpawnIo(2, false));
  }

  get stdio() {
    return (this.#stdioObject ??= this.#createStdioObject());
  }

  get connected(): boolean {
    return this.#handle?.connected ?? this.#serializationOfBrokenChannel !== undefined;
  }

  get [kHandle]() {
    return this.#handle;
  }

  get _handle() {
    const handle = this.#handle;
    if (!handle || this.exitCode !== null || this.signalCode !== null) return null;
    if (this.#processWrap === undefined) {
      this.#processWrap = require("internal/handle_wrap").addHandleWrapMethods(
        {
          pid: handle.pid,
          kill(signal: number) {
            if (handle.killed) return process.binding("uv").UV_ESRCH;
            handle.kill(signal);
            return 0;
          },
        },
        (hasRef: boolean) => this.#setRefs(hasRef, this.#channelHasRef),
        () => {
          this.#setRefs(false, this.#channelHasRef);
          this.#isHandleClosed = true;
        },
      );
      if (!this.#hasRef) this.#processWrap.unref();
    }
    return this.#processWrap;
  }

  spawn(options) {
    validateObject(options, "options");

    validateOneOf(options.serialization, "options.serialization", [undefined, "json", "advanced"]);
    const serialization = options.serialization || "json";

    const stdio = options.stdio || ["pipe", "pipe", "pipe"];
    const bunStdio = getBunStdioFromOptions(stdio);
    // Extra "pipe" slots (i >= 3) are wrapped in a net.Socket by
    // #getBunSpawnIo, which hands the fd to usockets (usockets closes it on
    // socket close). Use Bun.spawn's "socket-fd" so the parent end is stored
    // as UnownedFd from the start and Subprocess.finalize_streams never
    // double-closes it. Async path only: spawnSync never wraps extra fds in
    // net.Socket (no .stdio on Bun.spawnSync's result yet) and must keep
    // them OwnedFd so finalize_streams still closes them.
    for (let i = 3; i < bunStdio.length; i++) {
      if (bunStdio[i] === "pipe") bunStdio[i] = "socket-fd";
    }

    const has_ipc = $isJSArray(stdio) && stdio.includes("ipc");

    const envPairs = options.envPairs;
    // validate options.envPairs but only if has_ipc. for some reason.
    if (has_ipc) {
      if (envPairs !== undefined) {
        validateArray(envPairs, "options.envPairs");
      }
    }

    this.#stdioOptions = bunStdio;
    const stdioCount = stdio.length;
    const hasSocketsToEagerlyLoad = stdioCount >= 3;

    validateString(options.file, "options.file");
    this.spawnfile = options.file;

    if (options.args === undefined) {
      this.spawnargs = [];
      // how is this allowed?
    } else {
      validateArray(options.args, "options.args");
      this.spawnargs = options.args;
    }
    // What script of a disposed Bun.ModuleGraph starts does not start, and reports nothing: a
    // child without a handle, as after a failed spawn, but with no 'error' and no 'close'.
    if (require("internal/shared").isStoppedModuleGraphRunning()) {
      this.#handle = null;
      // (fork() always gives its child a channel: this one sends nothing.)
      if (has_ipc) {
        this.send = () => false;
        this.disconnect = () => {};
      }
      return;
    }

    if (spawnStartChannel.hasSubscribers) {
      exposeEnvPairs(options);
      spawnStartChannel.publish({ process: this, options });
    }

    if (this.#hasStdioFromBeforeSpawn) {
      const self = this as any;
      delete self.stdin;
      delete self.stdout;
      delete self.stderr;
      delete self.stdio;
    }

    // normalizeSpawnargs has already prepended argv0 to the spawnargs array
    // Bun.spawn() expects cmd[0] to be the command to run, and argv0 to replace the first arg when running the command,
    // so we have to set argv0 to spawnargs[0] and cmd[0] to file

    try {
      const env = options[kBunEnv] || parseEnvPairs(options.envPairs) || process.env;
      const spawnargs = options.args ?? [];
      this.#handle = Bun.spawn(
        markAsChildProcessOptions({
          cmd: [options.file, ...Array.prototype.slice.$call(spawnargs, 1)],
          stdio: bunStdio,
          cwd: options.cwd || undefined,
          env,
          detached: !!options.detached,
          uid: options.uid,
          gid: options.gid,
          cgroup: options.cgroup,
          onExit: (handle, exitCode, signalCode, err) => {
            this.#handle = handle as unknown as $Bindgen.Subprocess;
            this.pid = this.#handle!.pid;
            $debug("ChildProcess: onExit", exitCode, signalCode, err, this.pid);

            if (hasSocketsToEagerlyLoad) {
              process.nextTick(() => {
                void this.stdio;
                $debug("ChildProcess: onExit", exitCode, signalCode, err, this.pid);
              });
            }

            process.nextTick(
              (exitCode, signalCode, err) => {
                const { hooks } = asyncWrap;
                if (hooks === undefined) return this.#handleOnExit(exitCode, signalCode, err);
                hooks.makeCallback(handle, this.#handleOnExit, this, [exitCode, signalCode, err]);
                hooks.destroyResource(handle);
              },
              exitCode,
              signalCode,
              err,
            );
          },
          lazy: true,
          ipc: has_ipc ? this.#emitIpcMessage.bind(this) : undefined,
          onDisconnect: has_ipc ? ok => this.#onDisconnect(ok) : undefined,
          serialization:
            serialization === "advanced"
              ? detectSerializationFormat(this.spawnfile!, env.PATH, options.cwd || undefined)
              : serialization,
          argv0: spawnargs[0],
          windowsHide: !!options.windowsHide,
          windowsVerbatimArguments: !!options.windowsVerbatimArguments,
        }),
      ) as unknown as $Bindgen.Subprocess;
      this.pid = this.#handle!.pid;

      activeResources?.track(this, "ProcessWrap", isRunning);

      const { hooks } = asyncWrap;
      if (hooks !== undefined) {
        hooks.initHandle(this.#handle, "PROCESSWRAP");
        for (let i = 0; i < 3; i++) {
          if (this.#stdioOptions[i] === "pipe") hooks.initPipe(this.stdio![i]);
        }
      }

      if ($isJSArray(stdio)) stopReadingSharedStdio(stdio);

      $debug("ChildProcess: spawn", this.pid, spawnargs);

      // Node publishes before it sets the pid.
      if (spawnEndChannel.hasSubscribers) spawnEndChannel.publish({ process: this });

      process.nextTick(() => {
        this.emit("spawn");
      });

      if (has_ipc) {
        this.send = this.#send;
        this.disconnect = this.#disconnect;
        this.channel = new Control(hasRef => this.#setRefs(this.#hasRef, hasRef && this.connected));
        Object.defineProperty(this, "_channel", {
          __proto__: null,
          get() {
            return this.channel;
          },
          set(value) {
            this.channel = value;
          },
        });
        this.#pendingMessages = [];
        this.on("newListener", event => {
          if (event === "message" && this.#pendingMessages?.length) process.nextTick(() => this.#emitPendingMessages());
        });
        if (options[kFromNode]) this.#closesNeeded += 1;
      }

      if (hasSocketsToEagerlyLoad) {
        for (let item of this.stdio!) {
          item?.ref?.();
        }
      }
    } catch (ex) {
      const publishes = spawnErrorChannel.hasSubscribers && this.#handle === undefined;
      const exCode =
        ex != null && typeof ex === "object" && ObjectHasOwn(ex, "code") ? (ex as SystemError).code : undefined;
      if (
        // node sends these errors on the next tick rather than throwing
        exCode === "EACCES" ||
        exCode === "EAGAIN" ||
        exCode === "EMFILE" ||
        exCode === "ENFILE" ||
        exCode === "ENOENT" ||
        // Bun alone has these, of any code: a program in an executable can't be written to `dest`, where it would start from.
        (exCode !== undefined && ObjectHasOwn(ex as object, "dest"))
      ) {
        this.#handle = null;
        (ex as SystemError).syscall = "spawn " + this.spawnfile;
        (ex as SystemError).spawnargs = Array.prototype.slice.$call(this.spawnargs, 1);
        if (exCode === "EMFILE" || exCode === "ENFILE") {
          // emfile/enfile error; in this case node does not initialize stdio streams.
          this.#stdioOptions[0] = "undefined";
          this.#stdioOptions[1] = "undefined";
          this.#stdioOptions[2] = "undefined";
        } else {
          this.#openPipesOfFailedSpawn(has_ipc ? serialization : undefined);
        }
        if (publishes) spawnErrorChannel.publish({ process: this, error: ex });
        process.nextTick(() => {
          this.exitCode = (ex as SystemError).errno ?? -1;
          this.#stdin?.destroy();
          this.emit("error", ex);
          process.nextTick(() => {
            if (this.#stdout?.readable) this.#stdout.resume();
            if (this.#stderr?.readable) this.#stderr.resume();
          });
          this.#maybeClose();
        });
      } else {
        if (exCode !== undefined && exCode !== "ERR_ACCESS_DENIED") {
          // Node throws errors that are not in the deferred list above
          // synchronously, with `syscall: "spawn"` (no file appended).
          (ex as SystemError).syscall = "spawn";
        }
        if (publishes) spawnErrorChannel.publish({ process: this, error: ex });
        throw ex;
      }
    }
  }

  // Node keeps the pipes, whose other ends are closed: the next poll reads EOF, and they close after the immediates.
  // https://github.com/nodejs/node/blob/v26.12.1/lib/internal/child_process.js#L448-L546
  #openPipesOfFailedSpawn(serialization: string | undefined) {
    const hasStdout = this.#stdioOptions[1] === "pipe";
    const hasStderr = this.#stdioOptions[2] === "pipe";
    if (!hasStdout && !hasStderr && !serialization) return;
    if (hasStdout || hasStderr) this.#closesNeeded++;
    if (serialization) {
      this.send = this.#send;
      this.disconnect = this.#disconnect;
      this.channel = new Control();
      this.#serializationOfBrokenChannel = serialization;
      this.#closesNeeded++;
    }

    const streams: any[] = [];
    let lastAtEOF = 0;
    let haveClosed = false;
    this.#createBrokenPipe = i => {
      let stream;
      if (i === 0) {
        const Writable = require("internal/streams/writable");
        stream = new Writable({ emitClose: haveClosed, write: writeToBrokenPipe, final: noop });
        if (this.exitCode !== null) stream.destroy();
      } else {
        const Readable = require("internal/streams/readable");
        stream = new Readable({ emitClose: haveClosed, read: noop });
        if (i <= lastAtEOF) {
          stream._readableState.ended = stream._readableState.endEmitted = true;
          stream.destroy();
        } else if (this.exitCode !== null) {
          stream.resume();
        }
      }
      $arrayPush(streams, stream);
      return stream;
    };

    const { hooks } = asyncWrap;
    const resource = hooks?.initHandle({}, "PIPEWRAP");
    // A native immediate runs ahead of the immediates, or behind them all if one of them set it.
    const schedule = (callback: () => void) => setNativeImmediate(hooks?.bindCallback(resource!, callback) ?? callback);

    const readEOF = (i: 1 | 2) => {
      lastAtEOF = i;
      const stream = i === 1 ? this.#stdout : this.#stderr;
      if (!stream || stream.destroyed) return;
      stream.push(null);
      stream.read(0);
    };
    const close = () => {
      haveClosed = true;
      for (let i = 0; i < streams.length; i++) {
        const stream = streams[i];
        schedule(() => {
          if (stream.destroyed) stream.emit("close", !!stream.errored);
          else stream._readableState.emitClose = true;
        });
      }
      if (hooks) setNativeImmediate(() => hooks.destroyResource(resource));
      if (hasStdout || hasStderr) this.#maybeClose();
    };
    const poll = () => {
      // What is destroyed by now may have closed before this poll in Node, so its listeners do not wait for the immediates.
      let closesNow = (!hasStdout || this.#stdout?.destroyed) && (!hasStderr || this.#stderr?.destroyed);
      for (let i = 0; i < streams.length; i++)
        closesNow ||= streams[i].destroyed && streams[i].listenerCount("close") > 0;

      setNativeImmediate(() => (isPollingFailedSpawn = true));
      schedule(() => readEOF(1));
      schedule(() => readEOF(2));
      if (serialization) {
        schedule(() => {
          if (this.connected) this.#disconnect();
          this.#maybeClose();
        });
      }
      setNativeImmediate(() => (isPollingFailedSpawn = false));
      if (closesNow) schedule(close);
      else setImmediate(schedule, close);
    };
    // A listener that tries again at EOF must let the event loop turn.
    if (isPollingFailedSpawn) setImmediate(schedule, poll);
    else schedule(poll);
  }

  #emitIpcMessage(message, _, handle) {
    if (handle) require("internal/socket_list").didReceive(this, handle);
    if (isInternalIpcMessage(message)) {
      this.#emitMessage("internalMessage", message, handle);
    } else if (this.listenerCount("message") > 0) {
      this.#emitMessage("message", message, handle);
    } else if (this.#pendingMessages && this.listenerCount("newListener") > 0) {
      $arrayPush(this.#pendingMessages, message);
      $arrayPush(this.#pendingMessages, handle);
    }
  }

  // All of them, even past a once() listener: https://github.com/nodejs/node/blob/v26.12.1/lib/internal/child_process.js#L772-L788
  #emitPendingMessages() {
    const pending = this.#pendingMessages;
    if (!pending || !this.channel || this.listenerCount("message") === 0) return;
    // The last messages of a process that has exited are read with `connected` false.
    if (!this.connected && !this.#handle!.killed) return;
    this.#pendingMessages = [];
    for (let i = 0; i < pending.length; i += 2) this.#emitMessage("message", pending[i], pending[i + 1]);
  }

  #emitMessage(event: string, message: unknown, handle: unknown) {
    try {
      this.emit(event, message, handle);
    } catch (err) {
      reportUncaughtException(err);
    }
  }

  #send(message: unknown, handle?, options?, callback?: (error: Error | null) => unknown) {
    if (typeof handle === "function") {
      callback = handle;
      handle = undefined;
      options = undefined;
    } else if (typeof options === "function") {
      callback = options;
      options = undefined;
    } else if (options !== undefined) {
      if (typeof options !== "object" || options === null) {
        throw $ERR_INVALID_ARG_TYPE("options", "object", options);
      }
    }

    if (!this.connected) {
      const ex = $ERR_IPC_CHANNEL_CLOSED();
      if (callback) {
        process.nextTick(callback, ex);
      } else {
        process.nextTick(() => this.emit("error", ex));
      }
      return false;
    }

    const onSent = err => {
      // node does process.nextTick() to emit or call the callback
      // we don't need to because the native IPC layer calls the send callback on nextTick
      if (callback) {
        callback(err);
      } else if (err && (err.code !== "EPIPE" || this.listenerCount("error") > 0)) {
        // Unlike node, no 'error' that nobody listens for when the peer never took a message: it would end a program that only lost one.
        this.emit("error", err);
      }
    };
    const isSocket = handle && handle instanceof require("node:net").Socket;

    if (!this.#handle) {
      if (message === undefined) throw $ERR_MISSING_ARGS("message");
      if (typeof message === "function" || typeof message === "symbol" || typeof message === "bigint") {
        throw $ERR_INVALID_ARG_TYPE("message", ["string", "object", "number", "boolean"], message);
      }
      if (handle && !isSocket && typeof handle.close !== "function") throw $ERR_INVALID_HANDLE_TYPE();
      // For what it throws.
      if (this.#serializationOfBrokenChannel === "json") JSON.stringify(message);
      if (isSocket && !options?.keepOpen) handle.destroy();
      process.nextTick(onSent, brokenPipeError());
      return true;
    }

    if (isSocket) require("internal/socket_list").willSend(this, handle);
    return this.#handle.send(message, handle, options, onSent);
  }

  #onDisconnect(firstTime: boolean) {
    if (!firstTime) {
      // strange
      return;
    }
    $assert(!this.connected);
    if (this.#channelHasRef) this.#setRefs(this.#hasRef, false);
    this.#pendingMessages = undefined;
    process.nextTick(() => this.emit("disconnect"));
    process.nextTick(() => this.#maybeClose());
  }
  #disconnect() {
    if (!this.connected) {
      this.emit("error", $ERR_IPC_DISCONNECTED());
      return;
    }
    if (this.#handle) {
      this.#handle.disconnect();
    } else {
      this.#serializationOfBrokenChannel = undefined;
      process.nextTick(() => this.emit("disconnect"));
    }
    this.channel = null;
  }

  kill(sig?) {
    const signal = sig === 0 ? sig : convertToValidSignal(sig === undefined ? "SIGTERM" : sig);

    const handle = this.#handle;
    if (handle) {
      // Bun.spawn's `killed` is true once the process has exited or been
      // terminated by a signal. Node treats kill() on a dead process as
      // ESRCH: return false and leave `.killed` untouched.
      if (handle.killed) {
        return false;
      }

      try {
        handle.kill(signal === getSignals().SIGWINCH ? signal : toPlatformSignal(signal));
        this.killed = true;
        return true;
      } catch (e: any) {
        if (e?.code === "EINVAL" || e?.code === "ENOSYS") throw e;
        this.emit("error", e);
      }
    }

    return false;
  }

  #maybeClose() {
    $debug("Attempting to maybe close...");
    this.#closesGot++;
    if (this.#closesGot === this.#closesNeeded) {
      this.emit("close", this.exitCode, this.signalCode);
    }
  }

  // A Subprocess has one hold on the event loop, for the process and its channel.
  #setRefs(hasRef: boolean, channelHasRef: boolean) {
    this.#hasRef = hasRef;
    this.#channelHasRef = channelHasRef;
    if (hasRef || channelHasRef) this.#handle?.ref();
    else this.#handle?.unref();
  }

  ref() {
    if (this.#processWrap) this.#processWrap.ref();
    else this.#setRefs(true, this.#channelHasRef);
    activeResources?.setHasRef(this, true);
  }

  unref() {
    if (this.#processWrap) this.#processWrap.unref();
    else this.#setRefs(false, this.#channelHasRef);
    activeResources?.setHasRef(this, false);
  }

  // Static initializer to make stdio properties enumerable on the prototype
  // This fixes libraries like tinyspawn that use Object.assign(promise, childProcess)
  static {
    function ownPropertySetter(name: string) {
      return function (this: ChildProcess, value: unknown) {
        // Not on a prototype or through a proxy: spawn() could not take the value away again.
        if (!$isObject(this) || !(#handle in this) || !Object.isExtensible(this)) return;
        if (this.#handle === undefined) this.#hasStdioFromBeforeSpawn = true;
        // `stdio` keeps the streams of the process.
        else this.#stdioObject ??= this.#createStdioObject();
        Object.defineProperty(this, name, {
          __proto__: null,
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      };
    }

    Object.defineProperties(this.prototype, {
      stdin: {
        __proto__: null,
        get: function (this: ChildProcess) {
          if (this.#handle === undefined) return undefined;
          const value = (this.#stdin ??= this.#getBunSpawnIo(0, false));
          // Define as own enumerable property on first access
          $putByValDirect(this, "stdin", value);
          return value;
        },
        set: ownPropertySetter("stdin"),
        enumerable: true,
        configurable: true,
      },
      stdout: {
        __proto__: null,
        get: function (this: ChildProcess) {
          if (this.#handle === undefined) return undefined;
          const value = (this.#stdout ??= this.#getBunSpawnIo(1, false));
          // Define as own enumerable property on first access
          $putByValDirect(this, "stdout", value);
          return value;
        },
        set: ownPropertySetter("stdout"),
        enumerable: true,
        configurable: true,
      },
      stderr: {
        __proto__: null,
        get: function (this: ChildProcess) {
          if (this.#handle === undefined) return undefined;
          const value = (this.#stderr ??= this.#getBunSpawnIo(2, false));
          // Define as own enumerable property on first access
          $putByValDirect(this, "stderr", value);
          return value;
        },
        set: ownPropertySetter("stderr"),
        enumerable: true,
        configurable: true,
      },
      stdio: {
        __proto__: null,
        get: function (this: ChildProcess) {
          if (this.#handle === undefined) return undefined;
          const value = (this.#stdioObject ??= this.#createStdioObject());
          // Define as own enumerable property on first access
          $putByValDirect(this, "stdio", value);
          return value;
        },
        set: ownPropertySetter("stdio"),
        enumerable: true,
        configurable: true,
      },
    });
  }
}

//------------------------------------------------------------------------------
// Section 4. ChildProcess helpers
//------------------------------------------------------------------------------
const originalChildProcessSpawn = ChildProcess.prototype.spawn;

const nodeToBunLookup = {
  ignore: null,
  pipe: "pipe",
  overlapped: "pipe", // TODO: this may need to work differently for Windows
  inherit: "inherit",
  ipc: "ipc",
};

const INTERNAL_IPC_PREFIX = "NODE_";

function isInternalIpcMessage(message) {
  if (message === null || typeof message !== "object") return false;
  if (!ObjectHasOwn(message, "cmd")) return false;
  const cmd = message.cmd;
  if (typeof cmd !== "string" || cmd.length <= INTERNAL_IPC_PREFIX.length) return false;
  return StringPrototypeStartsWith.$call(cmd, INTERNAL_IPC_PREFIX);
}

const kIsUsedAsStdio = Symbol("kIsUsedAsStdio");

// `_handle` of the stdout and the stderr of a child.
class OutputPipe {
  #stream;
  #read;

  constructor(stream) {
    this.#stream = stream;
    this.#read = stream._read;
  }

  get fd() {
    return this.#stream.$bunNativePtr?.getFd?.() ?? -1;
  }

  readStart(size?: number) {
    this.#read.$call(this.#stream, size);
    return 0;
  }

  readStop() {
    this.#stream.$bunNativePtr?.setFlowing?.(false);
    return 0;
  }

  ref() {
    this.#stream.ref();
  }

  unref() {
    this.#stream.unref();
  }
}

let stdinPrototype;
// As the net.Socket of Node, it has a readable side that has ended.
function createStdin(sink: $Node.FileSink) {
  const { WriteStream, writableFromFileSink, kWriteStreamFastPath } = require("internal/fs/streams");
  const Readable = require("internal/streams/readable");
  if (stdinPrototype === undefined) {
    stdinPrototype = {
      __proto__: WriteStream.prototype,
      ref() {
        this[kWriteStreamFastPath]?.ref?.();
        return this;
      },
      unref() {
        this[kWriteStreamFastPath]?.unref?.();
        return this;
      },
    };
    for (const key of Reflect.ownKeys(Readable.prototype)) {
      if (key in stdinPrototype && key !== "pipe") continue;
      Object.defineProperty(stdinPrototype, key, {
        __proto__: null,
        ...Object.getOwnPropertyDescriptor(Readable.prototype, key),
      } as PropertyDescriptor);
    }
  }
  const stream = writableFromFileSink(sink, stdinPrototype);
  const state = (stream._readableState = new Readable.ReadableState(undefined, stream, true));
  state.readable = false;
  state.ended = true;
  state.endEmitted = true;
  return stream;
}

function readOutputPipe(this: { _handle: OutputPipe }, size: number) {
  this._handle.readStart(size);
}

// A 'data' listener that throws unwinds what would have asked for the next chunk. Node's pipe reads on by itself.
function flowAfterThrow(stream: $Node.Readable) {
  while (stream.readableFlowing && !stream.destroyed && stream.read() !== null);
}

function readAndKeepFlowing(this: $Node.Readable, size?: number) {
  try {
    return require("internal/streams/readable").prototype.read.$call(this, size);
  } catch (error) {
    process.nextTick(flowAfterThrow, this);
    throw error;
  }
}

function reportAndKeepFlowing(this: $Node.Readable, error: unknown) {
  reportUncaughtException(error);
  process.nextTick(flowAfterThrow, this);
}

// Any other program may be an older Bun, or compiled with one, which only reads Bun's format.
function detectSerializationFormat(file: string, PATH: string | undefined, cwd: string | undefined) {
  if (file === process.execPath) return "v8-between-buns";
  if (/(?:^|[\\/])node(?:js)?(?:\.exe)?$/i.exec(file) === null) return "advanced";
  try {
    // `bun --bun` and the Docker images link `node` to Bun.
    file = require("node:fs").realpathSync(Bun.which(file, { PATH, cwd }) ?? file);
  } catch {
    return "advanced";
  }
  const isBun = file === process.execPath || /[\\/]bun(?:-node[^\\/]*[\\/])?[^\\/]*$/i.exec(file) !== null;
  return isBun ? "advanced" : "v8";
}

function isRunning(child: ChildProcess) {
  return child.exitCode === null && child.signalCode === null;
}

function needsFlush(stream) {
  return !stream.destroyed && stream.readable && !stream[kIsUsedAsStdio];
}

function streamFdOf(item): number | undefined {
  const itemFd = ObjectHasOwn(item, "fd") ? item.fd : undefined;
  if (typeof itemFd === "number") return itemFd;

  // The descriptor under a tls.TLSSocket carries TLS records, not the stream's bytes. https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js#L1063-L1083
  if (typeof item[Symbol.for("::buntls::")] === "function") {
    // The message gets the class name only: a fully inspected TLSSocket reaches its key and passphrase.
    throw $ERR_INVALID_ARG_VALUE("stdio", require("internal/util/inspect").inspect(item, { depth: -1 }));
  }

  const handle = item._handle;
  const handleFd = handle ? handle.fd : undefined;
  if (typeof handleFd === "number" && (handleFd >= 0 || !(handle instanceof OutputPipe))) return handleFd;

  if (item.destroyed) return undefined;

  const sink: $Node.FileSink | true | undefined = item[require("internal/fs/streams").kWriteStreamFastPath];
  if (sink && sink !== true) {
    const fd = sink._getFd();
    if (typeof fd === "number" && fd >= 0) return fd;
  }

  return undefined;
}

// The child reads these sockets now, so the parent stops: https://github.com/nodejs/node/blob/v26.5.0/lib/internal/child_process.js#L477-L488
function stopReadingSharedStdio(stdio) {
  for (let i = 0; i < stdio.length; i++) {
    const stream = stdio[i];
    if (typeof stream !== "object" || stream === null) continue;
    const handle = stream._handle;
    if (handle instanceof OutputPipe) {
      handle.readStop();
      stream.pause();
      stream._readableState.reading = false;
      stream[kIsUsedAsStdio] = true;
      continue;
    }
    const readStop = stream[require("internal/net/symbols").kReadStop];
    if (typeof readStop !== "function") continue;
    readStop.$call(stream);
    stream.pause();
  }
}

function nodeToBun(item: string, index: number): Bun.Spawn.NodeStdio[number] {
  // If not defined, use the default.
  // For stdin/stdout/stderr, it's pipe. For others, it's ignore.
  if (item == null) {
    return index > 2 ? "ignore" : "pipe";
  }
  // If inherit and we are referencing stdin/stdout/stderr index,
  // we can get the fd from the ReadStream for the corresponding stdio
  if (typeof item === "number") {
    return item;
  }
  const FileHandle = typeof item === "object" ? require("internal/fs/file_handles").internals?.FileHandle : undefined;
  if (FileHandle !== undefined && (item as unknown) instanceof FileHandle) {
    const { fd } = item as any;
    validateInt32(fd, `options.stdio[${index}].fd`, 0);
    return fd;
  }
  if (isNodeStreamReadable(item) || isNodeStreamWritable(item)) {
    const fd = streamFdOf(item);
    if (fd !== undefined) return fd;
    const kind = isNodeStreamReadable(item) ? "Readable" : "Writable";
    throw new Error(
      `Passing a stream.${kind} without an underlying file descriptor as stdio[${index}] is not yet implemented in Bun`,
    );
  }
  if (typeof item === "object" && process.platform !== "win32") {
    // A server, its handle, or `{ fd }`.
    const { fd } = (item as any)._handle ?? (item as any).handle ?? item;
    if (typeof fd === "number" && fd >= 0) return fd;
  }
  const result = nodeToBunLookup[item];
  if (result === undefined) {
    throw new Error(`Invalid stdio option[${index}] "${item}"`);
  }
  return result;
}

/**
 * Safer version of `item instance of node:stream.Readable`.
 *
 * @param item {object}
 * @returns {boolean}
 */
function isNodeStreamReadable(item) {
  if (typeof item !== "object") return false;
  if (!item) return false;
  if (typeof item.on !== "function") return false;
  if (typeof item.pipe !== "function") return false;
  return true;
}

/**
 * Safer version of `item instance of node:stream.Writable`.
 *
 * @param item {objects}
 * @returns {boolean}
 */
function isNodeStreamWritable(item) {
  if (typeof item !== "object") return false;
  if (!item) return false;
  if (typeof item.on !== "function") return false;
  if (typeof item.write !== "function") return false;
  return true;
}

function fdToStdioName(fd: number) {
  switch (fd) {
    case 0:
      return "stdin";
    case 1:
      return "stdout";
    case 2:
      return "stderr";
    default:
      return null;
  }
}

function getBunStdioFromOptions(stdio) {
  const normalizedStdio = normalizeStdio(stdio);
  if (normalizedStdio.filter(v => v === "ipc").length > 1) throw $ERR_IPC_ONE_PIPE();
  // Node options:
  // pipe: just a pipe
  // ipc = can only be one in array
  // overlapped -- same as pipe on Unix based systems
  // inherit -- 'inherit': equivalent to ['inherit', 'inherit', 'inherit'] or [0, 1, 2]
  // ignore -- > /dev/null, more or less same as null option for Bun.spawn stdio
  // TODO: Stream -- use this stream
  // number -- used as FD
  // null, undefined: Use default value. Not same as ignore, which is Bun.spawn null.
  // null/undefined: For stdio fds 0, 1, and 2 (in other words, stdin, stdout, and stderr) a pipe is created. For fd 3 and up, the default is 'ignore'

  // Important Bun options
  // pipe
  // fd
  // null - no stdin/stdout/stderr

  // Translations: node -> bun
  // pipe -> pipe
  // overlapped -> pipe
  // ignore -> null
  // inherit -> inherit (stdin/stdout/stderr)
  // Stream -> throw err for now
  const bunStdio = normalizedStdio.map(nodeToBun);
  return bunStdio;
}

function normalizeStdio(stdio): string[] {
  if (typeof stdio === "string") {
    switch (stdio) {
      case "ignore":
        return ["ignore", "ignore", "ignore"];
      case "pipe":
        return ["pipe", "pipe", "pipe"];
      case "overlapped":
        return ["overlapped", "overlapped", "overlapped"];
      case "inherit":
        return ["inherit", "inherit", "inherit"];
      default:
        throw ERR_INVALID_OPT_VALUE("stdio", stdio);
    }
  } else if ($isJSArray(stdio)) {
    // Validate if each is a valid stdio type
    // TODO: Support wrapped types here

    let processedStdio;
    if (stdio.length === 0) processedStdio = ["pipe", "pipe", "pipe"];
    else if (stdio.length === 1) processedStdio = [stdio[0], "pipe", "pipe"];
    else if (stdio.length === 2) processedStdio = [stdio[0], stdio[1], "pipe"];
    else if (stdio.length >= 3) processedStdio = stdio;

    return processedStdio;
  } else {
    throw ERR_INVALID_OPT_VALUE("stdio", stdio);
  }
}

function abortChildProcess(child: ChildProcess, killSignal: string | number | undefined, reason: unknown) {
  if (!child) return;
  try {
    if (child.kill(killSignal)) {
      child.emit("error", $makeAbortError(undefined, { cause: reason }));
    }
  } catch (err) {
    child.emit("error", err);
  }
}

class Control extends EventEmitter {
  #setRef: ((hasRef: boolean) => void) | undefined;
  #refs = 0;
  #refExplicitlySet = false;

  constructor(setRef?: (hasRef: boolean) => void) {
    super();
    this.#setRef = setRef;
  }

  refCounted() {
    if (++this.#refs === 1 && !this.#refExplicitlySet) this.#setRef?.(true);
  }

  unrefCounted() {
    if (--this.#refs === 0 && !this.#refExplicitlySet) this.#setRef?.(false);
  }

  ref() {
    this.#refExplicitlySet = true;
    this.#setRef?.(true);
  }

  unref() {
    this.#refExplicitlySet = true;
    this.#setRef?.(false);
  }
}

//------------------------------------------------------------------------------
// Section 5. Validators
//------------------------------------------------------------------------------

function validateMaxBuffer(maxBuffer) {
  if (maxBuffer != null) {
    validateNumber(maxBuffer, "options.maxBuffer", 0);
  }
}

function validateArgumentNullCheck(arg, propName) {
  if (typeof arg === "string" && StringPrototypeIndexOf.$call(arg, "\u0000") !== -1) {
    throw $ERR_INVALID_ARG_VALUE(propName, arg, "must be a string without null bytes");
  }
}

function validateArgumentsNullCheck(args, propName) {
  for (let i = 0; i < args.length; ++i) {
    const arg = args[i];
    if (typeof arg === "string" && StringPrototypeIndexOf.$call(arg, "\u0000") !== -1) {
      validateArgumentNullCheck(arg, `${propName}[${i}]`);
    }
  }
}

function validateTimeout(timeout) {
  if (timeout != null) {
    validateInteger(timeout, "timeout", 0);
  }
}

function nullCheck(path, propName, throwError = true) {
  const pathIsString = typeof path === "string";
  const pathIsUint8Array = isUint8Array(path);

  // We can only perform meaningful checks on strings and Uint8Arrays.
  if (
    (!pathIsString && !pathIsUint8Array) ||
    (pathIsString && !StringPrototypeIncludes.$call(path, "\u0000")) ||
    (pathIsUint8Array && !Uint8ArrayPrototypeIncludes.$call(path, 0))
  ) {
    return;
  }

  const err = $ERR_INVALID_ARG_VALUE(propName, path, "must be a string or Uint8Array without null bytes");
  if (throwError) {
    throw err;
  }
  return err;
}

function validatePath(path, propName = "path") {
  if (typeof path !== "string" && !isUint8Array(path)) {
    throw $ERR_INVALID_ARG_TYPE(propName, ["string", "Buffer", "URL"], path);
  }

  const err = nullCheck(path, propName, false);

  if (err !== undefined) {
    throw err;
  }
}

function getValidatedPath(fileURLOrPath, propName = "path") {
  const path =
    typeof fileURLOrPath === "string" ? fileURLOrPath : require("internal/url").toPathIfFileURL(fileURLOrPath);
  validatePath(path, propName);
  return path;
}

function isUint8Array(value) {
  return typeof value === "object" && value !== null && require("node:util/types").isUint8Array(value);
}

//------------------------------------------------------------------------------
// Section 7. Node errors / error polyfills
//------------------------------------------------------------------------------
var Error = globalThis.Error;

function genericNodeError(message, errorProperties) {
  // eslint-disable-next-line no-restricted-syntax
  const err = new Error(message);
  ObjectAssign(err, errorProperties);
  return err;
}

function ERR_UNKNOWN_SIGNAL(name) {
  const err = new TypeError(`Unknown signal: ${name}`);
  err.code = "ERR_UNKNOWN_SIGNAL";
  return err;
}

function ERR_INVALID_OPT_VALUE(name, value) {
  const err = new TypeError(`The value "${value}" is invalid for option "${name}"`);
  err.code = "ERR_INVALID_OPT_VALUE";
  return err;
}

class SystemError extends Error {
  declare spawnargs?: string[];
  declare pid?: number;
  path;
  syscall;
  errno;
  code;
  constructor(message, path, syscall, errno, code) {
    super(message);
    this.path = path;
    this.syscall = syscall;
    this.errno = errno;
    this.code = code;
  }

  get name() {
    return "SystemError";
  }
}

export default {
  ChildProcess,
  spawn,
  execFile,
  exec,
  fork,
  spawnSync,
  execFileSync,
  execSync,
};
