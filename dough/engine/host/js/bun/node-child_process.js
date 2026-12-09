// From Bun's src/js/node/child_process by tools/port-node.ts
"use strict";
const { $ERR_CHILD_PROCESS_IPC_REQUIRED, $ERR_CHILD_PROCESS_STDIO_MAXBUFFER, $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_IPC_CHANNEL_CLOSED, $ERR_IPC_DISCONNECTED, $ERR_IPC_ONE_PIPE, $ERR_OUT_OF_RANGE, $arrayPush, $debug, $isJSArray, $makeAbortError, $natives } = require("internal/node-natives");
var EventEmitter = require("events"), { kHandle, builtinChannel } = require("internal/bun/shared"), {
  validateBoolean,
  validateFunction,
  validateString,
  validateAbortSignal,
  validateArray,
  validateObject,
  validateOneOf
} = require("internal/bun/validators"), { create: ObjectCreate, assign: ObjectAssign, keys: ObjectKeys } = Object, BufferConcat = Buffer.concat, BufferIsEncoding = Buffer.isEncoding, kEmptyObject = ObjectCreate(null), signals;
function getSignals() {
  return signals ??= require("os").constants.signals;
}
var ArrayPrototypeJoin = Array.prototype.join, ArrayPrototypeIncludes = Array.prototype.includes, ArrayPrototypeSlice = Array.prototype.slice, ArrayPrototypeUnshift = Array.prototype.unshift, ArrayPrototypeFilter = Array.prototype.filter, ArrayPrototypeSort = Array.prototype.sort, StringPrototypeToUpperCase = String.prototype.toUpperCase, ArrayPrototypePush = Array.prototype.push, ArrayPrototypeLastIndexOf = Array.prototype.lastIndexOf, ArrayPrototypeSplice = Array.prototype.splice, ArrayBufferIsView = ArrayBuffer.isView, NumberIsInteger = Number.isInteger, ObjectHasOwn = Object.hasOwn, StringPrototypeIncludes = String.prototype.includes, StringPrototypeIndexOf = String.prototype.indexOf, StringPrototypeSlice = String.prototype.slice, StringPrototypeStartsWith = String.prototype.startsWith, Uint8ArrayPrototypeIncludes = Uint8Array.prototype.includes, MAX_BUFFER = 1048576, childProcessChannel = builtinChannel("child_process"), spawnStartChannel = builtinChannel("tracing:child_process.spawn:start"), spawnEndChannel = builtinChannel("tracing:child_process.spawn:end"), spawnErrorChannel = builtinChannel("tracing:child_process.spawn:error"), kFromNode = Symbol("kFromNode");
function spawn(file, args, options) {
  options = normalizeSpawnArguments(file, args, options);
  let windowsBatchFileError = options.windowsBatchFileError;
  if (windowsBatchFileError)
    throw windowsBatchFileError;
  validateTimeout(options.timeout), validateAbortSignal(options.signal, "options.signal");
  let killSignal = sanitizeKillSignal(options.killSignal), child = new ChildProcess;
  options[kFromNode] = !0, child.spawn(options);
  let timeout = options.timeout;
  if (timeout && timeout > 0) {
    let timeoutId = setTimeout(() => {
      if (timeoutId) {
        timeoutId = null;
        try {
          child.kill(killSignal);
        } catch (err) {
          child.emit("error", err);
        }
      }
    }, timeout).unref(), clear = () => {
      if (timeoutId)
        clearTimeout(timeoutId), timeoutId = null;
    };
    child.once("exit", clear), child.once("close", clear);
  }
  let signal = options.signal;
  if (signal) {
    let onAbortListener = function() {
      abortChildProcess(child, killSignal, signal.reason);
    };
    if (signal.aborted)
      process.nextTick(onAbortListener);
    else {
      signal.addEventListener("abort", onAbortListener, { once: !0 });
      let remove = () => signal.removeEventListener("abort", onAbortListener);
      child.once("exit", remove), child.once("close", remove);
    }
  }
  return child;
}
function execFile(file, args, options, callback) {
  ({ file, args, options, callback } = normalizeExecFileArgs(file, args, options, callback)), options = {
    __proto__: null,
    encoding: "utf8",
    timeout: 0,
    maxBuffer: MAX_BUFFER,
    killSignal: "SIGTERM",
    cwd: null,
    env: null,
    shell: !1,
    ...options
  };
  let maxBuffer = options.maxBuffer;
  validateTimeout(options.timeout), validateMaxBuffer(maxBuffer), options.killSignal = sanitizeKillSignal(options.killSignal);
  let child = spawn(file, args, {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout,
    killSignal: options.killSignal,
    uid: options.uid,
    gid: options.gid,
    cgroup: options.cgroup,
    windowsHide: options.windowsHide,
    windowsVerbatimArguments: options.windowsVerbatimArguments,
    shell: options.shell,
    signal: options.signal
  }), encoding, _stdout = [], _stderr = [], optionsEncoding = options.encoding;
  if (optionsEncoding !== "buffer" && BufferIsEncoding(optionsEncoding))
    encoding = optionsEncoding;
  else
    encoding = null;
  let killed = !1, exited = !1, timeoutId, ex = null, cmd = file;
  function exitHandler(code = 0, signal) {
    if (exited)
      return;
    if (exited = !0, timeoutId)
      clearTimeout(timeoutId), timeoutId = null;
    if (!callback)
      return;
    let stdout, stderr;
    if (encoding || child.stdout?.readableEncoding)
      stdout = ArrayPrototypeJoin.call(_stdout, "");
    else
      stdout = BufferConcat(_stdout);
    if (encoding || child.stderr?.readableEncoding)
      stderr = ArrayPrototypeJoin.call(_stderr, "");
    else
      stderr = BufferConcat(_stderr);
    if (!ex && code === 0 && signal === null) {
      callback(null, stdout, stderr);
      return;
    }
    if (args?.length)
      cmd += ` ${ArrayPrototypeJoin.call(args, " ")}`;
    if (!ex) {
      let { getSystemErrorName } = require("util"), message = `Command failed: ${cmd}`;
      if (stderr)
        message += `
${stderr}`;
      ex = genericNodeError(message, {
        code: code < 0 ? getSystemErrorName(code) : code,
        killed: child.killed || killed,
        signal
      });
    }
    ex.cmd = cmd, callback(ex, stdout, stderr);
  }
  function errorHandler(e) {
    ex = e;
    let { stdout, stderr } = child;
    if (stdout)
      stdout.destroy();
    if (stderr)
      stderr.destroy();
    exitHandler();
  }
  function kill() {
    let { stdout, stderr } = child;
    if (stdout)
      stdout.destroy();
    if (stderr)
      stderr.destroy();
    killed = !0;
    try {
      child.kill(options.killSignal);
    } catch (e) {
      ex = e, exitHandler();
    }
  }
  let optionsTimeout = options.timeout;
  if (optionsTimeout > 0)
    timeoutId = setTimeout(function delayedKill() {
      timeoutId = null, kill();
    }, optionsTimeout).unref();
  function addOnDataListener(child_buffer, _buffer, kind) {
    if (encoding)
      child_buffer.setEncoding(encoding);
    let totalLen = 0;
    if (maxBuffer === 1 / 0) {
      child_buffer.on("data", function onDataNoMaxBuf(chunk) {
        $arrayPush(_buffer, chunk);
      });
      return;
    }
    child_buffer.on("data", function onData(chunk) {
      let encoding = child_buffer.readableEncoding;
      if (encoding) {
        let length = Buffer.byteLength(chunk, encoding);
        if (totalLen += length, totalLen > maxBuffer) {
          let truncatedLen = maxBuffer - (totalLen - length);
          $arrayPush(_buffer, String.prototype.slice.call(chunk, 0, truncatedLen)), ex = $ERR_CHILD_PROCESS_STDIO_MAXBUFFER(kind), kill();
        } else
          $arrayPush(_buffer, chunk);
      } else {
        let length = chunk.length;
        if (totalLen += length, totalLen > maxBuffer) {
          let truncatedLen = maxBuffer - (totalLen - length);
          $arrayPush(_buffer, chunk.slice(0, truncatedLen)), ex = $ERR_CHILD_PROCESS_STDIO_MAXBUFFER(kind), kill();
        } else
          $arrayPush(_buffer, chunk);
      }
    });
  }
  let childStdout = child.stdout;
  if (childStdout)
    addOnDataListener(childStdout, _stdout, "stdout");
  let childStderr = child.stderr;
  if (childStderr)
    addOnDataListener(childStderr, _stderr, "stderr");
  return child.addListener("close", exitHandler), child.addListener("error", errorHandler), child;
}
function exec(command, options, callback) {
  let opts = normalizeExecArgs(command, options, callback);
  return execFile(opts.file, opts.options, opts.callback);
}
var kCustomPromisifySymbol = Symbol.for("nodejs.util.promisify.custom"), customPromiseExecFunction = (orig) => (...args) => {
  let { resolve, reject, promise } = Promise.withResolvers();
  return promise.child = orig(...args, (err, stdout, stderr) => {
    if (err !== null)
      err.stdout = stdout, err.stderr = stderr, reject(err);
    else
      resolve({ stdout, stderr });
  }), promise;
};
Object.defineProperty(exec, kCustomPromisifySymbol, {
  __proto__: null,
  configurable: !0,
  value: customPromiseExecFunction(exec)
});
exec[kCustomPromisifySymbol][kCustomPromisifySymbol] = exec[kCustomPromisifySymbol];
Object.defineProperty(execFile, kCustomPromisifySymbol, {
  __proto__: null,
  configurable: !0,
  value: customPromiseExecFunction(execFile)
});
execFile[kCustomPromisifySymbol][kCustomPromisifySymbol] = execFile[kCustomPromisifySymbol];
function spawnSync(file, args, options) {
  if (options = {
    __proto__: null,
    maxBuffer: MAX_BUFFER,
    ...normalizeSpawnArguments(file, args, options)
  }, options.windowsBatchFileError) {
    let error = new SystemError(`spawnSync ${options.file} EINVAL`, options.file, "spawnSync " + options.file, -4071, "EINVAL");
    return error.spawnargs = ArrayPrototypeSlice.call(options.args, 1), {
      signal: null,
      status: null,
      output: [null, null, null],
      pid: 0,
      stdout: null,
      stderr: null,
      error
    };
  }
  let maxBuffer = options.maxBuffer, encoding = options.encoding;
  validateTimeout(options.timeout), validateMaxBuffer(maxBuffer), options.killSignal = sanitizeKillSignal(options.killSignal);
  let stdio = options.stdio || "pipe", bunStdio = getBunStdioFromOptions(stdio);
  var { input } = options;
  if (input)
    if (ArrayBufferIsView(input))
      bunStdio[0] = input;
    else if (typeof input === "string")
      bunStdio[0] = Buffer.from(input, encoding || "utf8");
    else
      throw $ERR_INVALID_ARG_TYPE("options.stdio[0]", ["string", "Buffer", "TypedArray", "DataView"], input);
  var error;
  try {
    var {
      stdout = null,
      stderr = null,
      exitCode,
      signalCode,
      exitedDueToTimeout,
      exitedDueToMaxBuffer,
      pid
    } = Bun.spawnSync({
      cmd: [options.file, ...Array.prototype.slice.call(options.args, 1)],
      env: options[kBunEnv] || options.env || void 0,
      cwd: options.cwd || void 0,
      stdio: bunStdio,
      detached: options.detached,
      uid: options.uid,
      gid: options.gid,
      cgroup: options.cgroup,
      windowsVerbatimArguments: options.windowsVerbatimArguments,
      windowsHide: options.windowsHide,
      argv0: options.args[0],
      timeout: options.timeout,
      killSignal: options.killSignal,
      maxBuffer: options.maxBuffer
    });
  } catch (err) {
    error = err, stdout = null, stderr = null, exitCode = err?.exitCode ?? null, signalCode = err?.signalCode, pid = err?.pid ?? 0;
  }
  let outputStdout = typeof stdout === "number" ? null : stdout, outputStderr = typeof stderr === "number" ? null : stderr, result = {
    signal: typeof signalCode === "number" ? "" : signalCode ?? null,
    status: exitCode,
    output: error !== void 0 && error?.pid === void 0 ? null : [null, outputStdout, outputStderr],
    pid
  };
  if (error)
    result.error = error;
  let output = result.output;
  if (output) {
    if (outputStdout && encoding && encoding !== "buffer")
      output[1] = output[1]?.toString(encoding);
    if (outputStderr && encoding && encoding !== "buffer")
      output[2] = output[2]?.toString(encoding);
  }
  if (result.stdout = output?.[1], result.stderr = output?.[2], exitedDueToTimeout && error == null)
    result.error = new SystemError("spawnSync " + options.file + " ETIMEDOUT", options.file, "spawnSync " + options.file, etimedoutErrorCode(), "ETIMEDOUT");
  if (exitedDueToMaxBuffer && error == null)
    result.error = new SystemError("spawnSync " + options.file + " ENOBUFS (stdout or stderr buffer reached maxBuffer size limit)", options.file, "spawnSync " + options.file, enobufsErrorCode(), "ENOBUFS");
  let resultError = result.error;
  if (resultError)
    resultError.syscall = "spawnSync " + options.file, resultError.spawnargs = ArrayPrototypeSlice.call(options.args, 1);
  return result;
}
var etimedoutErrorCode = $natives.etimedoutErrorCode, enobufsErrorCode = $natives.enobufsErrorCode;
function execFileSync(file, args, options) {
  ({ file, args, options } = normalizeExecFileArgs(file, args, options));
  let inheritStderr = !options.stdio, ret = spawnSync(file, args, options), retStderr;
  if (inheritStderr && (retStderr = ret.stderr))
    process.stderr.write(retStderr);
  let errArgs = [options.argv0 || file];
  ArrayPrototypePush.apply(errArgs, args);
  let err = checkExecSyncError(ret, errArgs);
  if (err)
    throw err;
  return ret.stdout;
}
function execSync(command, options) {
  let opts = normalizeExecArgs(command, options, null), inheritStderr = !opts.options.stdio, ret = spawnSync(opts.file, opts.options), retStderr;
  if (inheritStderr && (retStderr = ret.stderr))
    process.stderr.write(retStderr);
  let err = checkExecSyncError(ret, void 0, command);
  if (err)
    throw err;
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
  if (channel)
    $arrayPush(options, channel);
  return options;
}
function fork(modulePath, args = [], options) {
  if (modulePath = getValidatedPath(modulePath, "modulePath"), args == null)
    args = [];
  else if (typeof args === "object" && !$isJSArray(args))
    options = args, args = [];
  else
    validateArray(args, "args");
  if (options != null)
    validateObject(options, "options");
  options = { __proto__: null, ...options, shell: !1 }, options.execPath = options.execPath || process.execPath, validateArgumentNullCheck(options.execPath, "options.execPath");
  let execArgv = options.execArgv || process.execArgv;
  validateArgumentsNullCheck(execArgv, "options.execArgv");
  let processEval;
  if (execArgv === process.execArgv && (processEval = process._eval) != null) {
    let index = ArrayPrototypeLastIndexOf.call(execArgv, processEval);
    if (index > 0)
      execArgv = ArrayPrototypeSlice.call(execArgv), ArrayPrototypeSplice.call(execArgv, index - 1, 2);
  }
  if (args = [...execArgv, modulePath, ...args], typeof options.stdio === "string")
    options.stdio = stdioStringToArray(options.stdio, "ipc");
  else if (!$isJSArray(options.stdio))
    options.stdio = stdioStringToArray(options.silent ? "pipe" : "inherit", "ipc");
  else if (!ArrayPrototypeIncludes.call(options.stdio, "ipc"))
    throw $ERR_CHILD_PROCESS_IPC_REQUIRED("options.stdio");
  return spawn(options.execPath, args, options);
}
function convertToValidSignal(signal) {
  if (typeof signal === "number" && getSignalsToNamesMapping()[signal])
    return signal;
  if (typeof signal === "string") {
    let signalName = getSignals()[StringPrototypeToUpperCase.call(signal)];
    if (signalName)
      return signalName;
  }
  throw ERR_UNKNOWN_SIGNAL(signal);
}
function sanitizeKillSignal(killSignal) {
  if (typeof killSignal === "string" || typeof killSignal === "number")
    return convertToValidSignal(killSignal);
  else if (killSignal != null)
    throw $ERR_INVALID_ARG_TYPE("options.killSignal", ["string", "number"], killSignal);
}
var signalsToNamesMapping;
function getSignalsToNamesMapping() {
  if (signalsToNamesMapping !== void 0)
    return signalsToNamesMapping;
  signalsToNamesMapping = ObjectCreate(null);
  let names = getSignals();
  for (let key in names)
    signalsToNamesMapping[names[key]] = key;
  return signalsToNamesMapping;
}
function normalizeExecFileArgs(file, args, options, callback) {
  if ($isJSArray(args))
    args = ArrayPrototypeSlice.call(args);
  else if (args != null && typeof args === "object")
    callback = options, options = args, args = null;
  else if (typeof args === "function")
    callback = args, options = null, args = null;
  if (args == null)
    args = [];
  if (typeof options === "function")
    callback = options;
  else if (options != null)
    validateObject(options, "options");
  if (options == null)
    options = kEmptyObject;
  if (callback != null)
    validateFunction(callback, "callback");
  let argv0 = options.argv0;
  if (argv0 != null)
    validateString(argv0, "options.argv0"), validateArgumentNullCheck(argv0, "options.argv0");
  return { file, args, options, callback };
}
function normalizeExecArgs(command, options, callback) {
  if (validateString(command, "command"), validateArgumentNullCheck(command, "command"), typeof options === "function")
    callback = options, options = void 0;
  return options = { __proto__: null, ...options }, options.shell = typeof options.shell === "string" ? options.shell : !0, {
    file: command,
    options,
    callback
  };
}
var kBunEnv = Symbol("bunEnv");
function normalizeSpawnArguments(file, args, options) {
  if (validateString(file, "file"), validateArgumentNullCheck(file, "file"), file.length === 0)
    throw $ERR_INVALID_ARG_VALUE("file", file, "cannot be empty");
  if ($isJSArray(args))
    args = ArrayPrototypeSlice.call(args);
  else if (args == null)
    args = [];
  else if (typeof args !== "object")
    throw $ERR_INVALID_ARG_TYPE("args", "object", args);
  else
    options = args, args = [];
  if (validateArgumentsNullCheck(args, "args"), options === void 0)
    options = {};
  else
    validateObject(options, "options");
  options = { __proto__: null, ...options };
  let cwd = options.cwd;
  if (cwd != null)
    cwd = getValidatedPath(cwd, "options.cwd");
  let detached = options.detached;
  if (detached != null)
    validateBoolean(detached, "options.detached");
  let uid = options.uid;
  if (uid != null && !isInt32(uid))
    throw $ERR_INVALID_ARG_TYPE("options.uid", "int32", uid);
  let gid = options.gid;
  if (gid != null && !isInt32(gid))
    throw $ERR_INVALID_ARG_TYPE("options.gid", "int32", gid);
  let shell = options.shell;
  if (shell != null && typeof shell !== "boolean" && typeof shell !== "string")
    throw $ERR_INVALID_ARG_TYPE("options.shell", ["boolean", "string"], shell);
  let argv0 = options.argv0;
  if (argv0 != null)
    validateString(argv0, "options.argv0"), validateArgumentNullCheck(argv0, "options.argv0");
  let windowsHide = options.windowsHide;
  if (windowsHide != null)
    validateBoolean(windowsHide, "options.windowsHide");
  let { windowsVerbatimArguments } = options;
  if (windowsVerbatimArguments != null)
    validateBoolean(windowsVerbatimArguments, "options.windowsVerbatimArguments");
  let windowsBatchFileError;
  if (shell) {
    validateArgumentNullCheck(shell, "options.shell");
    let command = ArrayPrototypeJoin.call([file, ...args], " ");
    if (typeof shell === "string")
      file = shell;
    else
      file = "/bin/sh";
    args = ["-c", command];
  }
  if (typeof argv0 === "string")
    ArrayPrototypeUnshift.call(args, argv0);
  else
    ArrayPrototypeUnshift.call(args, file);
  let env = options.env || process.env, bunEnv = {}, envKeys = [];
  for (let key in env)
    ArrayPrototypePush.call(envKeys, key);
  for (let i = 0;i < envKeys.length; i++) {
    let key = envKeys[i], value = env[key];
    if (value !== void 0) {
      if (StringPrototypeIndexOf.call(key, "\x00") !== -1 || typeof value === "string" && StringPrototypeIndexOf.call(value, "\x00") !== -1)
        validateArgumentNullCheck(key, `options.env['${key}']`), validateArgumentNullCheck(value, `options.env['${key}']`);
      bunEnv[key] = value;
    }
  }
  return options.args = args, options.cwd = cwd, options.detached = !!detached, options[kBunEnv] = bunEnv, options.file = file, options.windowsHide = !!windowsHide, options.windowsVerbatimArguments = !!windowsVerbatimArguments, options.argv0 = argv0, options.windowsBatchFileError = windowsBatchFileError, options;
}
function checkExecSyncError(ret, args, cmd) {
  let err, retError = ret.error;
  if (retError)
    err = retError, ObjectAssign(err, ret), delete err.error;
  else if (ret.status !== 0) {
    let msg = "Command failed: ";
    msg += cmd || ArrayPrototypeJoin.call(args, " ");
    let stderr = ret.stderr;
    if (stderr && stderr.length > 0)
      msg += `
${stderr.toString()}`;
    err = genericNodeError(msg, ret);
  }
  return err;
}
function parseEnvPairs(envPairs) {
  if (!envPairs)
    return;
  let resEnv = {};
  for (let line of envPairs) {
    let separator = StringPrototypeIndexOf.call(line, "=", 1);
    if (separator === -1)
      resEnv[line] = "";
    else
      resEnv[StringPrototypeSlice.call(line, 0, separator)] = StringPrototypeSlice.call(line, separator + 1);
  }
  return resEnv;
}
function publishSpawnStart(child, options) {
  let env = options[kBunEnv];
  if (env) {
    let envPairs = [];
    for (let key of ObjectKeys(env))
      $arrayPush(envPairs, `${key}=${env[key]}`);
    options.envPairs = envPairs, options[kBunEnv] = void 0;
  }
  spawnStartChannel.publish({ process: child, options });
}

