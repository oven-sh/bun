// Since runtime.js loads first in the bundler, Ref.none will point at this
// value. And since it isnt exported, it will always be tree-shaken away.
var __INVALID__REF__;

// This ordering is deliberate so that the printer optimizes
// them into a single destructuring assignment.
var __create = Object.create;
var __descs = Object.getOwnPropertyDescriptors;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;

// Shared getter/setter functions: .bind(obj, key) avoids creating a closure
// and JSLexicalEnvironment per property. BoundFunction is much cheaper.
// Must be regular functions (not arrows) so .bind() can set `this`.
function __accessProp(key) {
  return this[key];
}

// This is used to implement "export * from" statements. It copies properties
// from the imported module to the current module's ESM export object. If the
// current module is an entry point and the target format is CommonJS, we
// also copy the properties to "module.exports" in addition to our module's
// internal ESM export object.
export var __reExport = (target, mod, secondTarget) => {
  // An external CommonJS re-export target may set "module.exports" to null,
  // undefined, or a primitive; only objects and functions have named exports.
  var keys = (mod && typeof mod === "object") || typeof mod === "function" ? __getOwnPropNames(mod) : [];
  for (let key of keys)
    if (!__hasOwnProp.call(target, key) && key !== "default")
      __defProp(target, key, {
        get: __accessProp.bind(mod, key),
        enumerable: true,
      });

  if (secondTarget) {
    for (let key of keys)
      if (!__hasOwnProp.call(secondTarget, key) && key !== "default")
        __defProp(secondTarget, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true,
        });

    return secondTarget;
  }
};

/*__PURE__*/
var __toESMCache_node;
/*__PURE__*/
var __toESMCache_esm;

// Converts the module from CommonJS to ESM. "default" is "module.exports",
// except outside node mode when "__esModule" is truthy and the module has its
// own "default" property. `bun run` uses the same rule.
export var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? (__toESMCache_node ??= new WeakMap()) : (__toESMCache_esm ??= new WeakMap());
    var cached = cache.get(mod);
    if (cached) return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to =
    isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default")
      ? __defProp(target, "default", { value: mod, enumerable: true })
      : target;

  // A CommonJS module may legitimately set "module.exports" to null,
  // undefined, or a primitive; only objects and functions have named exports.
  if ((mod && typeof mod === "object") || typeof mod === "function")
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true,
        });

  if (canCache) cache.set(mod, to);
  return to;
};

// Converts the module from ESM to CommonJS. This clones the input module
// object with the addition of a non-enumerable "__esModule" property set
// to "true", which overwrites any existing export named "__esModule".
export var __toCommonJS = from => {
  var entry = (__moduleCache ??= new WeakMap()).get(from),
    desc;
  if (entry) return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if ((from && typeof from === "object") || typeof from === "function")
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable,
        });
  __moduleCache.set(from, entry);
  return entry;
};
/*__PURE__*/
var __moduleCache;

// When you do know the module is CJS
export var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// A module that threw runs again, as in Node.js.
export var __commonJSRetry = (cb, mod) => () => {
  try {
    return (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
  } catch (e) {
    throw ((mod = 0), e);
  }
};

// For an import of such a module: as in Node.js, the first one settles it. If it threw then, it doesn't run again, and if a module
// of its own cycle has imported it while it still ran, a later import gets what it had exported.
export var __importOnce = load => {
  var modules = (__importedCommonJS ??= new WeakMap()),
    module = modules.get(load);
  if (!module) {
    try {
      module = { exports: load() };
    } catch (e) {
      module = { error: [e] };
    }
    modules.set(load, module);
  }
  if (module.error) throw module.error[0];
  return module.exports;
};
/*__PURE__*/
var __importedCommonJS;

export var __name = (target, name) => {
  Object.defineProperty(target, "name", {
    value: name,
    enumerable: false,
    configurable: true,
  });

  return target;
};

// `__export` with setters, for `deprecatedNamespaceObjectSetters: true`
var __returnValue = v => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}

export var __exportSetters = /* @__PURE__ */ (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name),
    });
};

