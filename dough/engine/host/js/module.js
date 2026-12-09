"use strict";
// `node:module`
const errors = require("internal/errors");
const natives = binding.commonJS();
const { Module } = natives;
const WRAPPER = ["(function(exports,require,module,__filename,__dirname){", "})"];
const REQUIRE_RESOLVE = 4;

const builtinModules = `_http_agent _http_client _http_common _http_incoming _http_outgoing _http_server _stream_duplex _stream_passthrough
  _stream_readable _stream_transform _stream_wrap _stream_writable _tls_common _tls_wrap assert assert/strict async_hooks buffer bun:ffi
  bun:jsc bun:sqlite bun:test bun child_process cluster console constants crypto dgram diagnostics_channel dns dns/promises domain events
  fs fs/promises http http2 https inspector inspector/promises module net node:sqlite os path path/posix path/win32 perf_hooks process
  punycode querystring readline readline/promises repl stream stream/consumers stream/promises stream/web string_decoder sys timers
  timers/promises tls trace_events tty undici url util util/types v8 vm wasi worker_threads ws zlib`.split(/\s+/);

function setWrapper(start, end) {
  [start, end] = [`${start}`, `${end}`];
  if (start === WRAPPER[0] && end === WRAPPER[1]) natives.setWrapper();
  else binding.expectLenience(), natives.setWrapper(start, end);
}

function newWrapper() {
  const wrapper = WRAPPER.slice();
  const trap =
    act =>
    (target, ...rest) => {
      const [start, end] = wrapper;
      act(wrapper, ...rest);
      try {
        setWrapper(wrapper[0], wrapper[1]);
      } catch (error) {
        wrapper[0] = start;
        wrapper[1] = end;
        throw error;
      }
      return true;
    };
  return new Proxy(wrapper, {
    __proto__: null,
    set: trap(Reflect.set),
    defineProperty: trap(Reflect.defineProperty),
    deleteProperty: trap(Reflect.deleteProperty),
  });
}

const methods = {
  _findPath(request, paths, isMain) {
    request = `${request}`;
    if (!Array.isArray(paths) && !request.startsWith("/")) return false;
    for (const path of Array.isArray(paths) ? paths : [""]) {
      try {
        return binding.resolveFor(request, `${path}`, true, REQUIRE_RESOLVE);
      } catch (e) {
        if (!(e instanceof errors.ResolveMessage)) throw e;
      }
    }
    return false;
  },
  _initPaths() {
    const { HOME, NODE_PATH } = process.env;
    const path = require("internal/paths");
    const paths = [path.resolve(process.execPath, "..", "..", "lib", "node")];
    if (HOME) paths.unshift(path.resolve(HOME, ".node_modules"), path.resolve(HOME, ".node_libraries"));
    if (NODE_PATH) paths.unshift(...NODE_PATH.split(":").filter(Boolean));
    Module.globalPaths = paths;
  },
  _load(request) {},
  _preloadModules() {},
  _stat(path) {
    path = `${path}`;
    try {
      return +binding.fs().statSync(path.split("\0")[0]).isDirectory();
    } catch {
      return -1;
    }
  },
  createRequire(from) {
    if (arguments.length === 0) throw binding.coded(new TypeError("createRequire() requires at least one argument"), "ERR_MISSING_ARGS");
    let path = `${from}`;
    if (!path.startsWith("/")) {
      const url = require("internal/whatwg-url").URL.parse(path);
      if (url?.protocol !== "file:")
        throw errors.ERR_INVALID_ARG_VALUE("filename", from, "must be a file URL object, file URL string, or absolute path string");
      path = url.pathname.replace(/(%[0-9a-f]{2})+/gi, escapes => Buffer.from(escapes.replaceAll("%", ""), "hex").toString());
    }
    return natives.requireAt(path.endsWith("/") ? require("internal/paths").join(path, "noop.js") : path);
  },
  enableCompileCache(options) {
    const { directory, portable } = typeof options === "object" && options !== null ? options : { __proto__: null, directory: options };
    if (directory !== undefined && typeof directory !== "string")
      throw binding.coded(new TypeError("cacheDir should be a string"), "ERR_INVALID_ARG_TYPE");
    return binding.enableCompileCache(directory, portable);
  },
  findSourceMap(path) {},
  flushCompileCache: binding.flushCompileCache,
  getCompileCacheDir: binding.getCompileCacheDir,
  register(specifier) {},
  runMain(path, more) {
    binding.runFile(`${path}`);
  },
  syncBuiltinESMExports() {},
  wrap(code) {
    return `(function (exports, require, module, __filename, __dirname) { ${code}\n});`;
  },
};

let { runMain } = methods;
const accessors = {
  __proto__: null,
  _resolveFilename: Object.getOwnPropertyDescriptor(Module, "_resolveFilename"),
  runMain: {
    get: () => runMain,
    set(value) {
      if (Object(value) !== value && typeof value !== "string" && typeof value !== "symbol" && typeof value !== "bigint") return;
      runMain = value;
      natives.setRunMain(value === methods.runMain ? undefined : value);
    },
  },
  wrapper: { get: () => newWrapper(), set: value => void (Object(value) === value && setWrapper(value[0], value[1])) },
};
const values = {
  ...methods,
  _cache: natives.cache,
  _debug: {},
  _extensions: natives.extensions,
  _nodeModulePaths: natives._nodeModulePaths,
  _pathCache: { __proto__: null },
  _resolveLookupPaths: natives._resolveLookupPaths,
  builtinModules,
  constants: { __proto__: null, compileCacheStatus: { __proto__: null, FAILED: 0, ENABLED: 1, ALREADY_ENABLED: 2, DISABLED: 3 } },
  globalPaths: [],
  isBuiltin: natives.isBuiltin,
  SourceMap: binding.newSourceMapClass(),
  Module,
};

delete Module._resolveFilename;
const inOrder = Object.keys({ ...values, ...accessors }).sort((a, b) => (a === "Module" || (b !== "Module" && a.toLowerCase() > b.toLowerCase()) ? 1 : -1));
for (const name of inOrder)
  Object.defineProperty(Module, name, { __proto__: null, ...(accessors[name] ?? { value: values[name], writable: true }), enumerable: true, configurable: true });
Object.defineProperty(Module, "prototype", { __proto__: null, value: { require: natives.require, _compile: natives.compile }, writable: true, configurable: false });
binding.dress(Module, "_initPaths=/0");
natives.isReady();

module.exports = Module;
