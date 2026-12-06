// The parts of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/worker_thread.js that come before the script.
const { messageTypes } = require("internal/worker/io");
const { getOptionValue } = require("internal/options");
const { validateInt32 } = require("internal/validators");

const binding = $cpp("Worker.cpp", "createNodeWorkerBootstrapBinding") as {
  configure(runsScript: boolean, preloads: string[], postError: (error: unknown) => void): void;
  evaluateModule(key: string, source?: string, url?: string): Promise<unknown>;
  evaluateScript(source: string, url: string): void;
  scriptOfURL(url: string): string | undefined;
  addUnmanagedFd(fd: number): boolean;
  removeUnmanagedFd(fd: number): boolean;
};
const isBunTest: () => boolean = $bindgen("jest.bind.ts", "isBunTest");

interface Script {
  kind: "classic" | "data-url" | "web";
  filename: string;
  source?: string;
}

let envPort: MessagePort | undefined;
let scriptToRun: Script | undefined;

function asNodeError(error: any) {
  const first = error instanceof AggregateError ? error.errors?.[0] : undefined;
  if (first instanceof BuildMessage) error = first;
  if (error instanceof BuildMessage) return new SyntaxError(error.message);
  if (error instanceof ResolveMessage) {
    const converted: Error & { code?: string } = new Error(error.message);
    converted.code = error.code;
    return converted;
  }
  if (error instanceof RangeError && error.message === "Maximum call stack size exceeded.") {
    error.message = "Maximum call stack size exceeded";
  }
  return error;
}

function postError(error: unknown) {
  let serialized;
  try {
    serialized = require("internal/error_serdes").serializeError(asNodeError(error));
  } catch {}
  envPort!.postMessage(
    serialized
      ? { type: messageTypes.ERROR_MESSAGE, error: serialized }
      : { type: messageTypes.COULD_NOT_SERIALIZE_ERROR },
  );
}

// `--preload` and the preloads of `bun test` are for the main thread.
function getPreloads(): string[] {
  const preloads = [...getOptionValue("--require"), ...getOptionValue("--import")];
  if (preloads.length === 0 || isBunTest()) return [];
  const { execArgv } = process;
  return preloads.filter(
    preload => !execArgv.includes(`--preload=${preload}`) && execArgv[execArgv.indexOf(preload) - 1] !== "--preload",
  );
}

function trackUnmanagedFds() {
  if (getOptionValue("--experimental-vfs")) require("internal/vfs/fs_hooks").install();
  const { fsModule } = require("internal/shared");
  if (fsModule.isLoaded) trackUnmanagedFdsOf(require("node:fs"));
  else fsModule.onLoad = trackUnmanagedFdsOf;
}

function trackUnmanagedFdsOf(fs: $BunModules["node:fs"]) {
  const { open, openSync, close, closeSync } = fs;
  const kVirtual = 0x40000000;
  function add(fd: number) {
    if (fd & kVirtual) return;
    if (!binding.addUnmanagedFd(fd)) process.emitWarning(`File descriptor ${fd} opened in unmanaged mode twice`);
  }
  function remove(fd: number) {
    validateInt32(fd, "fd", 0);
    if (fd & kVirtual) return;
    if (!binding.removeUnmanagedFd(fd)) {
      process.emitWarning(`File descriptor ${fd} closed but not opened in unmanaged mode`);
    }
  }
  const tracked = {
    open(_path, _flags, _mode, _callback) {
      const index = arguments.length < 3 ? 1 : typeof arguments[2] === "function" ? 2 : 3;
      const opened = arguments[index];
      if (typeof opened === "function") {
        arguments[index] = (error, fd) => {
          if (!error) add(fd);
          opened(error, fd);
        };
      }
      return open.$apply(this, arguments);
    },
    openSync(path, flags, mode) {
      const fd = openSync(path, flags, mode);
      add(fd);
      return fd;
    },
    close(fd, callback = undefined) {
      remove(fd);
      return close(fd, callback);
    },
    closeSync(fd) {
      remove(fd);
      return closeSync(fd);
    },
  };
  Object.assign(fs, tracked);
}

function bootstrap(data: { envPort: MessagePort; script?: Script; tracksUnmanagedFds: boolean }) {
  envPort = data.envPort;
  scriptToRun = data.script;
  binding.configure(scriptToRun !== undefined, getPreloads(), postError);
  if (data.tracksUnmanagedFds) trackUnmanagedFds();
  if (scriptToRun?.kind === "web") require("internal/worker/web").installGlobalScope(scriptToRun);
}

export default {
  bootstrap,
  evaluateModule: binding.evaluateModule,
  evaluateScript: binding.evaluateScript,
  scriptOfURL: binding.scriptOfURL,
  getScript: () => scriptToRun!,
};