// ESM export -> CJS export
export var __export = /* @__PURE__ */ (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
    });
};

function __exportValueSetter(name, newValue) {
  this[name] = newValue;
}

export var __exportValue = (target, all) => {
  for (var name in all) {
    __defProp(target, name, {
      get: __accessProp.bind(all, name),
      set: __exportValueSetter.bind(all, name),
      enumerable: true,
      configurable: true,
    });
  }
};

export var __exportDefault = (target, value) => {
  __defProp(target, "default", {
    get: () => value,
    set: newValue => (value = newValue),
    enumerable: true,
    configurable: true,
  });
};

// A build leaves out what is in a region like this one until a file asks for it. No other helper may use it.
// #region lowered syntax
function __hasAnyProps(obj) {
  for (let key in obj) return true;
  return false;
}

function __mergeDefaultProps(props, defaultProps) {
  var result = __create(defaultProps, __descs(props));

  for (let key in defaultProps) {
    if (result[key] !== undefined) continue;

    result[key] = defaultProps[key];
  }
  return result;
}
export var __merge = (props, defaultProps) => {
  return !__hasAnyProps(defaultProps)
    ? props
    : !__hasAnyProps(props)
      ? defaultProps
      : __mergeDefaultProps(props, defaultProps);
};

export var __legacyDecorateClassTS = function (decorators, target, key, desc) {
  var c = arguments.length,
    r = c < 3 ? target : desc === null ? (desc = Object.getOwnPropertyDescriptor(target, key)) : desc,
    d;
  if (typeof Reflect === "object" && typeof Reflect.decorate === "function")
    r = Reflect.decorate(decorators, target, key, desc);
  else
    for (var i = decorators.length - 1; i >= 0; i--)
      if ((d = decorators[i])) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
  return (c > 3 && r && Object.defineProperty(target, key, r), r);
};

export var __legacyDecorateParamTS = (index, decorator) => (target, key) => decorator(target, key, index);

export var __legacyMetadataTS = (k, v) => {
  if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};

// Internal helpers for ES decorators
var __knownSymbol = (name, symbol) => ((symbol = Symbol[name]) ? symbol : Symbol.for("Symbol." + name));
var __typeError = msg => {
  throw TypeError(msg);
};
var __defNormalProp = (obj, key, value) =>
  key in obj
    ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value })
    : (obj[key] = value);

// ES decorator helpers
export var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
var __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);
export var __privateIn = (member, obj) =>
  Object(obj) !== obj ? __typeError('Cannot use the "in" operator on this value') : member.has(obj);
export var __privateGet = (obj, member, getter) => (
  __accessCheck(obj, member, "read from private field"),
  getter ? getter.call(obj) : member.get(obj)
);
export var __privateAdd = (obj, member, value) =>
  member.has(obj)
    ? __typeError("Cannot add the same private member more than once")
    : member instanceof WeakSet
      ? member.add(obj)
      : member.set(obj, value);
export var __privateSet = (obj, member, value, setter) => (
  __accessCheck(obj, member, "write to private field"),
  setter ? setter.call(obj, value) : member.set(obj, value),
  value
);
export var __privateMethod = (obj, member, method) => (__accessCheck(obj, member, "access private method"), method);

