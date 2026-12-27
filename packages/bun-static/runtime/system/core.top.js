// The system library is ordinary code that is compiled with a program in parts. src/system.ts puts it together.
//
// A *.top.js has functions and variables that the whole library sees, among them the intrinsics of src/js.
// Any other *.js runs when something that it provides is first used, or when another file requires it.
//
// A file may have a line of "// Spelled: " and a pattern. It is then only compiled if the text of the program matches, or if a compiled
// file requires it or gets a binding from it. Otherwise what it provides is the engine's. Likewise for a module that nothing names.
// "$optional(id)" is "require(id)" if that is compiled anyway, and else undefined.
//
// "$sys.name(...)" calls a function of static_tier/natives, and "$sys.name" is its number.
// "$prelude.name" is a member of SYSTEM in open/system.js. "$data.name" is from a *.build.ts.

var $descriptors;
/**
 * At the start of a line, with a literal key. That is one of:
 * - a global or a member of a built-in: "fetch", "Bun.spawn", "node:os.devNull"
 * - a module: "node:dns", "internal/fs/binding"
 * - what src/js gets from native code: "NodeTLS.cpp:getExtraCACertificates"
 */
function $provide(key, value) {
  ($descriptors ??= new Map()).set(key, { make: undefined, value });
}
function $provideLazily(key, make) {
  ($descriptors ??= new Map()).set(key, { make });
}
function $provideAccessor(key, get, set) {
  ($descriptors ??= new Map()).set(key, { make: undefined, get, set });
}
function $descriptorOf(key) {
  const found = $descriptors?.get(key);
  if (!found) throw new Error(`${key} is used while its file is loading`);
  return found.make ? ($provide(key, $making(found.make)), $descriptors.get(key)) : found;
}
/** As while a file loads, descriptors inherit nothing during this call. Elsewhere they need a null prototype for that. */
function $making(f) {
  $prelude.beginMaking();
  try {
    return f();
  } finally {
    $prelude.endMaking();
  }
}
function $provided(key) {
  return $descriptorOf(key).value;
}
var $firstEnv;
/** Whether it may have static workers. One of those has what inWorker.js puts into the second. */
var $hasThreads;
var $ofWorker;

/** Whether another thread may have its shared buffers. */
function $mayShare() {
  return $hasThreads || $prelude.engineLeads();
}

/** The linker calls this. */
function $runWorker(table, evaluate) {
  $optional("./threads").runWorker(table, evaluate);
}
$prelude.hooks.fallbacks = $loadFallbacks;
$prelude.hooks.supply = $supplierOf;
$prelude.hooks.takeMirrored = $takeMirrored;
/** See Op.ACCEPT. A class is only loaded for this if the function is named after it. */
$prelude.hooks.acceptClasses = (module, name, replaced) => {
  for (const key of Object.getOwnPropertyNames(module)) {
    if (key < "A" || key > "[") continue;
    const C = replaced.endsWith(key) ? module[key] : Reflect.getOwnPropertyDescriptor(module, key).value;
    if (typeof C !== "function" || $prelude.isInBoth(C)) continue;
    if (Object.isExtensible(C) && !Object.hasOwn(C, Symbol.hasInstance)) $standsFor(C, `${name}.${key}`);
  }
};
/** Takes the last function of the library. */
function $start(last) {
  $prelude.hooks.lastFunction = last;
  if ($hasEngineOptions()) $sys.expectPreloads();
  $startProcess();
  $firstEnv = process.env;
  $optional("./external");
  $optional("./threads")?.start();
  if ($hasEngineOptions()) $startWithEngine();
  if ($sys.startupVariable("NODE_USE_ENV_PROXY")) $makeGlobalAgents();
  $optional("./clustered");
}