class ChildProcess extends EventEmitter {
  #handle;
  #closesNeeded = 1;
  #closesGot = 0;
  signalCode = null;
  exitCode = null;
  spawnfile = null;
  spawnargs;
  pid;
  channel;
  killed = !1;
  constructor() {
    super();
    if (childProcessChannel.hasSubscribers)
      childProcessChannel.publish({ process: this });
  }
  [Symbol.dispose]() {
    if (!this.killed)
      this.kill();
  }
  #handleOnExit(exitCode, signalCode, err) {
    if (typeof signalCode === "string")
      this.signalCode = signalCode;
    else
      this.exitCode = typeof signalCode === "number" ? 0 : exitCode;
    {
      if (this.#stdin)
        this.#stdin.destroy();
      else if (this.#stdioOptions[0] === "pipe")
        this.#stdioOptions[0] = "destroyed";
      let stdout = this.#stdout, stderr = this.#stderr;
      if (err) {
        if (stdout === void 0 && this.#stdioOptions[1] === "pipe")
          this.#stdioOptions[1] = "destroyed";
        if (stderr === void 0 && this.#stdioOptions[2] === "pipe")
          this.#stdioOptions[2] = "destroyed";
      }
      if (stdout === void 0)
        this.#stdout = this.#getBunSpawnIo(1, !0);
      else if (stdout && this.#stdioOptions[1] === "pipe" && !stdout.destroyed && stdout.readable)
        stdout.resume?.();
      if (stderr === void 0)
        this.#stderr = this.#getBunSpawnIo(2, !0);
      else if (stderr && this.#stdioOptions[2] === "pipe" && !stderr.destroyed && stderr.readable)
        stderr.resume?.();
    }
    let spawnfile = this.spawnfile;
    if (err) {
      if (spawnfile)
        err.path = spawnfile;
      err.spawnargs = ArrayPrototypeSlice.call(this.spawnargs, 1), err.pid = this.pid, this.emit("error", err);
    } else if (exitCode < 0) {
      let err = new SystemError(`Spawned process exited with error code: ${exitCode}`, void 0, "spawn", "EUNKNOWN", "ERR_CHILD_PROCESS_UNKNOWN_ERROR");
      if (err.pid = this.pid, spawnfile)
        err.path = spawnfile;
      err.spawnargs = ArrayPrototypeSlice.call(this.spawnargs, 1), this.emit("error", err);
    }
    this.emit("exit", this.exitCode, this.signalCode), this.#maybeClose();
  }
  #getBunSpawnIo(i, autoResume = !1) {
    if ($debug && this.#handle === null)
      ;
    let handle = this.#handle, io = this.#stdioOptions[i];
    switch (i) {
      case 0:
        switch (io) {
          case "pipe": {
            let stdin = handle?.stdin;
            if (!stdin) {
              let stream = new (require("internal/bun/streams/writable"))({
                write(chunk, encoding, callback) {
                  if (callback)
                    callback();
                  return !1;
                }
              });
              return stream.destroy(), stream;
            }
            let result = require("internal/bun/fs/streams").writableFromFileSink(stdin);
            return result.readable = !1, result;
          }
          case "inherit":
            return null;
          case "destroyed": {
            let stream = new (require("internal/bun/streams/writable"))({
              write(chunk, encoding, callback) {
                if (callback)
                  callback();
                return !1;
              }
            });
            return stream.destroy(), stream;
          }
          case "undefined":
            return;
          default:
            return null;
        }
      case 2:
      case 1:
        switch (io) {
          case "pipe": {
            let value = handle?.[fdToStdioName(i)];
            if (!value) {
              let stream = new (require("internal/bun/streams/readable"))({ read() {} });
              return stream.destroy(), stream;
            }
            let pipe = $natives.constructNativeReadable(value, {}, 2048);
            if (this.#closesNeeded++, pipe.once("close", () => this.#maybeClose()), autoResume)
              pipe.resume();
            return pipe;
          }
          case "destroyed": {
            let stream = new (require("internal/bun/streams/readable"))({ read() {} });
            return stream.destroy(), stream;
          }
          case "undefined":
            return;
          default:
            return null;
        }
      default:
        switch (io) {
          case "pipe":
          case "socket-fd":
            let fd = handle && handle.stdio[i];
            if (fd == null)
              return null;
            let net = require("net");
            try {
              return net.connect({ fd });
            } catch (err) {
              return require("fs").closeSync(fd), new net.Socket().destroy(err);
            }
        }
        return null;
    }
  }
  #stdin;
  #stdout;
  #stderr;
  #stdioObject;
  #stdioOptions;
  #createStdioObject() {
    let opts = this.#stdioOptions, length = opts.length, result = Array(length);
    for (let i = 0;i < length; i++) {
      let element = opts[i];
      if (element === "undefined")
        return;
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
          result[i] = this.#getBunSpawnIo(i, !1);
          continue;
      }
    }
    return result;
  }
  get stdin() {
    return this.#stdin ??= this.#getBunSpawnIo(0, !1);
  }
  get stdout() {
    return this.#stdout ??= this.#getBunSpawnIo(1, !1);
  }
  get stderr() {
    return this.#stderr ??= this.#getBunSpawnIo(2, !1);
  }
  get stdio() {
    return this.#stdioObject ??= this.#createStdioObject();
  }
  get connected() {
    return this.#handle?.connected ?? !1;
  }
  get [kHandle]() {
    return this.#handle;
  }
  spawn(options) {
    validateObject(options, "options"), validateOneOf(options.serialization, "options.serialization", [void 0, "json", "advanced"]);
    let serialization = options.serialization || "json", stdio = options.stdio || ["pipe", "pipe", "pipe"], bunStdio = getBunStdioFromOptions(stdio);
    for (let i = 3;i < bunStdio.length; i++)
      if (bunStdio[i] === "pipe")
        bunStdio[i] = "socket-fd";
    let has_ipc = $isJSArray(stdio) && stdio.includes("ipc"), envPairs = options.envPairs;
    if (has_ipc) {
      if (envPairs !== void 0)
        validateArray(envPairs, "options.envPairs");
    }
    this.#stdioOptions = bunStdio;
    let hasSocketsToEagerlyLoad = stdio.length >= 3;
    if (validateString(options.file, "options.file"), this.spawnfile = options.file, options.args === void 0)
      this.spawnargs = [];
    else
      validateArray(options.args, "options.args"), this.spawnargs = options.args;
    if (require("internal/bun/shared").isStoppedModuleGraphRunning()) {
      if (this.#handle = null, has_ipc)
        this.send = () => !1, this.disconnect = () => {};
      return;
    }
    if (spawnStartChannel.hasSubscribers)
      publishSpawnStart(this, options);
    try {
      let spawnargs = options.args ?? [];
      if (this.#handle = Bun.spawn({
        cmd: [options.file, ...Array.prototype.slice.call(spawnargs, 1)],
        stdio: bunStdio,
        cwd: options.cwd || void 0,
        env: options[kBunEnv] || parseEnvPairs(options.envPairs) || process.env,
        detached: !!options.detached,
        uid: options.uid,
        gid: options.gid,
        cgroup: options.cgroup,
        onExit: (handle, exitCode, signalCode, err) => {
          if (this.#handle = handle, this.pid = this.#handle.pid, hasSocketsToEagerlyLoad)
            process.nextTick(() => {
              this.stdio;
            });
          process.nextTick((exitCode, signalCode, err) => this.#handleOnExit(exitCode, signalCode, err), exitCode, signalCode, err);
        },
        lazy: !0,
        ipc: has_ipc ? this.#emitIpcMessage.bind(this) : void 0,
        onDisconnect: has_ipc ? (ok) => this.#onDisconnect(ok) : void 0,
        serialization,
        argv0: spawnargs[0],
        windowsHide: !!options.windowsHide,
        windowsVerbatimArguments: !!options.windowsVerbatimArguments
      }), this.pid = this.#handle.pid, $isJSArray(stdio))
        stopReadingSharedStdio(stdio);
      if (spawnEndChannel.hasSubscribers)
        spawnEndChannel.publish({ process: this });
      if (process.nextTick(() => {
        this.emit("spawn");
      }), has_ipc) {
        if (this.send = this.#send, this.disconnect = this.#disconnect, this.channel = new Control, Object.defineProperty(this, "_channel", {
          get() {
            return this.channel;
          },
          set(value) {
            this.channel = value;
          }
        }), options[kFromNode])
          this.#closesNeeded += 1;
      }
      if (hasSocketsToEagerlyLoad)
        for (let item of this.stdio)
          item?.ref?.();
    } catch (ex) {
      let publishes = spawnErrorChannel.hasSubscribers && this.#handle === void 0, exCode = ex != null && typeof ex === "object" && Object.hasOwn(ex, "code") ? ex.code : void 0;
      if (exCode === "EACCES" || exCode === "EAGAIN" || exCode === "EMFILE" || exCode === "ENFILE" || exCode === "ENOENT") {
        if (this.#handle = null, ex.syscall = "spawn " + this.spawnfile, ex.spawnargs = Array.prototype.slice.call(this.spawnargs, 1), exCode === "EMFILE" || exCode === "ENFILE")
          this.#stdioOptions[0] = "undefined", this.#stdioOptions[1] = "undefined", this.#stdioOptions[2] = "undefined";
        if (publishes)
          spawnErrorChannel.publish({ process: this, error: ex });
        process.nextTick(() => {
          this.emit("error", ex), this.emit("close", ex.errno ?? -1);
        });
      } else {
        if (exCode !== void 0)
          ex.syscall = "spawn";
        if (publishes)
          spawnErrorChannel.publish({ process: this, error: ex });
        throw ex;
      }
    }
  }
  #emitIpcMessage(message, _, handle) {
    this.emit(isInternalIpcMessage(message) ? "internalMessage" : "message", message, handle);
  }
  #send(message, handle, options, callback) {
    if (typeof handle === "function")
      callback = handle, handle = void 0, options = void 0;
    else if (typeof options === "function")
      callback = options, options = void 0;
    else if (options !== void 0) {
      if (typeof options !== "object" || options === null)
        throw $ERR_INVALID_ARG_TYPE("options", "object", options);
    }
    if (!this.#handle) {
      if (callback)
        process.nextTick(callback, TypeError("Process was closed while trying to send message"));
      else
        this.emit("error", TypeError("Process was closed while trying to send message"));
      return !1;
    }
    if (!this.connected) {
      let ex = $ERR_IPC_CHANNEL_CLOSED();
      if (callback)
        process.nextTick(callback, ex);
      else
        process.nextTick(() => this.emit("error", ex));
      return !1;
    }
    return this.#handle.send(message, handle, options, (err) => {
      if (callback)
        callback(err);
      else if (err && (err.code !== "EPIPE" || this.listenerCount("error") > 0))
        this.emit("error", err);
    });
  }
  #onDisconnect(firstTime) {
    if (!firstTime)
      return;
    process.nextTick(() => this.emit("disconnect")), process.nextTick(() => this.#maybeClose());
  }
  #disconnect() {
    if (!this.connected) {
      this.emit("error", $ERR_IPC_DISCONNECTED());
      return;
    }
    this.#handle.disconnect(), this.channel = null;
  }
  kill(sig) {
    let signal = sig === 0 ? sig : convertToValidSignal(sig === void 0 ? "SIGTERM" : sig), handle = this.#handle;
    if (handle) {
      if (handle.killed)
        return !1;
      try {
        return handle.kill(signal), this.killed = !0, !0;
      } catch (e) {
        this.emit("error", e);
      }
    }
    return !1;
  }
  #maybeClose() {
    if (this.#closesGot++, this.#closesGot === this.#closesNeeded)
      this.emit("close", this.exitCode, this.signalCode);
  }
  ref() {
    if (this.#handle)
      this.#handle.ref();
  }
  unref() {
    if (this.#handle)
      this.#handle.unref();
  }
  static {
    Object.defineProperties(this.prototype, {
      stdin: {
        get: function() {
          if (this.#handle === void 0)
            return;
          let value = this.#stdin ??= this.#getBunSpawnIo(0, !1);
          return Object.defineProperty(this, "stdin", {
            value,
            enumerable: !0,
            configurable: !0,
            writable: !0
          }), value;
        },
        enumerable: !0,
        configurable: !0
      },
      stdout: {
        get: function() {
          if (this.#handle === void 0)
            return;
          let value = this.#stdout ??= this.#getBunSpawnIo(1, !1);
          return Object.defineProperty(this, "stdout", {
            value,
            enumerable: !0,
            configurable: !0,
            writable: !0
          }), value;
        },
        enumerable: !0,
        configurable: !0
      },
      stderr: {
        get: function() {
          if (this.#handle === void 0)
            return;
          let value = this.#stderr ??= this.#getBunSpawnIo(2, !1);
          return Object.defineProperty(this, "stderr", {
            value,
            enumerable: !0,
            configurable: !0,
            writable: !0
          }), value;
        },
        enumerable: !0,
        configurable: !0
      },
      stdio: {
        get: function() {
          if (this.#handle === void 0)
            return;
          let value = this.#stdioObject ??= this.#createStdioObject();
          return Object.defineProperty(this, "stdio", {
            value,
            enumerable: !0,
            configurable: !0,
            writable: !0
          }), value;
        },
        enumerable: !0,
        configurable: !0
      }
    });
  }
}
var nodeToBunLookup = {
  ignore: null,
  pipe: "pipe",
  overlapped: "pipe",
  inherit: "inherit",
  ipc: "ipc"
}, INTERNAL_IPC_PREFIX = "NODE_";
function isInternalIpcMessage(message) {
  if (message === null || typeof message !== "object")
    return !1;
  if (!ObjectHasOwn(message, "cmd"))
    return !1;
  let cmd = message.cmd;
  if (typeof cmd !== "string" || cmd.length <= INTERNAL_IPC_PREFIX.length)
    return !1;
  return StringPrototypeStartsWith.call(cmd, INTERNAL_IPC_PREFIX);
}
function streamFdOf(item) {
  let itemFd = ObjectHasOwn(item, "fd") ? item.fd : void 0;
  if (typeof itemFd === "number")
    return itemFd;
  if (typeof item[Symbol.for("::buntls::")] === "function")
    throw $ERR_INVALID_ARG_VALUE("stdio", require("internal/bun/util/inspect").inspect(item, { depth: -1 }));
  let handle = item._handle, handleFd = handle ? handle.fd : void 0;
  if (typeof handleFd === "number")
    return handleFd;
  if (item.destroyed)
    return;
  let sink = item[require("internal/bun/fs/streams").kWriteStreamFastPath];
  if (sink && sink !== !0) {
    let fd = sink._getFd();
    if (typeof fd === "number" && fd >= 0)
      return fd;
  }
  return;
}
function stopReadingSharedStdio(stdio) {
  for (let i = 0;i < stdio.length; i++) {
    let stream = stdio[i];
    if (typeof stream !== "object" || stream === null)
      continue;
    let readStop = stream[require("internal/bun/net/symbols").kReadStop];
    if (typeof readStop !== "function")
      continue;
    readStop.call(stream), stream.pause();
  }
}
function nodeToBun(item, index) {
  if (item == null)
    return index > 2 ? "ignore" : "pipe";
  if (typeof item === "number")
    return item;
  if (isNodeStreamReadable(item) || isNodeStreamWritable(item)) {
    let fd = streamFdOf(item);
    if (fd !== void 0)
      return fd;
    let kind = isNodeStreamReadable(item) ? "Readable" : "Writable";
    throw new Error(`Passing a stream.${kind} without an underlying file descriptor as stdio[${index}] is not yet implemented in Bun`);
  }
  let result = nodeToBunLookup[item];
  if (result === void 0)
    throw new Error(`Invalid stdio option[${index}] "${item}"`);
  return result;
}
function isNodeStreamReadable(item) {
  if (typeof item !== "object")
    return !1;
  if (!item)
    return !1;
  if (typeof item.on !== "function")
    return !1;
  if (typeof item.pipe !== "function")
    return !1;
  return !0;
}
function isNodeStreamWritable(item) {
  if (typeof item !== "object")
    return !1;
  if (!item)
    return !1;
  if (typeof item.on !== "function")
    return !1;
  if (typeof item.write !== "function")
    return !1;
  return !0;
}
function fdToStdioName(fd) {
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
  let normalizedStdio = normalizeStdio(stdio);
  if (normalizedStdio.filter((v) => v === "ipc").length > 1)
    throw $ERR_IPC_ONE_PIPE();
  let bunStdio = normalizedStdio.map(nodeToBun);
  return bunStdio;
}
function normalizeStdio(stdio) {
  if (typeof stdio === "string")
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
  else if ($isJSArray(stdio)) {
    let processedStdio;
    if (stdio.length === 0)
      processedStdio = ["pipe", "pipe", "pipe"];
    else if (stdio.length === 1)
      processedStdio = [stdio[0], "pipe", "pipe"];
    else if (stdio.length === 2)
      processedStdio = [stdio[0], stdio[1], "pipe"];
    else if (stdio.length >= 3)
      processedStdio = stdio;
    return processedStdio;
  } else
    throw ERR_INVALID_OPT_VALUE("stdio", stdio);
}
function abortChildProcess(child, killSignal, reason) {
  if (!child)
    return;
  try {
    if (child.kill(killSignal))
      child.emit("error", $makeAbortError(void 0, { cause: reason }));
  } catch (err) {
    child.emit("error", err);
  }
}

class Control extends EventEmitter {
  constructor() {
    super();
  }
}
function validateMaxBuffer(maxBuffer) {
  if (maxBuffer != null && !(typeof maxBuffer === "number" && maxBuffer >= 0))
    throw $ERR_OUT_OF_RANGE("options.maxBuffer", "a positive number", maxBuffer);
}
function validateArgumentNullCheck(arg, propName) {
  if (typeof arg === "string" && StringPrototypeIndexOf.call(arg, "\x00") !== -1)
    throw $ERR_INVALID_ARG_VALUE(propName, arg, "must be a string without null bytes");
}
function validateArgumentsNullCheck(args, propName) {
  for (let i = 0;i < args.length; ++i) {
    let arg = args[i];
    if (typeof arg === "string" && StringPrototypeIndexOf.call(arg, "\x00") !== -1)
      validateArgumentNullCheck(arg, `${propName}[${i}]`);
  }
}
function validateTimeout(timeout) {
  if (timeout != null && !(NumberIsInteger(timeout) && timeout >= 0))
    throw $ERR_OUT_OF_RANGE("timeout", "an unsigned integer", timeout);
}
function isInt32(value) {
  return value === (value | 0);
}
function nullCheck(path, propName, throwError = !0) {
  let pathIsString = typeof path === "string", pathIsUint8Array = isUint8Array(path);
  if (!pathIsString && !pathIsUint8Array || pathIsString && !StringPrototypeIncludes.call(path, "\x00") || pathIsUint8Array && !Uint8ArrayPrototypeIncludes.call(path, 0))
    return;
  let err = $ERR_INVALID_ARG_VALUE(propName, path, "must be a string or Uint8Array without null bytes");
  if (throwError)
    throw err;
  return err;
}
function validatePath(path, propName = "path") {
  if (typeof path !== "string" && !isUint8Array(path))
    throw $ERR_INVALID_ARG_TYPE(propName, ["string", "Buffer", "URL"], path);
  let err = nullCheck(path, propName, !1);
  if (err !== void 0)
    throw err;
}
function getValidatedPath(fileURLOrPath, propName = "path") {
  let path = typeof fileURLOrPath === "string" ? fileURLOrPath : require("internal/bun/url").toPathIfFileURL(fileURLOrPath);
  return validatePath(path, propName), path;
}
function isUint8Array(value) {
  return typeof value === "object" && value !== null && require("util/types").isUint8Array(value);
}
var Error = globalThis.Error;
function genericNodeError(message, errorProperties) {
  let err = new Error(message);
  return ObjectAssign(err, errorProperties), err;
}
function ERR_UNKNOWN_SIGNAL(name) {
  let err = TypeError(`Unknown signal: ${name}`);
  return err.code = "ERR_UNKNOWN_SIGNAL", err;
}
function ERR_INVALID_OPT_VALUE(name, value) {
  let err = TypeError(`The value "${value}" is invalid for option "${name}"`);
  return err.code = "ERR_INVALID_OPT_VALUE", err;
}

class SystemError extends Error {
  path;
  syscall;
  errno;
  code;
  constructor(message, path, syscall, errno, code) {
    super(message);
    this.path = path, this.syscall = syscall, this.errno = errno, this.code = code;
  }
  get name() {
    return "SystemError";
  }
}
var in_default = {
  ChildProcess,
  spawn,
  execFile,
  exec,
  fork,
  spawnSync,
  execFileSync,
  execSync
};
module.exports = in_default;

// From src/js/node/child_process.ts:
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