export var __decoratorStart = base => [, , , __create(base?.[__knownSymbol("metadata")] ?? null)];
var __decoratorStrings = ["class", "method", "getter", "setter", "accessor", "field", "value", "get", "set"];
var __expectFn = fn => (fn !== void 0 && typeof fn !== "function" ? __typeError("Function expected") : fn);
var __decoratorContext = (kind, name, done, metadata, fns) => ({
  kind: __decoratorStrings[kind],
  name,
  metadata,
  addInitializer: fn => (done._ ? __typeError("Already initialized") : fns.push(__expectFn(fn || null))),
});
export var __decoratorMetadata = (array, target) => __defNormalProp(target, __knownSymbol("metadata"), array[3]);
export var __runInitializers = (array, flags, self, value) => {
  for (var i = 0, fns = array[flags >> 1], n = fns && fns.length; i < n; i++)
    flags & 1 ? fns[i].call(self) : (value = fns[i].call(self, value));
  return value;
};
export var __decorateElement = (array, flags, name, decorators, target, extra) => {
  var fn,
    it,
    done,
    ctx,
    access,
    k = flags & 7,
    s = !!(flags & 8),
    p = !!(flags & 16);
  var j = k > 3 ? array.length + 1 : k ? (s ? 1 : 2) : 0,
    key = __decoratorStrings[k + 5];
  var initializers = k > 3 && (array[j - 1] = []),
    extraInitializers = array[j] || (array[j] = []);
  var desc =
    k &&
    (!p && !s && (target = target.prototype),
    k < 5 &&
      (k > 3 || !p) &&
      __getOwnPropDesc(
        k < 4
          ? target
          : {
              get [name]() {
                return __privateGet(this, extra);
              },
              set [name](x) {
                __privateSet(this, extra, x);
              },
            },
        name,
      ));
  k ? p && k < 4 && __name(extra, (k > 2 ? "set " : k > 1 ? "get " : "") + name) : __name(target, name);

  for (var i = decorators.length - 1; i >= 0; i--) {
    ctx = __decoratorContext(k, name, (done = {}), array[3], extraInitializers);

    if (k) {
      ((ctx.static = s),
        (ctx.private = p),
        (access = ctx.access = { has: p ? x => __privateIn(target, x) : x => name in x }));
      if (k ^ 3)
        access.get = p
          ? x => (k ^ 1 ? __privateGet : __privateMethod)(x, target, k ^ 4 ? extra : desc.get)
          : x => x[name];
      if (k > 2)
        access.set = p ? (x, y) => __privateSet(x, target, y, k ^ 4 ? extra : desc.set) : (x, y) => (x[name] = y);
    }

    it = (0, decorators[i])(
      k ? (k < 4 ? (p ? extra : desc[key]) : k > 4 ? void 0 : { get: desc.get, set: desc.set }) : target,
      ctx,
    );
    done._ = 1;

    if (k ^ 4 || it === void 0)
      __expectFn(it) && (k > 4 ? initializers.unshift(it) : k ? (p ? (extra = it) : (desc[key] = it)) : (target = it));
    else if (typeof it !== "object" || it === null) __typeError("Object expected");
    else
      (__expectFn((fn = it.get)) && (desc.get = fn),
        __expectFn((fn = it.set)) && (desc.set = fn),
        __expectFn((fn = it.init)) && initializers.unshift(fn));
  }

  return (
    k || __decoratorMetadata(array, target),
    desc && __defProp(target, name, desc),
    p ? (k ^ 4 ? extra : desc) : target
  );
};
// #endregion

// A module whose evaluation threw throws the same error on every later import.
export var __esm = (fn, res, err) => () => {
  if (fn)
    try {
      res = fn((fn = 0));
    } catch (e) {
      err = [e];
    }
  if (err) throw err[0];
  return res;
};

// The modules of an import cycle fail together: one that has run already throws the error of the cycle too.
export var __esmInCycle = (fn, cycle, res) => () => {
  if (fn)
    try {
      res = fn((fn = 0));
    } catch (e) {
      (__errorsOfCycles ??= {})[cycle] ??= [e];
    }
  if (__errorsOfCycles?.[cycle]) throw __errorsOfCycles[cycle][0];
  return res;
};
/*__PURE__*/
var __errorsOfCycles;

// Modules that wait for a top-level await, loaded in the order of https://tc39.es/ecma262/#sec-moduleevaluation.
// `state` is 1 while the imports of the module are loaded, 2 while it waits or runs, and 3 at the end.
var __asyncModules = 0;
// How often code outside of a wrapper has awaited a module that was done already.
var __unwrappedAwaits = 0;
// The last place in the queue that this code or a module that it imports has got.
var __unwrappedOrder;
// The modules that may run now, in the order in which they began to wait.
var __due = [];
// Whether a call of `__finishModule` is running them.
var __isRunningDue;

