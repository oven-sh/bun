// The parts of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/main/worker_thread.js that come before the script.
const { messageTypes } = require("internal/worker/io");
const { getOptionValue, withoutMainThreadPreloads } = require("internal/options");
const { validateInt32 } = require("internal/validators");

const { evaluateModule, evaluateScript } = $cpp("ModuleHooks.cpp", "Bun::createEvaluateSourceBinding") as {
  evaluateModule(key: string, source?: string, url?: string): Promise<unknown>;
  evaluateScript(source: string, url: string): void;
};
const configure = $bindgen("Worker.bind.ts", "configure");
const addUnmanagedFd = $bindgen("Worker.bind.ts", "addUnmanagedFd");
const removeUnmanagedFd = $bindgen("Worker.bind.ts", "removeUnmanagedFd");
const isBunTest: () => boolean = $bindgen("jest.bind.ts", "isBunTest");

interface Script {
  kind: "classic" | "data-url" | "web";
  filename: string;
  source?: string;
}

const { postMessage } = MessagePort.prototype;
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
  postMessage.$call(
    envPort!,
    serialized
      ? { type: messageTypes.ERROR_MESSAGE, error: serialized }
      : { type: messageTypes.COULD_NOT_SERIALIZE_ERROR },
  );
}

// The preloads of `bun test` are for the main thread.
function getPreloads(): string[] {
  const preloads = [...getOptionValue("--require"), ...getOptionValue("--import")];
  if (preloads.length === 0 || isBunTest()) return [];
  return withoutMainThreadPreloads(preloads);
}

function trackUnmanagedFds() {
  if (getOptionValue("--experimental-vfs")) require("internal/vfs/fs_hooks").install();
  const { fsModule } = require("internal/shared");
  if (fsModule.isLoaded) installUnmanagedFdTracking(require("node:fs"));
  else fsModule.onLoad = installUnmanagedFdTracking;
}

function installUnmanagedFdTracking(fs: $BunModules["node:fs"]) {
  const { open, openSync, close, closeSync } = fs;
  const { VFS_FD_MASK } = require("internal/shared");
  function add(fd: number) {
    if (fd & VFS_FD_MASK) return;
    if (!addUnmanagedFd(fd)) process.emitWarning(`File descriptor ${fd} opened in unmanaged mode twice`);
  }
  function remove(fd: number) {
    validateInt32(fd, "fd", 0);
    if (fd & VFS_FD_MASK) return;
    if (!removeUnmanagedFd(fd)) {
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
  configure(scriptToRun !== undefined, getPreloads(), postError);
  if (data.tracksUnmanagedFds) trackUnmanagedFds();
  if (scriptToRun?.kind === "web") require("internal/worker/web").installGlobalScope(scriptToRun);
}

export default {
  bootstrap,
  evaluateModule,
  evaluateScript,
  getScript: () => scriptToRun!,
};
