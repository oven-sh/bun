// `require('internal/test/binding')` — Node.js-internal testing shim used by
// the vendored node test suite. Resolution is gated like
// `bun:internal-for-testing`: release builds require `--expose-internals`
// (or BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING); debug builds always allow it.
// See HardcodedModule::InternalTestBinding.

process.emitWarning("These APIs are for internal testing only. Do not use them.", "internal/test/binding");

const agent = require("internal/trace_events");

interface ErrnoError {
  errno: number;
}

const newRawSocketFd: (ipv6: boolean, stream: boolean) => number = $bindgen("udp_socket.bind.ts", "dgramNewSocketFd");
const listenRawFd: (fd: number) => void = $bindgen("udp_socket.bind.ts", "dgramListenFd");
const closeRawFd: (fd: number) => void = $bindgen("udp_socket.bind.ts", "dgramCloseFd");

// Just enough of internalBinding('tcp_wrap').TCP for vendored dgram tests to
// produce a listening stream descriptor and assert it gets rejected.
class TestTCPWrap {
  #fd = -1;

  constructor(_type: number) {
    this.#fd = newRawSocketFd(false, true);
  }

  get fd() {
    return this.#fd;
  }

  listen() {
    try {
      listenRawFd(this.#fd);
      return 0;
    } catch (err) {
      return typeof (err as ErrnoError | null | undefined)?.errno === "number" && (err as ErrnoError).errno < 0
        ? (err as ErrnoError).errno
        : -1;
    }
  }

  close() {
    if (this.#fd >= 0) {
      closeRawFd(this.#fd);
      this.#fd = -1;
    }
  }
}

// The prototype is that of the `_handle` of a net.Socket, whose methods vendored tests replace.
function TCP(type: number) {
  return new TestTCPWrap(type);
}
TCP.prototype = Object.getPrototypeOf($bindgen("node_net_binding.bind.ts", "newDetachedSocket")(false));

const { isInsideNodeModules } = require("internal/shared");

function safeGetenv(name: string) {
  return process.env[name];
}

let cachedUvBinding: Record<string, unknown> | undefined;

function nghttp2ErrorString(code: number) {
  const { NghttpError } = require("node:http2")[Symbol.for("::bunhttp2internals::")].util;
  return new NghttpError(code).message;
}

// Bun has no native handle classes. Tests only stub methods on these prototypes, which has no effect here.
class Http2Session {}
class Http2Stream {}

function internalBinding(name: string) {
  switch (name) {
    case "trace_events":
      return {
        trace: agent.trace,
        isTraceCategoryEnabled: agent.isTraceCategoryEnabled,
        getCategoryEnabledBuffer: agent.getCategoryEnabledBuffer,
      };
    case "inspector":
      return {
        isEnabled: () => require("node:inspector").url() !== undefined,
      };
    case "timers":
      return { getLibuvNow: $bindgen("Timer.bind.ts", "timerClockMs") };
    case "async_wrap":
      return {
        Providers: require("node:async_hooks").asyncWrapProviders,
        async_hook_fields: require("internal/async_hooks").async_hook_fields,
        constants: require("internal/async_hooks").constants,
        queueDestroyAsyncId: require("internal/async_hooks").queueDestroyAsyncId,
        getPromiseHooks: $newCppFunction("NodeAsyncHooks.cpp", "jsGetPromiseHooks", 0),
      };
    case "zlib": {
      const NativeZlib = $bindgen("node_zlib_binding.bind.ts", "NativeZlib") as any;
      return {
        Zlib: function Zlib(mode: number) {
          const handle = new NativeZlib(mode);
          require("internal/shared").asyncWrap.hooks?.initZlib(handle);
          return handle;
        },
      };
    }
    case "constants":
      // The real thing: os/fs/crypto/zlib/trace sections, same object node's
      // internalBinding("constants") exposes (ProcessBindingConstants.cpp).
      return $processBindingConstants;
    case "performance":
      return {
        constants: require("node:perf_hooks").constants,
        observerCounts: require("internal/shared").observerCounts,
      };
    case "config":
      return process.binding("config");
    case "http_parser":
      return process.binding("http_parser");
    case "quic":
      return require("internal/quic/binding");
    // Bun's own binding: its functions take other arguments than node's, and native code does not call them.
    case "fs":
      return require("internal/fs/binding");
    case "uv": {
      // Add getErrorMessage (which node's uv binding exposes) derived from the same native uv_e
      // table so messages can never diverge. Cached: node returns a stable object.
      // https://github.com/nodejs/node/blob/main/src/uv.cc
      if (cachedUvBinding === undefined) {
        const errmap: Map<number, [string, string]> = require("node:util").getSystemErrorMap();
        cachedUvBinding = {
          getErrorMessage: function getErrorMessage(n: number) {
            const entry = errmap.get(n);
            return entry !== undefined ? entry[1] : `Unknown system error ${n}`;
          },
        };
        Object.defineProperties(cachedUvBinding, Object.getOwnPropertyDescriptors(process.binding("uv")));
      }
      return cachedUvBinding;
    }
    // node's credentials binding: without setuid/setgid mismatch handling,
    // safeGetenv degenerates to a plain env read (same as node run normally).
    case "credentials":
      return { safeGetenv };
    case "buffer": {
      const { kMaxLength, kStringMaxLength } = require("node:buffer");
      const arrayBufferAlignedOffset = (buffer, alignment) => -(Bun as any).FFI.ptr(buffer) & (alignment - 1);
      const fill = (buffer, value, start, end) => Buffer.prototype.fill.$call(buffer, value, start, end);
      return { kMaxLength, kStringMaxLength, arrayBufferAlignedOffset, fill };
    }
    case "http2":
      return {
        ...require("node:http2")[Symbol.for("::bunhttp2internals::")].binding,
        Http2Session,
        Http2Stream,
        constants: require("node:http2").constants,
        nghttp2ErrorString,
      };
    case "udp_wrap":
      return { UDP: require("internal/dgram").UDP };
    case "tcp_wrap":
      return { TCP, constants: { SOCKET: 0, SERVER: 1 } };
    case "stream_wrap":
    case "tty_wrap":
      return process.binding(name);
    case "contextify":
      return {
        startSigintWatchdog: $newCppFunction("vm/SigintWatcher.cpp", "jsFunctionStartSigintWatchdog", 0),
        stopSigintWatchdog: $newCppFunction("vm/SigintWatcher.cpp", "jsFunctionStopSigintWatchdog", 0),
        watchdogHasPendingSigint: $newCppFunction("vm/SigintWatcher.cpp", "jsFunctionWatchdogHasPendingSigint", 0),
      };
    case "util":
      return {
        isInsideNodeModules,
        getProxyDetails: require("internal/util/inspect").getProxyDetails,
        previewEntries: require("internal/util/inspect").previewEntries,
      };
    case "heap_utils":
      // Bun has no graph of native objects. The tests of the options of heap snapshots do not read it.
      return { buildEmbedderGraph: () => [] };
    case "tls_wrap":
      return { HAVE_SSL_TRACE: true };
    case "crypto":
      return {
        SecureContext: $bindgen("SecureContext.bind.ts", "SecureContext"),
        addBlockedSPKIForTesting: $newCppFunction("NodeTLS.cpp", "addBlockedSPKIForTesting", 1),
        clearBlockedSPKIsForTesting: $newCppFunction("NodeTLS.cpp", "clearBlockedSPKIsForTesting", 0),
      };
    case "process_methods":
      return { causeSegfault: $bindgen("crash_handler_jsc.bind.ts", "crashHandler").segfault };
    case "builtins":
      return { builtinIds: $bindgen("node_options_binding.bind.ts", "builtinIds")() };
    case "cares_wrap":
      return require("internal/dns").cares;
    // The icu-era binding node exposed until nodejs/node#55156; vendored
    // tests like test-icu-punycode still consume it.
    case "icu": {
      return {
        toASCII: $bindgen("node_url_binding.bind.ts", "icuToASCII"),
        toUnicode: $bindgen("node_url_binding.bind.ts", "icuToUnicode"),
        // Node asked ICU's converter registry; answer from the runtime's encoding registry instead.
        hasConverter(label: string) {
          try {
            new TextDecoder(label);
            return true;
          } catch {
            return false;
          }
        },
      };
    }
    default: {
      const err = new Error(`No such binding: ${name}`);
      // node reports unknown/restricted bindings with this code.
      (err as Error & { code: string }).code = "ERR_INVALID_MODULE";
      throw err;
    }
  }
}

export default { internalBinding };