// In Node.js, a program loads all that its import statements lead to before anything runs. So these places lie in front of
// the ones that an import() gives later.
var __nextUnwrappedOrder = () => (__unwrappedOrder = (__unwrappedOrder ?? ++__asyncModules) + 1e-6);

var __addDue = module => {
  var low = 0,
    high = __due.length;
  while (low < high) {
    var middle = (low + high) >> 1;
    if (__due[middle].order < module.order) low = middle + 1;
    else high = middle;
  }
  __due.splice(low, 0, module);
};

// Runs the modules that waited only for `module`.
var __finishModule = async module => {
  var finish = module => {
    module.state = 3;
    for (var it of module.importers) if (it.state < 3 && !it.root?.error && !--it.waiting) __addDue(it);
    module.importers = [];
    // Unwrapped code goes on before whoever awaits an import() of the module.
    if (__due[0]?.isUnwrapped) __due[0].settle[0]();
    module.settle?.[0]();
  };
  finish(module);
  if (__isRunningDue) return;
  __isRunningDue = 1;
  for (var it; (it = __due.shift());) {
    if (it.state > 2) continue;
    if (it.isUnwrapped) {
      it.state = 3;
      it.settle[0]();
      // Its code runs in the next microtask, and in the one after that if it awaits a module that is done. The modules
      // behind it come after that.
      do {
        var awaits = __unwrappedAwaits;
        await 0;
      } while (awaits != __unwrappedAwaits);
    } else if (it.isAsync) __runAsyncModule(it);
    else
      try {
        it.run();
        finish(it);
      } catch (e) {
        __failModule(it, e);
      }
  }
  __isRunningDue = 0;
};

var __failModule = (module, error) => {
  if (module.state > 2) return;
  module.error = [error];
  module.state = 3;
  for (var it of module.importers) if (it.isUnwrapped) __failModule(it, error);
  module.settle?.[1]();
  module.importers.forEach(it => __failModule(it, error));
};

var __runAsyncModule = module =>
  module.run().then(
    () => {
      if (module.state < 3) __finishModule(module);
    },
    e => __failModule(module, e),
  );

var __loadModule = (module, stack) => {
  var index = (module.index = module.lowest = stack.count++);
  module.state = 1;
  stack.push(module);
  for (var it of (module.imports && module.imports()) || []) {
    if (!it.run) {
      it();
      continue;
    }
    if (!it.state) __loadModule(it, stack);
    // An import() has loaded it earlier, so its place is too far behind.
    else if (stack.isUnwrapped && it.state == 2 && it.order > __unwrappedOrder) {
      it.order = __nextUnwrappedOrder();
      var place = __due.indexOf(it);
      if (place >= 0) __addDue(__due.splice(place, 1)[0]);
    }
    if (it.state < 2) it.lowest < module.lowest && (module.lowest = it.lowest);
    else if ((it = it.root).error) throw it.error[0];
    if (it.order && it.state < 3 && !it.isAsking) {
      module.waiting++;
      it.importers.push(module);
    }
  }
  // It would have begun to wait with the others if the chunk had got here earlier.
  var isBehindOthers = stack.isUnwrapped && __due.length;
  if (module.waiting || module.isAsync || isBehindOthers) {
    module.order = stack.isUnwrapped ? __nextUnwrappedOrder() : ++__asyncModules;
    if (!module.waiting) isBehindOthers ? __addDue(module) : __runAsyncModule(module);
  } else module.run();
  if (module.lowest == index)
    do {
      it = stack.pop();
      it.root = module;
      it.state = it.order ? 2 : 3;
    } while (it != module);
};

