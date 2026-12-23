const ArrayPrototypeSlice = Array.prototype.slice;
const StringPrototypeIndexOf = String.prototype.indexOf;
const StringPrototypeSlice = String.prototype.slice;

const etimedoutErrorCode: () => number = $bindgen("node_util_binding.bind.ts", "etimedoutErrorCode");
const enobufsErrorCode: () => number = $bindgen("node_util_binding.bind.ts", "enobufsErrorCode");

/** The environment as an object. Takes the place of `envPairs` while only this library reads the options. */
const kBunEnv = Symbol("bunEnv");

// Bun.spawn() reports the low byte of an exit code, which has 32 bits on Windows.
// Bun.spawnSync() makes /dev/null of a "pipe" for stdin.
function markAsChildProcessOptions<T extends object>(options: T): T {
  $putByIdDirectPrivate(options as any, "internal", true);
  return options;
}

function parseEnvPairs(envPairs: string[] | undefined): Record<string, string> | undefined {
  if (!envPairs) return undefined;
  const resEnv = {};
  for (const line of envPairs) {
    // A name can start with "=" on Windows.
    const separator = StringPrototypeIndexOf.$call(line, "=", 1);
    if (separator === -1) resEnv[line] = "";
    else resEnv[StringPrototypeSlice.$call(line, 0, separator)] = StringPrototypeSlice.$call(line, separator + 1);
  }
  return resEnv;
}

// Windows can only end a process. https://github.com/nodejs/node/blob/v26.12.1/src/process_wrap.cc#L366-L371
function toPlatformSignal(signal: number | undefined) {
  if (process.platform !== "win32" || !signal) return signal;
  const { SIGINT, SIGKILL, SIGQUIT, SIGTERM } = $processBindingConstants.os.signals;
  return signal === SIGTERM || signal === SIGINT || signal === SIGQUIT ? signal : SIGKILL;
}

function toBunStdio({ type, fd, input }, index: number) {
  if (input != null) return input.byteLength === 0 ? "pipe" : input;
  switch (type) {
    case "ignore":
      return null;
    case "inherit":
      return fd === undefined || fd === index ? type : fd;
    case "fd":
      return fd;
    case "overlapped":
      return "pipe";
    default:
      return type;
  }
}

/** Takes and returns what https://github.com/nodejs/node/blob/v26.12.1/src/spawn_sync.cc does. `error` is an Error if it has no errno. */
function spawnSync(options) {
  var error;
  try {
    var {
      stdout = null,
      stderr = null,
      exitCode,
      signalCode,
      exitedDueToTimeout,
      exitedDueToMaxBuffer,
      pid,
    }: Omit<Bun.SyncSubprocess, "exitCode" | "stdout" | "stderr"> & {
      exitCode: number | null;
      stdout?: Buffer | number | null;
      stderr?: Buffer | number | null;
    } = Bun.spawnSync(
      markAsChildProcessOptions({
        // Bun.spawn() expects cmd[0] to be the command to run, and argv0 to replace the first arg when running the command.
        cmd: [options.file, ...ArrayPrototypeSlice.$call(options.args, 1)],
        env: options[kBunEnv] || parseEnvPairs(options.envPairs) || process.env,
        cwd: options.cwd || undefined,
        stdio: options.stdio.map(toBunStdio),
        detached: options.detached,
        uid: options.uid,
        gid: options.gid,
        cgroup: options.cgroup,
        windowsVerbatimArguments: options.windowsVerbatimArguments,
        windowsHide: options.windowsHide,
        argv0: options.args[0],
        timeout: options.timeout,
        killSignal: toPlatformSignal(options.killSignal),
        maxBuffer: options.maxBuffer,
      }),
    );
  } catch (err: any) {
    if (err?.code === "ERR_ACCESS_DENIED") throw err;
    error = err;
    stdout = null;
    stderr = null;
    // Bun.spawnSync puts `pid`, `exitCode` and `signalCode` on the error it throws when the process ran and its
    // output was lost. Any other error means the process never ran, which node reports as `status: null` and
    // `pid: 0`.
    exitCode = err?.exitCode ?? null;
    signalCode = err?.signalCode;
    pid = err?.pid ?? 0;
  }

  const result: { error?: number | Error; [key: string]: unknown } = {
    // A signal with no name (a number from Bun.spawn) is "" in node: https://github.com/nodejs/node/blob/v26.3.0/src/spawn_sync.cc#L732
    signal: typeof signalCode === "number" ? "" : (signalCode ?? null),
    status: exitCode,
    // TODO: Need to expose extra pipes from Bun.spawnSync to child_process
    // node: `output` is null when the process never ran.
    // Bun.spawnSync returns the number of a file descriptor that the output went to.
    output:
      error !== undefined && error?.pid === undefined
        ? null
        : [null, typeof stdout === "number" ? null : stdout, typeof stderr === "number" ? null : stderr],
    pid,
  };

  if (error) result.error = process.binding("uv")[`UV_${error.code}`] ?? error;
  else if (exitedDueToMaxBuffer) result.error = enobufsErrorCode();
  else if (exitedDueToTimeout) result.error = etimedoutErrorCode();

  return result;
}

export default { kBunEnv, markAsChildProcessOptions, parseEnvPairs, spawnSync, toPlatformSignal };