/** These two start the engine, the second when its result is called. */
function $engineNative(key) {
  return $prelude.engine("native", key);
}
function $engineFunction(key) {
  let f;
  return function (...args) {
    f ??= $engineNative(key);
    return new.target ? new f(...args) : Reflect.apply(f, this, args);
  };
}
/** Makes "instanceof" true for the objects of the engine's version of a class too. */
function $standsFor(C, key) {
  const { value } = {
    value(o) {
      $prelude.noteInstanceTest(value);
      if (Function.prototype[Symbol.hasInstance].call(this, o)) return true;
      return this === C && $prelude.isHost(o) && $prelude.engine("instanceof", o, $inEngine(key));
    },
  };
  return Object.defineProperty(C, Symbol.hasInstance, { __proto__: null, value, configurable: true });
}
/** The engine's own "Bun.spawn" or "node:fs.cp". */
function $inEngine(key) {
  return $prelude.engine("original", key);
}
/** What Bun's native code sees of options, which is nothing of Object.prototype. */
function $optionsIn(options) {
  return $prelude.mayInheritOptions() && $isObject(options)
    ? new Proxy(options, { __proto__: null, get: $optionOf })
    : options;
}
function $optionOf(options, key) {
  if (!(key in Object.prototype)) return options[key];
  for (let o = options; o && o !== Object.prototype; o = Object.getPrototypeOf(o))
    if (Object.hasOwn(o, key)) return options[key];
}
/** Unlike a function, a native class gives its own prototype to the instance if `new.target` has none. */
function $nativeInstance(o, target, C) {
  return target === C || (target && $isObject(target.prototype)) ? o : Object.create(C.prototype);
}
/** See module-graphs.js. */
function $isInModuleGraph() {
  return !!$optional("./module-graphs")?.graphOf($sys.context());
}
/** For a callback that gives the program an answer. "drop" gets that instead. */
function $unlessDisposed(f, drop) {
  return $optional("./module-graphs")?.unlessDisposed(f, drop) ?? f;
}
/** A deprecation's code warns once, whoever warns under it. */
function $codesWarned() {
  return $prelude.codesWarned;
}

// For what the program passes in. A function with such a name sees what the program has put in the place of a built-in.

function $iteratorForCaller(x) {
  return x?.[Symbol.iterator];
}
function $asyncIteratorForCaller(x) {
  return x?.[Symbol.asyncIterator];
}
function $nextForCaller(iterator) {
  return iterator.next;
}
/** Up to the first for which the function returns true. */
function $itemsForCaller(x, isLast) {
  const items = [];
  for (const item of x) if (($addItem(items, item), isLast?.(item))) break;
  return items;
}
function $addItem(items, item) {
  items.push(item);
}

// Intrinsics

function $makeError(...args) {
  return require("support").$makeError(...args);
}
function $makeAbortError(message, options) {
  return require("support").$makeAbortError(message, options);
}
function $makeTypeError(message) {
  return new TypeError(message);
}
function $toClass(C, name, Base) {
  const constructor = { __proto__: null, value: C, writable: true, configurable: true };
  C.prototype = Object.create((Base ?? Object).prototype, { constructor });
  Object.defineProperty(C, "name", { __proto__: null, value: name });
  if (Base) Object.setPrototypeOf(C, Base);
}
function $isCallable(x) {
  return typeof x === "function";
}
function $isObject(x) {
  return typeof x === "object" ? x !== null : typeof x === "function";
}
function $isArray(x) {
  return Array.isArray(x);
}
function $isJSArray(x) {
  return Array.isArray(x);
}
function $isPromise(x) {
  return x instanceof Promise;
}
function $pokePromiseAsHandled(promise) {
  $prelude.markAsHandled(promise);
}
function $isTypedArrayView(x) {
  return $prelude.isHost(x)
    ? ArrayBuffer.isView(x) && !(x instanceof DataView)
    : $prelude.isTypedArray(x) || !!$prelude.wordsOf(x);
}
function $isUndefinedOrNull(x) {
  return x == null;
}
function $isFinite(x) {
  return isFinite(x);
}
function $min(a, b) {
  return Math.min(a, b);
}
function $toLength(x) {
  return Math.max(Math.trunc(x) || 0, 0);
}
function $arrayPush(list, x) {
  list[list.length] = x;
}
function $getByIdDirect(o, key) {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}