// `imports` returns what the import statements load: functions like this one, and functions that run a module that waits for nothing.
export var __esmAsync = (imports, run, isAsync) => {
  // `isCall`: it is an import() or only starts the module. Otherwise code outside of a wrapper awaits it.
  var module = isCall => {
    var root = module.root || module;
    if (!root.promise) {
      root.promise = new Promise((resolve, reject) => (root.settle = [resolve, () => reject(root.error[0])]));
      // Whoever asks again gets the error.
      root.promise.catch(() => {});
      if (root.state) root.state > 2 && root.settle[+!!root.error]();
      else {
        var stack = [];
        stack.count = 0;
        stack.isUnwrapped = !isCall;
        try {
          __loadModule(root, stack);
          if (root.state > 2) root.settle[0]();
        } catch (e) {
          for (var it of stack) {
            it.root = it;
            it.error = [e];
            it.state = 3;
            it.settle?.[1]();
          }
        }
      }
    }
    if (isCall) return root.promise;
    if (root.state > 2) {
      __unwrappedAwaits++;
      return root.promise;
    }
    var importer = { isUnwrapped: 1, order: __nextUnwrappedOrder(), state: 2, waiting: 1, importers: [] };
    root.importers.push(importer);
    return new Promise((resolve, reject) => (importer.settle = [resolve, () => reject(importer.error[0])]));
  };
  return Object.assign(module, { imports, run, isAsync, waiting: 0, importers: [] });
};

// What an import() loads runs after the modules that are due already. If it is the last thing that a module does, those are
// the ones that waited for that module, which is done in the next microtask.
// `importer`: it awaits this, and the module imports it. Node.js stops there. Here what is loaded now doesn't wait for it.
export var __importAsync = async (module, get, importer) => {
  await 0;
  do await 0;
  while (__isRunningDue);
  importer = importer?.root || importer || {};
  importer.isAsking = 1;
  var promise = module(1);
  importer.isAsking = 0;
  await promise;
  return get?.();
};

// Runs where the module stands in its chunk. What stands behind it doesn't run if it failed at once.
export var __startAsync = module => {
  module(1);
  if (module.error) throw module.error[0];
};

// This is used for JSX inlining with React.
export var $$typeof = /* @__PURE__ */ Symbol.for("react.element");

export var __jsonParse = /* @__PURE__ */ a => JSON.parse(a);

export var __toBinary = base64 => {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
  var table = new Uint8Array(128);
  for (var i = 0; i < 64; i++) table[i < 26 ? i + 65 : i < 52 ? i + 71 : i < 62 ? i - 4 : i * 4 - 205] = i;
  var n = base64.length,
    bytes = new Uint8Array((((n - +(base64[n - 1] == "=") - +(base64[n - 2] == "=")) * 3) / 4) | 0);
  for (var i = 0, j = 0; i < n;) {
    var c0 = table[base64.charCodeAt(i++)],
      c1 = table[base64.charCodeAt(i++)],
      c2 = table[base64.charCodeAt(i++)],
      c3 = table[base64.charCodeAt(i++)];
    bytes[j++] = (c0 << 2) | (c1 >> 4);
    bytes[j++] = (c1 << 4) | (c2 >> 2);
    bytes[j++] = (c2 << 6) | c3;
  }
  return bytes;
};

// #region lowered syntax
// ASCII-only output escapes the non-ASCII text of a template literal, which is right for `strings` and wrong for
// `strings.raw`. `strings` is the engine's template object of the escaped text: one for each place in the source.
var __rawTemplates;
export var __rawTemplate = raw => strings => {
  var template = (__rawTemplates ??= new WeakMap()).get(strings);
  if (!template) {
    template = Object.freeze(__defProp(strings.slice(), "raw", { value: Object.freeze(raw) }));
    __rawTemplates.set(strings, template);
  }
  return template;
};

// React Compiler memo-cache slot sentinels.
export var __MEMO_CACHE_SENTINEL = /* @__PURE__ */ Symbol.for("react.memo_cache_sentinel");
export var __EARLY_RETURN_SENTINEL = /* @__PURE__ */ Symbol.for("react.early_return_sentinel");
// #endregion

// The namespace of a CommonJS module whose `exports.x = ...` were lifted to
// bindings stands in for `module.exports`: a write through it assigns the
// binding, so every importer sees it.
export var __exportCjs = /* @__PURE__ */ (target, getters, setters) => {
  for (var name in getters)
    __defProp(target, name, {
      get: getters[name],
      set: setters[name],
      enumerable: true,
      configurable: true,
    });
};
