// What a program with the system library has instead or besides: its own asynchronous context, and an event loop that waits for input.

/**
 * The library sets these:
 * - supply(key) returns a descriptor, and poll(timeout, round) whether there was an event that one busy descriptor does not explain.
 *   Without any event, it returns undefined.
 * - pollBatch() is as poll, for the events that the last wait has found.
 * - uncaught(error, origin, isOfEntry) and rejected(reason, promise) are for a loop that is static.
 * - isHandling() says whether the former is calling a listener, which may have started the engine.
 * - handled(promise) comes when such a promise gets a handler after all.
 * - drained() may give that loop more to do, and finish() comes when it has not.
 * - someJobHas(test, most) says whether an argument of a job on a thread passes the test, or there are more jobs than that.
 * - isQuiet() says whether warnings are turned off.
 * - loosen() comes before a collection that the program asks for, or that a rest begins with, and afterCollection() after it.
 * - afterDemandedCollection() only comes after the former.
 * - deferred() comes once a turn that has called askForDeferred() has no jobs left, as Bun's deferred tasks do.
 * - loading(name) comes before the program gets a module.
 * - tick(f, args) comes before a tick is queued.
 * - beforePoll() tells that the immediates have run early, so that the next batch counts as the poll of a turn.
 * - urgeArrivals() tells that a timeout is due. It returns whether events wait for their tasks, and no other descriptor needs a poll.
 * - beginStep() comes before each step that a timeout waits for while the engine leads.
 * - needsRefill() tells whether the last one has left downloads that a few more chunks would finish.
 * - hasLeftOutAfter(time) tells whether an event has been left for later, since it came after timeouts were due by that time.
 * - takeSignals() makes mail of those that have come. Bun does that whenever it refills its queue of tasks. It returns whether any has yet to be delivered.
 * - mail has the queues of mail.js.
 * - requests lets a call that blocks send those of fetch. See exchange.js.
 * - closeAbandoned(isRareCall) comes when there are no descriptors left. It returns whether it has closed any. "reliefs" changes whenever it has.
 * - makeRoomFor(name) does that before a call on a thread, if the call would find none.
 * - lookAtDescriptors() comes between turns of the engine while many are open, and untilSearch() between those of a static loop.
 * - hasRegistrations() tells those searches whether a FinalizationRegistry waits for an object.
 * - mindPorts() comes before the loop waits, and when the engine takes the lead.
 * - handOver(), shareChannels() and numberListeners() come when the engine takes the lead.
 */
const SYSTEM_HOOKS = Object.create(null);

// What the library replaces. The compiler lists its modules by each of their names, and calls the function for each member.

const [SYSTEM_MODULES, LOADED_MODULES, NAMESPACES, ORIGINALS, SUPPLIED] = [0, 1, 2, 3, 4].map(() =>
  Object.create(null),
);
/** The compiler gives all of these accessors the code of the next two functions. */
function suppliedLater(path, key, holder, original) {
  if (original) ORIGINALS[path] = original;
  SUPPLIED[path] = holder;
  const forMember = f => Object.defineProperties(f, { $$supplies: { value: path }, $$suppliedKey: { value: key } });
  return { get: forMember(function get() {}), set: forMember(function set(value) {}) };
}
const getSupplied = function callee() {
  "use single";
  "use rare";
  const [path, key] = [textOnly(callee.$$supplies), callee.$$suppliedKey];
  return $c_dyn_get_for(supply(path, key), key, this);
};
const setSupplied = function callee(value) {
  "use single";
  "use rare";
  const [path, key] = [textOnly(callee.$$supplies), callee.$$suppliedKey];
  orThrow(setProperty(supply(path, key), key, value, this));
};
const suppliedPath = (o, key) => ($c_dyn_flags(o, key) >= ACCESSOR ? $c_dyn_own(o, key)[0]?.$$supplies : undefined);
function supply(path, key) {
  "use shared";
  "use rare";
  const o = objectOnly(SUPPLIED[path]);
  if (suppliedPath(o, key) === undefined) return o;
  const [d, flags] = [SYSTEM_HOOKS.supply(path), $c_dyn_flags(o, key) & (UNLISTED | PERMANENT)];
  $hasOwn(d, "get") ? $c_dyn_put_accessor(o, key, d.get, d.set, flags) : $c_dyn_put(o, key, d.value, flags);
  if ($hasOwn(d, "value") && $is(d.value, "object")) $c_dyn_note_module(objectOnly(d.value));
  if (hasOtherCode) (resumePairs(path), pairVersion(path));
  return o;
}
function settleMember(o, key) {
  const path = isBuiltin(o) ? suppliedPath(o, key) : undefined;
  if (path !== undefined) supply(path, key);
}
function knownModule(name) {
  "use shared";
  if (typeof name !== "string") return;
  const id = SYSTEM_MODULES[name];
  SYSTEM_HOOKS.loading?.(name);
  if (id === undefined)
    return MODULES[name] ?? MODULES[textOnly(name).startsWith("node:") ? name.slice(5) : `node:${name}`];
  if (LOADED_MODULES[id]) return LOADED_MODULES[id];
  const module = objectOnly(SYSTEM_HOOKS.supply(id).value);
  keepExports(module);
  $c_dyn_note_module(module);
  [LOADED_MODULES[id], FIRST_EXPORTS[id]] = [module, module.$$imports];
  if (hasOtherCode) resumePairs(id);
  return module;
}
const ownModule = name => (name ? knownModule(name) : UNEXPORTED);
/** The library's classes that code only reaches through an instance. They count as the members of a module without a name. */
const UNEXPORTED = Object.create(null);
function addUnexported(name, prototype) {
  "use shared";
  "use rare";
  UNEXPORTED[name] = $any({ __proto__: null, prototype });
  if (hasOtherCode) pairUnexported(name);
}
function pairUnexported(name) {
  try {
    engine("followUnexported", name);
  } catch {
    // The stack is full.
  }
}
const namesOfOwnModules = () =>
  [...Object.keys(SYSTEM_MODULES), ...Object.keys(MODULES)].map(name => ` ${name} node:${name}`).join("");
/** $startWithEngine runs or refuses them. */
const warnOfPreloads = () => {};
const FIRST_EXPORTS = Object.create(null);
let hasOtherCode = false;
/**
 * The pairs whose objects the library has yet to make, by what they wait for: the id of a module, the path of a member,
 * or the key of a lazy member of a module. Each has the one before.
 */
const WAITING_PAIRS = Object.create(null);
function pairModule(name, path, id, standIn) {
  "use shared";
  "use rare";
  hasOtherCode = true;
  // These keep their state in their members.
  if (["node:cluster", "node:domain", "node:module"].includes(name)) return;
  startPair($any({ __proto__: null, name, path, id, standIn, first: $create(null), told: $create(null) }), false);
}
/** What has just been made has no changes yet, and may be about to get one of the engine's. */
function resumePairs(id) {
  "use shared";
  "use rare";
  let pair = WAITING_PAIRS[id];
  if (pair) WAITING_PAIRS[id] = undefined;
  for (let next; pair; pair = next) ((next = pair.earlier), startPair(pair, true));
}
/** The library's object for a pair. That is not made for it, unless it takes the getter of a module to tell. */
function versionOfPair(pair) {
  const [name, [key, inner]] = [textOnly(pair.name), textOnly(pair.path).split(".")];
  if (!name) return UNEXPORTED[key].prototype;
  const waitFor = id => void ((pair.earlier = WAITING_PAIRS[id]), (WAITING_PAIRS[id] = pair));
  const [id, parent] = [SYSTEM_MODULES[name], SYSTEM_MODULES[name.split("/")[0]]];
  const path = name === "globalThis" ? key : `${name.replace("node:process", "process")}.${key}`;
  let o;
  if (id !== undefined) {
    if (!LOADED_MODULES[id] && !LOADED_MODULES[parent]) {
      // The program may come to it through the other one.
      if (parent !== undefined && parent !== id)
        WAITING_PAIRS[parent] = { __proto__: null, ...pair, earlier: WAITING_PAIRS[parent] };
      return waitFor(id);
    }
    const module = objectOnly(knownModule(name));
    if (!key) return ((pair.first = FIRST_EXPORTS[id]), module);
    if ($c_dyn_flags(module, key) >= ACCESSOR && $c_dyn_own(module, key)[0]?.$$makesMember) return waitFor(key);
    o = FIRST_EXPORTS[id][key] ?? module[key];
  } else if (SUPPLIED[path]) {
    if (suppliedPath(objectOnly(SUPPLIED[path]), key) !== undefined) return waitFor(path);
    o = SYSTEM_HOOKS.supply(path).value;
  } else if (path === "crypto.subtle" && SUPPLIED["Crypto.prototype.subtle"]) {
    // The program has several ways to it, and it is small.
    o = SYSTEM_HOOKS.supply("node:crypto.subtle").value;
  } else if (key && $is(pair.standIn, "object") && !isExotic(pair.standIn))
    o = heldMember(objectOnly(pair.standIn), key)?.value;
  return !isOfLibrary(o) ? undefined : inner ? o[inner] : o;
}
const isOfLibrary = o => $is(o, "object") && !isExotic(o) && !isOfProgram(o);
function startPair(pair, isNew) {
  "use shared";
  "use rare";
  try {
    const o = versionOfPair(pair);
    if (!isOfLibrary(o) || isBuiltin(o) || isOnlySealed(o)) return;
    if ($hasOwn(o, "$$twinAt") || $hasOwn(o, "$$pair") || $hasOwn(o, "$$interface")) return;
    if (!isWatched(o)) ((o.$$twinIn = ""), $c_dyn_watch(objectOnly(o)));
    o.$$pair = pair;
    if (!isNew) tellOfMembers(objectOnly(o), pair);
  } catch {
    // A getter has thrown, perhaps because its module is still loading.
    [pair.earlier, WAITING_PAIRS[SYSTEM_MODULES[pair.name]]] = [WAITING_PAIRS[SYSTEM_MODULES[pair.name]], pair];
  }
}
/** Nothing tells when the engine makes a member of a global. So it makes those of which the library has a version. */
function pairVersions() {
  "use shared";
  "use rare";
  hasOtherCode = true;
  for (const path in SUPPLIED) pairVersion(path);
  for (const name in UNEXPORTED) pairUnexported(name);
}
function pairVersion(path) {
  "use shared";
  "use rare";
  const steps = textOnly(path).split(".");
  const [key, holder] = [textOnly(steps[steps.length - 1]), objectOnly(SUPPLIED[path])];
  if (suppliedPath(holder, key) !== undefined || $c_dyn_flags(holder, key) < 0) return;
  if (steps.length > 2 || path.includes(":")) return;
  // The tiers have one of each of these, or it is no member until there is a parent.
  const name = key.startsWith("_") ? key.slice(1) : key;
  if (name.startsWith("std") || " env argv channel moduleLoadList preload_modules ".includes(` ${name} `)) return;
  try {
    const o = SYSTEM_HOOKS.supply(path).value;
    if (
      !isOfLibrary(o) ||
      (typeof o === "function" && !isCapitalized(key) && !$c_dyn_keys(objectOnly(o), WITH_NAMES).length)
    )
      return;
    const isInterface = typeof o === "function" && $is(o.prototype, "object") && $hasOwn(o.prototype, "$$interface");
    engine("followVersion", steps.length > 1 ? steps[0] : "globalThis", holder, key, isInterface);
  } catch {
    // The stack is full.
  }
}
/** Of what the program has done before there was a pair. */
function tellOfMembers(o, pair) {
  const listed = pair.path ? textOnly(engine("listOfMembers", pair.id)) : "";
  for (const key of $c_dyn_keys(o, WITH_UNLISTED | WITH_NAMES | WITH_SYMBOLS)) {
    const d = heldMember(o, key);
    const isPlain = hasValue(d) && Object(d.value) !== d.value && typeof d.value !== "symbol";
    const line = isPlain ? `${typeof d.value} ${d.value}\n` : "";
    const isListed = typeof key === "string" && listed.includes(`\n${key} ${line}`);
    if (isListed ? isOfProgram(d.value ?? d.get ?? d.set) : isChangeOfProgram(pair, key, d))
      tellOfMember(pair, key, d, true);
  }
  // The library's classes lack some of the other members.
  const common = listed
    .split("\n")
    .filter(line => line.endsWith(" function") || (line && pair.name === "node:process"));
  for (const key of pair.path ? common.map(line => line.split(" ")[0]) : Object.keys(pair.first))
    if (!(key in o) && engine("isInPair", pair.id, key)) tellOfMember(pair, key, undefined, true);
}
function isOfProgram(f) {
  if (typeof f !== "function" || $is(f, "host")) return false;
  if (isExotic(f)) return true;
  const [end, last] = [$c_dyn_source_end(f), SYSTEM_HOOKS.lastFunction];
  // An evaluated function has a text without a place.
  return end ? typeof last === "function" && end > $c_dyn_source_end(last) : !!$c_dyn_source(f);
}
/** The library's getters put their results in their place too, and it has some members that the engine lacks. */
function isChangeOfProgram({ name, first, id }, key, d) {
  "use shared";
  "use rare";
  if (!d || isOfProgram(d.value ?? d.get ?? d.set)) return true;
  if (key in first) return !hasValue(d) || !sameValueZero(d.value, first[key]);
  if (typeof key === "symbol" && (Symbol.keyFor(key)?.startsWith("::bun") ?? true)) return false;
  if (!engine("isInPair", id, key)) return key !== "$data" && key !== "prototype";
  if (key === "promises" && name === "node:fs" && $is(d.value, "object"))
    return isExotic(d.value) || !$hasOwn(d.value, "$$imports");
  return (
    hasValue(d) &&
    Object(d.value) !== d.value &&
    typeof d.value !== "symbol" &&
    key !== "name" &&
    key !== "length" &&
    !engine("hasInPair", id, key, d.value)
  );
}
function tellOfMember(pair, key, d, isEarlier) {
  "use shared";
  "use rare";
  const x = d && (d.value ?? d.get);
  const [was, isOwn] = [pair.told[key]?.was, typeof x === "function" && isOfLibrary(x)];
  // If the change has come before the pair, the original is not known.
  const isFirst =
    key in pair.first
      ? hasValue(d) && x === pair.first[key]
      : was !== undefined
        ? x === was
        : isOwn && key in pair.told;
  d || key in pair.first || was !== undefined ? (pair.told[key] ??= $create(null)) : delete pair.told[key];
  // Merely loading graceful-fs wraps `close`, to serve its own queue. One that other code loads does so for itself.
  const isHarmless =
    isOfProgram(x) &&
    !isExotic(x) &&
    key in pair.first &&
    heldMember(objectOnly(x), Symbol.for("graceful-fs.previous"))?.value === pair.first[key];
  const isOriginal = isHarmless || (isFirst && !isOfProgram(x));
  const kind = isOriginal ? Member.ORIGINAL : isOwn ? Member.OF_LIBRARY : Member.CHANGED;
  engine("takeMember", pair.id, key, d && fromDescriptor(d), kind, isEarlier);
}
/** Returns whether the engine has no object that takes the new prototype too. */
function reparentVersion(o) {
  "use rare";
  if ($hasOwn(o, "$$mayHaveHooks")) SYSTEM_HOOKS.changeHooks(o);
  if ($hasOwn(o, "$$pair") && !making) engine("missPrototype", o.$$pair.id);
  return (
    $hasOwn(o, "$$interface") || $hasOwn(o, "$$mirrored") || $hasOwn(o, "$$pair") || $hasOwn(o, "$$isOnlyForHooks")
  );
}
/** It is about to be made, and may leave out fields. */
function changePaired(o, key, given) {
  "use shared";
  "use rare";
  const [pair, old, sample] = [o.$$pair, heldMember(o, key), $create(null)];
  if (given) (old && defineOwn(sample, key, old), defineOwn(sample, key, given));
  const d = heldMember(sample, key);
  const isTaken = o === takenHolder && key === takenKey;
  if (!pair.told[key]) {
    // The library may add to a class while another file loads.
    if (making && !isTaken && pair.path) return;
    // Its getters make the prototypes anew if it is frozen.
    if (key === "prototype" && pair.name === "node:tty") return;
    const replacesValue = pair.path && hasValue(old) && !(hasValue(d) && sameValueZero(d.value, old.value));
    if (!isTaken && !replacesValue && !isChangeOfProgram(pair, key, d)) {
      if (old?.get?.$$makesMember && hasValue(d)) ($c_dyn_put(o, key, d.value, 0), resumePairs(key));
      return;
    }
    pair.told[key] = { __proto__: null, was: old && (old.value ?? old.get) };
  }
  if (!isTaken) tellOfMember(pair, key, d, false);
  else if (!d) delete pair.told[key];
}
function takeStream(key, stream) {
  const o = objectOnly(process);
  if (suppliedPath(o, key) !== undefined) $c_dyn_put(o, key, stream, $c_dyn_flags(o, key) & (UNLISTED | PERMANENT));
}
function acceptClasses(name, key) {
  if (SYSTEM_MODULES[name] !== undefined) SYSTEM_HOOKS.acceptClasses(knownModule(name), name, key);
}
/** A named import is read when it is first used, and must not see what the program has stored until then. */
const keepExports = module => void (module.$$imports ??= presentExports(module));
function presentExports(module) {
  "use shared";
  const values = $create(null);
  for (const key of $c_dyn_keys(module, WITH_NAMES))
    if ($c_dyn_flags(module, key) < ACCESSOR) values[key] = $c_dyn_own(module, key);
  return values;
}
/** Some members that only the engine has are primitives, which are known until it starts. Storing one starts it. Otherwise this is null. */
function valueBeforeEngine(key) {
  if (key === "INSPECT_MAX_BYTES") return 50;
  if (key === "usingDomains") return false;
  if (key === "debugPort") return 9229;
  if (key === "_eval") return undefined;
  // A change may have come before or after the module was loaded.
  if (key === "schedulingPolicy" && !changesByName?.NODE_CLUSTER_SCHED_POLICY)
    return process.env.NODE_CLUSTER_SCHED_POLICY === "none" ? 1 : 2;
  return null;
}
function exportBeforeEngine(o, key) {
  "use shared";
  "use rare";
  const value = valueBeforeEngine(key);
  return value === null ? o[key] : ((o.$$imports ??= $create(null))[key] = value);
}
/** A method that `process` inherits is exported bound to it. */
function presentExport(o, key) {
  const isAccessor = !engineLeads && $is(o, "object") && isBuiltin(o) && $c_dyn_flags(o, key) >= ACCESSOR;
  const value = isAccessor && $c_dyn_own(o, key)[0]?.$$isStub ? exportBeforeEngine(o, key) : o[key];
  if (o !== process || typeof value !== "function" || $hasOwn(o, key)) return value;
  if (BOUND_EXPORTS[key]?.[0] !== value) BOUND_EXPORTS[key] = [value, value.bind(o)];
  return ((o.$$imports ??= $create(null))[key] = BOUND_EXPORTS[key][1]);
}
const BOUND_EXPORTS = Object.create(null);
/** A descriptor calls no getter of the program, which could see the refusal. Nor does it load a member once the engine leads, which then takes milliseconds. */
function checkExport(o, key) {
  "use shared";
  "use rare";
  const get = $is(o, "object") && $c_dyn_flags(o, key) >= ACCESSOR ? $c_dyn_own(o, key)[0] : undefined;
  if (isOfProgram(get) || (engineLeads && get)) throwTypeError("This export is left for later");
}
/** It would bring in the prelude's versions of the modules that the library replaces. */
const spelledModule = name => undefined;
__native(__module, name => {
  "use generic";
  return $fold(builtinModule, name) ?? knownModule(name) ?? loadInEngine(name);
});
/** The compiler lists the modules that a statement imports. Any other exports what it has at its first `import()`. */
const IS_IMPORTED = Object.create(null);
function importModule(name, options) {
  try {
    name = `${name}`;
  } catch (error) {
    return Promise.reject(error);
  }
  const module = knownModule(name);
  // Its default export is our class, which needs the other exports as members.
  if (__mentions.abortController && name === "abort-controller") loadInEngine(name);
  if (!module) return engine("import", name, options);
  const id = textOnly(name).replace("node:", "");
  const isFirst = !IS_IMPORTED[id];
  if (isFirst && $hasOwn(module, "$$exportsAge")) module.$$exportsAge = -1;
  if (isFirst)
    [IS_IMPORTED[id], module.$$imports] = [true, SYSTEM_MODULES[name] ? presentExports(objectOnly(module)) : undefined];
  return Promise.resolve(namespaceOf(name, isFirst));
}
/** The compiler fills in the names that Bun's modules export. */
const EXPORTS = Object.create(null);
function readQuietly(get) {
  try {
    get();
  } catch {}
}
function namespaceOf(name, isFirst = false) {
  "use shared";
  const [module, id] = [knownModule(name), textOnly(name).replace("node:", "")];
  if (NAMESPACES[id]) return NAMESPACES[id];
  const namespace = (NAMESPACES[id] = $create(null));
  const keys = EXPORTS[id]
    ? textOnly(EXPORTS[id]).split(" ")
    : [...$c_dyn_keys(objectOnly(module), WITH_NAMES), "default"].sort();
  // The names are those of the build, which is no worker.
  if (id === "cluster" && module.isWorker && !keys.includes("worker")) (keys.push("worker"), keys.sort());
  const added = isFirst ? $c_dyn_keys(objectOnly(module), WITH_NAMES).filter(key => !keys.includes(key)) : [];
  if (added.length) (keys.push(...added), keys.sort());
  for (const key of keys) {
    // Reading a member may load more of the library, or start the engine.
    const get = () => {
      const value = key === "default" && name !== "bun:sqlite" ? module : imported(module, key);
      return ($c_dyn_put(namespace, key, value, READ_ONLY | PERMANENT), value);
    };
    $c_dyn_put_accessor(namespace, key, get, undefined, PERMANENT);
    if (added.includes(key)) readQuietly(get);
  }
  $c_dyn_put(namespace, Symbol.toStringTag, "Module", UNLISTED | READ_ONLY | PERMANENT);
  // Rule.BUILT_IN of src/namespaces.ts.
  markNamespace(namespace, "3");
  return ($c_dyn_close(namespace, 0), namespace);
}
/** Each sets the variable of a named import. */
const importers = [];
/** Those whose variable has not been read, by its name. */
const waitingImporters = Object.create(null);
const addImporter = (name, f) => ($runtimeOnly(), void (waitingImporters[name] = f));
function runImporter(name) {
  const f = ($runtimeOnly(), waitingImporters[name]);
  if (f) (f(), $push(importers, f), (waitingImporters[name] = undefined));
}
/** The solver takes the result of "imported" for the original member. */
const lastSynced = (module, key) => imported(module, key);
function laterExports(module) {
  const values = presentExports(module);
  for (const key in module.$$imports)
    if (!(key in values)) values[key] = $hasOwn(module, key) ? module[key] : undefined;
  return values;
}
const isImportedModule = id => !!IS_IMPORTED[id];
/** For "importedMembers". A module of the library is not watched until other code has the engine's. */
function formerExports(module) {
  if (!$hasOwn(module, "$$pair") || !module.$$imports) return;
  const [imports, { first }, present] = [module.$$imports, module.$$pair, presentExports(module)];
  let former;
  for (const key in { __proto__: null, ...imports, ...present })
    if (!sameValueZero(imports[key], present[key]))
      (former ??= $create(null))[key] =
        $is(first[key], "object") && imports[key] === first[key] ? undefined : imports[key];
  return former;
}
const syncForOtherCode = () => syncExports();
function syncExports() {
  exportsAge++;
  for (const id in IS_IMPORTED) {
    const module = knownModule(id) ?? knownModule(`node:${id}`);
    if (module) renewExports(module, id);
  }
  for (let n = 0; n < importers.length; n++) $call(importers[n], undefined);
}
function renewExports(module, id) {
  module.$$imports = isBuiltin(module) ? undefined : laterExports(objectOnly(module));
  const namespace = NAMESPACES[id];
  if (namespace)
    for (const key of $c_dyn_keys(objectOnly(namespace), WITH_NAMES))
      // The `wrapper` of node:module is a new object each time.
      if (key !== "default" && key !== "wrapper" && $c_dyn_flags(objectOnly(namespace), key) < ACCESSOR)
        $c_dyn_put(objectOnly(namespace), key, imported(module, key), READ_ONLY | PERMANENT);
}
const loadedModules = () => [...Object.entries(MODULES), ...Object.entries(LOADED_MODULES)];
/** The library hears of each change to it from now on. It is no twin otherwise. */
function mirror(o, path) {
  [o.$$twinIn, o.$$mirrored] = [path, true];
  $c_dyn_watch(objectOnly(o));
}
/** The like for any object that such a one inherits from. Returns whether that can be done. */
function watchForHooks(o) {
  if (!$is(o, "object") || isExotic(o)) return false;
  if (!isWatched(o)) (([o.$$twinIn, o.$$isOnlyForHooks] = ["", true]), $c_dyn_watch(objectOnly(o)));
  return (o.$$mayHaveHooks = true);
}
function beforeEachChange(o, f) {
  if (!isWatched(o)) (([o.$$twinIn, o.$$isOnlyForHooks] = ["", true]), $c_dyn_watch(o));
  o.$$beforeChange = f;
}
/** The last of the members of prototypes that only the engine finds. Each has the one before. A string stands for the private symbol with that description, and has a getter. */
let engineMembers;
function memberForEngine(o, key) {
  for (let member = engineMembers; member; member = member.earlier)
    for (
      let above = typeof key === "symbol" && (member.key === key || member.key === key.description) && o;
      above;
      above = $prototypeOf(objectOnly(above))
    )
      if (above === member.holder) return member.key === key ? member.value : member.value(o);
}
/** What the program changes in the prototype of one of the library's interfaces also applies to the engine's instances. */
function mirrorInterface(prototype, name) {
  [prototype.$$twinIn, prototype.$$interface] = ["", name];
  $c_dyn_watch(objectOnly(prototype));
  afterConstruction = fallBackToInterface;
}
/** Those interfaces are classes, which take Object.prototype if "new.target" has no prototype. Bun's take their own. */
function fallBackToInterface(made, F, target) {
  // A new "CString" of "bun:ffi" is a string.
  if (isRemote(made) || isRemote(F) || !$is(made, "object")) return;
  // A function of the engine may be of another realm.
  if (!isRemote(target) && $prototypeOf(objectOnly(made)) !== Object.prototype) return;
  for (let o = F.prototype; $is(o, "object"); o = $prototypeOf(objectOnly(o)))
    if ($hasOwn(o, "$$interface")) return void ($is(target.prototype, "object") || changePrototype(made, o));
}
const isBeingMade = o => making > 0 && $hasOwn(o, "$$interface");
function changeMirrored(o, key, d) {
  // See $checkOriginal in system/network.top.js.
  if (
    (key === "listen" || key === "serve" || key === "spawn" || key === "spawnSync") &&
    isBuiltin(o) &&
    o.$$path === '["Bun"]' &&
    (hasValue(d) || d?.get)
  )
    SYSTEM_HOOKS["Bun." + key] = hasValue(d) ? d.value : d.get;
  if ($hasOwn(o, "$$beforeChange")) $call(o.$$beforeChange, undefined, key, d && fromDescriptor(d));
  if ($hasOwn(o, "$$mayHaveHooks")) SYSTEM_HOOKS.changeHooks(o, key, d, heldMember(o, key));
  if ($hasOwn(o, "$$pair") && (changePaired(o, key, d), !$hasOwn(o, "$$mirrored"))) return true;
  if ($hasOwn(o, "$$ownProperties") && $hasOwn(o, "$$twinIn")) return (o.$$ownProperties.follow(key, d), true);
  if ($hasOwn(o, "$$interface")) {
    const f = d && ($hasOwn(d, "value") ? d.value : d.get);
    const isOwn = typeof f === "function" && isOfLibrary(f);
    tellEngine("change", SYSTEM.original(o.$$interface).prototype, key, d && fromDescriptor(d), isOwn, true);
    return true;
  }
  if ($hasOwn(o, "$$mirrored")) return (SYSTEM_HOOKS.changeMirrored(o.$$twinIn, key, d), true);
  return $hasOwn(o, "$$isOnlyForHooks");
}
function takeMirrored(o, key, d) {
  if (typeof o === "string") return SYSTEM_HOOKS.takeMirrored(o, key, d);
  if (d?.isOriginal && SUPPLIED[key] === o) d.value = SYSTEM_HOOKS.supply(key).value;
  return takeMember(o, key, d);
}

// Asynchronous context. It goes along with each message, as a frame of the engine's that stands for it.

const contextOfJob = () => $c_dyn_context();
function runInOwnContext(job) {
  const outer = $c_dyn_context();
  try {
    ($c_dyn_enter(undefined), (runningJob = job), callJob(job));
  } catch (error) {
    ($c_dyn_enter(firstContextOf($c_dyn_context())), report(error));
  } finally {
    runningJob = undefined;
    $c_dyn_enter(outer);
  }
}
const currentContext = () => $c_dyn_context();
const enterContext = context => $c_dyn_enter(context);
/** `dyn_settle` sees to that. */
const noteContext = promise => {};
/** The two that stood for each other at the latest message. Only the side that runs changes its own. */
let sharedContext, sharedFrame;
/** The requests that find the one for the other carry neither. */
let isPairing = false;
/** Bun only keeps the contexts of jobs apart once there is a storage. */
let tracksContexts = false;
/** Before a message that may make the engine run code. */
function giveContext() {
  "use reserve";
  if ($c_dyn_context() !== sharedContext) changeFrame($c_dyn_context());
}
function changeFrame(context) {
  "use reserve";
  "use shared";
  if (isPairing) return;
  if (context && !context.$$lent) (changeFrame(undefined), pairWith(makeFrame, context));
  ((sharedContext = context), (sharedFrame = context?.$$lent));
  $c_host_enter(sharedFrame ? sharedFrame.$$id | 0 : 0);
  if (sharedFrame) sharedFrame.$$masks ??= $c_host_masks(sharedFrame.$$id | 0);
}
/** After a message of the engine's. */
function takeContext() {
  "use reserve";
  if (sharedFrame ? $c_host_masks(sharedFrame.$$id | 0) !== sharedFrame.$$masks : $c_host_context()) changeContext();
}
function changeContext() {
  "use reserve";
  "use shared";
  const frame = frameOfEngine();
  if (isPairing) return;
  ((sharedContext = null), (sharedFrame = frame));
  if (frame && frame.$$masks !== $c_host_masks(frame.$$id | 0))
    pairWith(frame.$$lender ? noteMask : makeContext, frame);
  $c_dyn_enter((sharedContext = frame?.$$lender));
}
/** This only fails if a stack is full. The error then takes the place of the message. */
function pairWith(make, given) {
  "use reserve";
  "use rare";
  const reply = replyName;
  if (!$c_begin_setup()) throw newStackOverflow();
  try {
    ((isPairing = true), (replyName = "return"), make(given), (replyName = reply));
  } finally {
    ((isPairing = false), $c_end_setup());
  }
}
/** In a context, the "storage" whose value is a frame that the engine's code has made. */
const ENGINE_STORAGE = {};
function engineFrameIn(context) {
  while (context && context.storage !== ENGINE_STORAGE) context = context.prev;
  return context?.value;
}
const askAboutFrame = (question, frame) =>
  __mentions.moduleGraphs && frame && $c_host_has_graphs() ? engine("askAboutFrame", frame, question) : undefined;
/** The Bun.ModuleGraph that a context is in, and the frame that has entered that. */
const graphOf = context => askAboutFrame("ModuleGraphOfFrame", engineFrameIn(context));
const graphFrameIn = context => askAboutFrame("ModuleGraphFrameOfFrame", engineFrameIn(context));
const isDisposedFrame = frame => !!askAboutFrame("IsFrameOfStoppedModuleGraph", frame);
/** The context that its graph was entered with, if any. */
function firstContextOf(context) {
  const frame = graphFrameIn(context);
  return frame && contextFor(frame, undefined);
}
/** For what serves the whole program, and must not go with the graph that happens to need it first. */
function outsideContexts(f) {
  const context = $c_dyn_context();
  try {
    return ($c_dyn_enter(undefined), f());
  } finally {
    $c_dyn_enter(context);
  }
}
const isInDisposedGraph = () => isDisposedFrame(engineFrameIn($c_dyn_context()));
function isOfOtherGraph(timer) {
  const own = graphOf($c_dyn_context());
  return !!own && (graphOf(timer.$$timerContext) ?? own) !== own;
}
function joinGraph(target) {
  const frame = graphFrameIn($c_dyn_context());
  if (frame) target.$$graphFrame = frame;
}
/** The listeners run in the graph that has made the target. Gives undefined if that is the current one. */
function dispatchInGraph(target, event, some) {
  if (isDisposedFrame(target.$$graphFrame)) return !event.defaultPrevented;
  if (!isInGraphOf(target)) return inGraphOf(target, () => dispatch(target, event, some));
}
const isInGraphOf = target => askAboutFrame("ModuleGraphOfFrame", target.$$graphFrame) === graphOf($c_dyn_context());
function inGraphOf(target, f) {
  if (isInGraphOf(target)) return f(target);
  const outer = $c_dyn_context();
  try {
    return ($c_dyn_enter(contextFor(target.$$graphFrame, outer)), f(target));
  } finally {
    $c_dyn_enter(outer);
  }
}
let hasMadeFrames = false;
/** It has the engine's stores of the context that this one was made from. */
function makeFrame(context) {
  hasMadeFrames = true;
  let below = context;
  while (below && !below.$$lent && below.storage !== ENGINE_STORAGE) below = below.prev;
  const other = below && (below.$$lent ?? below.value);
  (context.$$lent = engine("frame", context, other, context.masked)).$$lender = context;
}
/** A context and its frame both list the disabled storages of both sides, so that what is made from either has those of that time. */
function takeMasks(frame, context) {
  frame.$$masks = $c_host_masks(frame.$$id | 0);
  const masked = frame.$$masks ? frame.masked : undefined;
  const copy = masked && [];
  for (let n = 0; copy && n < masked.length; n++) $push(copy, masked[n]);
  context.masked = copy;
}
/** As "enterWith" would make it from the other one. With both frames, each context would keep all before it. */
function contextFor(frame, other) {
  const context = { __proto__: null, storage: ENGINE_STORAGE, value: frame, prev: other, masked: other?.masked };
  if (!engineFrameIn(other)) return context;
  let last = context;
  for (; last.prev.storage !== ENGINE_STORAGE; last = last.prev) {
    const { storage, value, prev, masked } = last.prev;
    last.prev = { __proto__: null, storage, value, prev, masked };
  }
  return ((last.prev = last.prev.prev), context);
}
/** It has the static stores of the frame that this one was made from. */
function makeContext(frame) {
  const lender = hasMadeFrames ? engine("lenderOf", frame) : undefined;
  const context = contextFor(frame, lender);
  if (engineFrameIn(lender)) engine("setLender", frame, context);
  (((context.$$lent = frame).$$lender = context), takeMasks(frame, context));
}
/** A context that only its frame has can be made again. The two would keep each other until a collection of cycles. */
function forgetContexts() {
  "use reserve";
  let count = 0;
  for (let id = 0; id < handles.length; id++) {
    const frame = $at(handles, id);
    if (frame?.$$lender && $c_has_one_owner(frame.$$lender)) ((frame.$$lender = frame.$$masks = undefined), count++);
  }
  // A few frames can wait for the next time.
  if (4 * count > handleCount) $c_settle();
}
// "disable" changes a context or a frame in place, and that outlasts a "run" of the other side.
function noteMask(frame) {
  const context = frame.$$lender;
  if (context.storage === ENGINE_STORAGE) context.value = frame;
  else context.prev = contextFor(frame, context.prev);
  (SYSTEM_HOOKS.disabled?.(), takeMasks(frame, context));
}
function tellOfMask() {
  if ($c_dyn_context().$$lent || engineFrameIn($c_dyn_context())) pairWith(countMask, $c_dyn_context());
}
function countMask(context) {
  if (context.$$lent) ((hasMadeFrames = true), engine("setLender", context.$$lent, context));
  engine("countMask", context.$$lent, context.masked);
  if (context.$$lent) context.$$lent.$$masks = context.masked.length;
}
/** The engine's task that stands for those of the program has the frame of whichever one has asked for it. */
function serveOwnTask(request, values) {
  const outer = frameOfEngine();
  try {
    leaveContexts(undefined);
    if (request === Op.TIMER && values[0] === -2) SYSTEM_HOOKS.eachTurn?.($c_sys_clock(1));
    if (request === Op.TIMER && values[0] === -3) return void SYSTEM_HOOKS.lookAtDescriptors?.();
    return serve(request, values);
  } finally {
    leaveContexts(outer);
  }
}
function leaveContexts(frame) {
  "use reserve";
  $c_dyn_enter((sharedContext = sharedFrame = undefined));
  $c_host_enter(frame ? frame.$$id | 0 : 0);
}
function inRejectionContext(promise, tell) {
  const outer = $c_dyn_context();
  try {
    ($c_dyn_enter(takeRejectionContext(promise)), tell());
  } finally {
    $c_dyn_enter(outer);
  }
}
function beginSetup() {
  if (!$c_begin_setup()) throw newStackOverflow();
}
/** Above 0 while the library makes its own objects. Bun makes those natively, where a descriptor inherits nothing. */
let making = 0;
const fieldsOfDescriptor = d =>
  (making ? mayInheritOptions() : hasAddedNames && $c_dyn_is_for_library()) ? { __proto__: null, ...d } : d;
function giveLead() {
  "use rare";
  const context = $c_dyn_context();
  // What the library has begun to make cannot be left half done.
  if (making) refusesEngine = false;
  beginSetup();
  try {
    ($c_dyn_enter(undefined), handOver(), engine("expectCopies"), replayChanges());
    ($c_dyn_show_tables(exposed, exposedIds), engine("askForChanges"));
  } finally {
    ($c_end_setup(), $c_dyn_enter(context));
  }
  if (failureOfEntry) rejectModule(undefined, failureOfEntry[0]);
}
function awaitInContext(operation, values) {
  "use reserve";
  "use shared";
  const found = withoutEngine(operation, values);
  if (found !== values) return found;
  if (!engineLeads) giveLead();
  if (tracesCallers && !operation.endsWith("Timer")) printCallers();
  const posted = __mentions.messages ? requestWithCopy(operation, values) : values;
  if (posted !== values) return posted;
  for (let i = 0; i < values.length; i++) $put(values, i, sendable($at(values, i)));
  (giveContext(), $c_host_text(operation));
  try {
    for (const value of values) send(value);
    return awaitEngine();
  } catch (error) {
    throw ($c_host_drop_message(), error);
  }
}
function callInEngine(f, self, args) {
  const count = args.length;
  // A list that has to grow takes a tenth of a call.
  const values = count === 1 ? [f, self, args[0]] : count === 2 ? [f, self, args[0], args[1]] : [f, self, ...args];
  return awaitInContext("call", listOnly($any(values)));
}
function engine(operation, ...values) {
  return awaitInContext(textOnly(operation), listOnly($any(values)));
}
let tracesCallers;
function printCallers() {
  "use shared";
  const o = $create(null);
  noteFrames(o, 4, true);
  $c_sys_write(2, `callers:${callSitesOf(o).map(site => ` ${textOfSite(site)}`)}\n`);
}
const beforeQuestion = () => void ((tracesCallers ??= environmentHas("BUN_STATIC_STATS=requests")) && printCallers());
function environmentHas(wanted) {
  for (let i = 0, entry; (entry = $c_sys_environment(i)) !== undefined; i++) if (entry === wanted) return true;
  return false;
}
function firstVariable(name) {
  for (let i = 0, entry; (entry = $c_sys_environment(i)) !== undefined; i++)
    if (entry.startsWith(`${name}=`)) return entry.slice(name.length + 1);
  return "";
}
let listLimit = 0;
/** The size of Bun's longest list, in bytes. Its tests lower that, to reach the errors without filling the memory. */
function mostListBytes() {
  "use shared";
  if (listLimit) return listLimit;
  const lowered =
    firstVariable("BUN_GARBAGE_COLLECTOR_LEVEL") && firstVariable("BUN_FEATURE_FLAG_SYNTHETIC_MEMORY_LIMIT");
  return (listLimit = +lowered || 2 ** 31 - 1);
}
const hasTooManyPairs = count => count >= 1024 && 16 * count >= mostListBytes();

// The event loop

function report(error) {
  "use shared";
  if (!engineLeads || SYSTEM_HOOKS.isHandling?.()) reportAlone(error);
  else engine("call", engine("original", "reportError"), undefined, error);
}
const reportAlone = (error, origin, isOfEntry) =>
  void (SYSTEM_HOOKS.uncaught ? SYSTEM_HOOKS.uncaught(error, origin, isOfEntry) : uncaught(error));
/** As `ANY_UNHANDLED`. If the process ends by itself, its code is 1. */
let hasPrintedError = false;
function noteError(isFatal) {
  [hasPrintedError, hasFailed] = [true, hasFailed || !!isFatal];
  if (engineLeads) guestNews |= Guest.HAS_PRINTED_ERROR | (isFatal ? Guest.HAS_FAILED : 0);
  else if (isFatal && exitCode !== undefined) exitCode = 1;
}
const announceTick = (f, args) => void SYSTEM_HOOKS.tick?.(f, args);
const noteLateHandler = promise => void (promise.$$isReported && SYSTEM_HOOKS.handled(promise));
/** What the top level has thrown, in a list, until the loop looks at that. */
let failureOfEntry;
function rejectModule(_, error) {
  if (!engineLeads) return void (failureOfEntry = [error]);
  if (__mentions.commonJSEntry) guestNews |= Guest.IS_COMMON_JS;
  ((failureOfEntry = undefined), engine("failTopLevel", error));
}
/** As `report_rejected_entry_point`. The process only goes on if a listener takes the error. */
function reportEntry() {
  "use shared";
  if (!failureOfEntry || engineLeads) return;
  const [error] = failureOfEntry;
  failureOfEntry = undefined;
  runReporting(() => reportAlone(error, __mentions.commonJSEntry ? undefined : "unhandledRejection", true));
  runBatches();
}
function runTopLevel() {
  try {
    runParts();
  } catch (error) {
    rejectModule(undefined, error);
  }
}
function runReporting(job) {
  try {
    ((runningJob = job), job());
  } catch (error) {
    (report(error), (hasThrown = true));
  }
  runningJob = undefined;
  $c_dyn_enter(undefined);
}
globalThis.__parts = () => ($runtimeOnly(), noteLoadedStreams(), runReporting(runTopLevel));
/** Up to the first that throws, has to do with the engine, or queues the first tick of all. */
function runSomeJobs() {
  try {
    ((runningJob = undefined), $c_dyn_run_jobs(hasTicked ? 0 : 1));
  } catch (error) {
    ($c_dyn_enter(firstContextOf($c_dyn_context())), report(error), $c_dyn_enter(undefined));
  }
}
function runUnannouncedJobs() {
  const outer = $c_dyn_context();
  try {
    ($c_dyn_enter(undefined), runSomeJobs());
  } finally {
    $c_dyn_enter(outer);
  }
}
const weakTargetOf = o => SYSTEM_HOOKS.weakTargetOf?.(o);
const beforeHandOver = () => void ($c_dyn_stop_jobs(), $c_dyn_forget_absent_globals());
function runTick() {
  try {
    ((runningJob = $shift(ticks)), runningJob());
  } catch (error) {
    reportTick(error);
  }
  runningJob = undefined;
  $c_dyn_enter(undefined);
}
function reportTick(error) {
  "use rare";
  const outer = reportsTick;
  try {
    ((reportsTick = true), report(error));
  } finally {
    reportsTick = outer;
  }
}
function runAnnouncedTick() {
  (announcedTicks--, (hasTicked = true));
  if (ticks.length) runInOwnContext(runTick);
}
/** An empty tick makes the engine run the remaining jobs in processTicksAndRejections too. Returns whether they have to pass other ticks first. */
function leaveTicks(isAmongJobs) {
  "use shared";
  if (!isDraining || (!jobs.length && $c_host_microtasks() <= 0)) return isAmongJobs;
  const hasTicks = ticks.length > 0 || $c_host_has_ticks();
  if (isAmongJobs || !hasTicks) ((hasLeftTicks = true), $push(ticks, () => void (hasLeftTicks = false)));
  return isAmongJobs && hasTicks;
}
/** Whether the engine has taken the lead in a job. The other jobs then come before the ticks. */
let tookLeadInJob = false;
function finishTurn() {
  "use shared";
  const wasDraining = isDraining;
  try {
    drainQueues(wasDraining);
  } finally {
    isDraining = wasDraining;
  }
}
function drainQueues(wasDraining) {
  do {
    while (ticks.length && !engineLeads) ((hasTicked = isDraining = true), runTick());
    if (engineLeads) return leaveTicks(false);
    const outer = isInJob;
    isInJob = true;
    while (jobs.length && !engineLeads && !hasFirstTick()) runSomeJobs();
    isInJob = outer;
    if (engineLeads) return ((tookLeadInJob = true), runJobsEarly(loaderJobs), leaveTicks(true));
    if (!ticks.length) isDraining = wasDraining;
    if (hasDeferred && !ticks.length) runReporting(runDeferred);
  } while (ticks.length || jobs.length);
  if (!engineLeads) $c_sys_end_turn();
}
/** As `handleRejectedPromises`. The ticks and the jobs of the listeners wait for whatever runs next. */
function reportRejections() {
  "use shared";
  if (engineLeads) return leaveRest(Rest.REJECTIONS);
  while (rejections.length > olderRejections())
    for (const promise of rejections.splice(olderRejections())) reportRejection(promise);
}
function reportRejection(promise) {
  "use shared";
  const context = takeRejectionContext(promise);
  if (promise.$$handled) return;
  promise.$$isReported = true;
  (sealRejected(promise), $c_dyn_enter(context));
  runReporting(() => (SYSTEM_HOOKS.rejected ?? SYSTEM.report)(rejectionOf(promise), promise));
}
let hasDeferred = false;
function runDeferred() {
  if (hasDeferred) ((hasDeferred = false), SYSTEM_HOOKS.deferred());
}
/** The tick of a job comes after all jobs. */
const deferInEngine = () => queueMicrotask(() => process.nextTick(runDeferred));
// prettier-ignore
const NEW_TIMER = {
  $$due: 0, $$place: -1, $$earlier: undefined, $$later: undefined, $$delay: 0, $$timerState: 0,
  $$callback: undefined, $$timerContext: undefined, $$number: 0, $$isCopied: true,
};
MODELS.push(NEW_TIMER);
const contextOfTimer = () => $c_dyn_context();
/** Timeouts with one delay are due in the order in which they start. So they wait in a line, and only its first is in the heap. These are the last ones. */
const lastInLine = Array(31).fill(undefined);
const lineOf = timer => (timer.$$delay & 0x7fffffff) % 31;
/** These wait in no line. */
let backgroundTimeouts = 0;
const hasProgramTimeout = () => timeouts.length > backgroundTimeouts;
function afterInBackground(f, delay, repeats) {
  "use shared";
  const outer = $c_dyn_context();
  $c_dyn_enter(undefined);
  const timer = newTimer(f, $max($min(numberOnly(delay), 2 ** 31 - 1) | 0, 1), !!repeats);
  $c_dyn_enter(outer);
  (timer.$$hold(false), removeTimeout(timer), markTimer(timer, TimerIs.BACKGROUND, true), addTimeout(timer));
  return timer;
}
function addTimeout(timer) {
  "use shared";
  if (timerHas(timer, TimerIs.BACKGROUND)) return (backgroundTimeouts++, addToHeap(timer));
  const line = lineOf(timer);
  const last = $at(lastInLine, line);
  $put(lastInLine, line, timer);
  if (!last || last.$$place < 0 || last.$$later || !(last.$$due < timer.$$due)) return addToHeap(timer);
  ((last.$$later = timer), (timer.$$earlier = last), (timer.$$place = 0));
}
function beforeNewDelay(timer) {
  const line = lineOf(timer);
  if ($at(lastInLine, line) === timer) $put(lastInLine, line, undefined);
}
function removeTimeout(timer) {
  "use shared";
  if (timer.$$place < 0) return;
  if (timerHas(timer, TimerIs.BACKGROUND)) backgroundTimeouts--;
  const [earlier, later, line] = [timer.$$earlier, timer.$$later, lineOf(timer)];
  if ($at(lastInLine, line) === timer)
    $put(lastInLine, line, earlier && lineOf(earlier) === line ? earlier : undefined);
  if (later) later.$$earlier = earlier;
  if (earlier) earlier.$$later = later;
  else later ? placeTimeout(later, timer.$$place | 0) : removeFromHeap(timer);
  ((timer.$$place = -1), (timer.$$earlier = timer.$$later = undefined));
}
const noteNewDue = timer => (removeTimeout(timer), addTimeout(timer));
function callTimer(timer) {
  if (timerHas(timer, TimerIs.SENT) && timer.$$delay >= 0) {
    // Not further up: it would stay on the stack during the callback, and half of it may spell an address.
    const due = timer.$$due;
    const now = $c_sys_clock(1);
    // Once for all that are due, or input could start timers faster than they end.
    if ($max(due, timer.$$nextDue ?? 0) > dueUntil) ((dueUntil = now), catchUp(true), restInEngine(false));
    if (timerHas(timer, TimerIs.REPEATING)) timer.$$nextDue = now + timer.$$delay;
    if (timer.$$due !== due) return;
  }
  if (!timer.$$callback) return timer.$$cancel();
  if (!timerHas(timer, TimerIs.CLEARED))
    runReporting(() => void ($c_dyn_enter(timer.$$timerContext), $call(timer.$$callback, timer)));
}
function newTimer(run, delay, repeats) {
  "use shared";
  const timer = $c_dyn_like(delay < 0 ? Immediate.prototype : Timeout.prototype, NEW_TIMER);
  // As the constructor does.
  timer.$$isCopied = true;
  timer.$$number = newTimerNumber();
  timer.$$callback = run;
  timer.$$timerContext = contextOfTimer();
  timer.$$delay = delay;
  timer.$$timerState = repeats ? TimerIs.HELD | TimerIs.REPEATING : TimerIs.HELD;
  timer.$$due = 0;
  timer.$$place = -1;
  // The frame may be that of a Bun.ModuleGraph, which only stops the engine's timers.
  if (engineLeads && engineFrameIn(timer.$$timerContext)) markTimer(timer, TimerIs.SENT, true);
  return timer.$$start();
}
const startInOwnContext = timer => void timer.$$start();
/** A WeakSet for each run of numbers. One for each timer would take more memory than the collector frees. */
const idleTimers = new Map();
const NUMBERS_IN_RUN = 64;
let idleRunLimit = 16;
const firstOfWeakSet = set => onTable(TABLE_FIRST, WEAK_SET_TABLE, set);
const addToWeakSet = (set, x) => void onTable(TABLE_PUT, WEAK_SET_TABLE, set, x);
function keepIdleTimer(timer) {
  "use shared";
  const run = Math.floor(timer.$$number / NUMBERS_IN_RUN);
  if (!idleTimers.has(run)) idleTimers.set(run, new WeakSet());
  addToWeakSet(idleTimers.get(run), timer);
  if (idleTimers.size < idleRunLimit) return;
  idleTimers.forEach((set, run) => firstOfWeakSet(set) || idleTimers.delete(run));
  idleRunLimit = 2 * idleTimers.size + 16;
}
function idleTimer(number) {
  "use shared";
  const [set, timers] = [idleTimers.get(Math.floor(number / NUMBERS_IN_RUN)), []];
  let found;
  for (let timer; set && !found && (timer = firstOfWeakSet(set)); onTable(TABLE_DELETE, WEAK_SET_TABLE, set, timer))
    timer.$$number === number ? (found = timer) : $push(timers, timer);
  while (timers.length) addToWeakSet(set, $shift(timers));
  return found;
}
/** What "soon" was given, each with its argument and its context. */
const tasks = [];
const soon = f => void SYSTEM.soon(f);
/** How many have been taken so far, and what that will be at the end of the batch. */
let tasksTaken = 0;
let endOfBatch = 0;
const endOfTasks = () => tasksTaken + tasks.length / 3;
function runTask() {
  "use shared";
  const [f, value, context] = [$shift(tasks), $shift(tasks), $shift(tasks)];
  (tasksTaken++, runReporting(() => ($c_dyn_enter(context), f(value))));
}
let hasMail = false;
const hasTasks = () => tasks.length > 0 || hasMail;
/** As `Bun__hasJobsForCheckpoint`. */
const hasJobs = () => ticks.length + jobs.length + rejections.length > 0 || hasDeferred;
/** Returns whether there was any. */
function runMail() {
  let f = SYSTEM_HOOKS.mail.next();
  if (!f) return false;
  do (runReporting(f), finishTurn());
  while (!engineLeads && (f = SYSTEM_HOOKS.mail.next()));
  return true;
}
const hasMailOrSignal = () => (SYSTEM_HOOKS.takeSignals?.(), hasMail);
const MAX_REFILLS = 8;
/** As `EventLoop::tick`. Its first batch may have begun. */
function runBatches(hasBegun, refills = 0) {
  "use shared";
  if (!hasBegun && hasMailOrSignal()) SYSTEM_HOOKS.mail.refill();
  for (; ; hasBegun = false) {
    const hadTasks = (hasMail && runMail()) || hasBegun;
    if (!hadTasks) finishTurn();
    if (engineLeads && hadTasks) return ((guestNews |= Guest.IS_AMONG_TASKS), leaveRest(Rest.TASKS | (refills << 8)));
    if (refills++ === MAX_REFILLS) break;
    if (engineLeads) return leaveRest(Rest.REFILL | Rest.TASKS | (refills << 8));
    if (!(hasMailOrSignal() && SYSTEM_HOOKS.mail.refill()) && !hadTasks) break;
    if (hadTasks) reportRejections();
    if (engineLeads) return leaveRest(Rest.TASKS | (refills << 8));
  }
  reportRejections();
}
/**
 * What Bun has in a batch of tasks, other than mail, runs behind the immediates here, or as an event. The rest of Bun's tick follows at once.
 * Meanwhile this is the number of rejections from before, which wait for the next turn.
 */
let beforeTask = -1;
const olderRejections = () => $max(beforeTask, 0);
/** Since the poll of this turn has begun. */
let hasBegunTask = false;
/** If mail is waiting, the task counts as part of that batch. */
function beginTask() {
  hasBegunTask = true;
  if (openTaskBegan < 0) openTaskBegan = timerCount;
  if (beforeTask < 0 && !hasMail) beforeTask = rejections.length;
}
/** Comes after its jobs. If it has started the engine, those have yet to run. */
function finishTask() {
  "use shared";
  if (beforeTask < 0 || engineLeads) return;
  if (hasMailOrSignal() || rejections.length > beforeTask) runBatches(true);
  beforeTask = -1;
  awaitsEntry &&= topLevels > 0;
}
/** If a task has started the engine, that goes on with the batch. */
function leaveTasks() {
  if (restOfTurn) return;
  guestNews |= Guest.IS_AMONG_TASKS;
  leaveRest(Rest.TASKS);
}
/**
 * In Bun and Node.js the immediates follow the tasks, and here the timeouts do. So one that a task has started waits for its immediate.
 * A beginning is the number of the last timer before it.
 */
let openTaskBegan = -1;
let tasksBegan = 0;
let immediateOfTasks, awaitedImmediate;
/** What was due by then has waited. The numbers cannot tell, since they wrap around. */
let waitedUntil = 0;
const isWaitingTimer = timer => !!timer && timerHas(timer, TimerIs.WAITING);
/** Comes after its jobs. */
function noteEndOfTask() {
  "use shared";
  if (immediates.length && $at(immediates, immediates.length - 1).$$number > openTaskBegan) {
    if (!isWaitingTimer(immediateOfTasks)) tasksBegan = openTaskBegan;
    ((immediateOfTasks = $at(immediates, immediates.length - 1)), (stepsLeft = refillsLeft = 0));
  }
  openTaskBegan = -1;
}
/** For the first timeout, which is due. None waits twice. */
function awaitsImmediate() {
  "use shared";
  if (isWaitingTimer(awaitedImmediate)) return true;
  const first = $at(timeouts, 0);
  if (!isWaitingTimer(immediateOfTasks) || first.$$number <= tasksBegan || first.$$due <= waitedUntil) return false;
  return ((awaitedImmediate = immediateOfTasks), (immediateOfTasks = undefined), (waitedUntil = dueUntil), true);
}
const mayFireTimeout = () => hasDueTimeout() && !(immediates.length && awaitsImmediate());
let wantsRefill = false;
function runTasks() {
  "use shared";
  ((hasPosted = wantsRefill = false), (openTaskBegan = timerCount), beginTask());
  // As in Bun, a rejection counts as unhandled only after all that has finished with it, here or on a thread.
  for (let batches = 2; batches > 0 && tasks.length; batches--) {
    if (SYSTEM_HOOKS.takeSignals?.() && hasMail && runMail() && engineLeads) return leaveTasks();
    for (endOfBatch = endOfTasks(); tasksTaken < endOfBatch && !engineLeads; finishTurn()) runTask();
    if (engineLeads) return leaveTasks();
    if (!(rejections.length || (wantsRefill && batches > 1)) || !SYSTEM_HOOKS.takeJobs?.()) break;
  }
  finishTask();
  if (openTaskBegan >= 0 && !engineLeads) noteEndOfTask();
}
/** A program often shows a key in an immediate. Those do not wait for whatever else has arrived. */
let hasKeys = false;
function finishEvent() {
  "use shared";
  (finishTurn(), finishTask());
  if (openTaskBegan >= 0 && !engineLeads) noteEndOfTask();
  if (!hasKeys || engineLeads) return;
  // They do wait for whatever comes first in Bun.
  if (hasMail || rejections.length || (timeouts.length && $at(timeouts, 0).$$due <= $c_sys_clock(1))) return;
  ((hasKeys = false), runImmediates(), SYSTEM_HOOKS.beforePoll?.());
}
let pollRound = 0;
/** While timeouts wait for what has arrived: a time by which they were due. Otherwise zero. */
let dueBy = 0;
/** Returns what the hook does. */
function pollOnce(timeout, round, onlyOfBatch) {
  "use shared";
  const isForEngine = engineLeads;
  let result = $any(true);
  if (onlyOfBatch && isEnding()) dueBy = 0;
  runReporting(() => (result = SYSTEM_HOOKS.poll?.(timeout, round, immediates.length > 0, onlyOfBatch, dueBy)));
  if (isForEngine) finishEngineTurn();
  else if (result !== undefined) finishEvent();
  return !!result;
}
/** While the engine leads: whether it has no tick or job, and whether it has not run at all since it gave static code its turn. */
let isAlone = false;
let isUndisturbed = false;
/** Whether static code has found itself alone again after a request. */
let owesCheckpoint = false;
/** As finishTurn, for as long as the order is the same without the engine. That reports the rejections, and knows whether a tick is the first. */
function finishAlone() {
  "use shared";
  // Most requests leave nothing behind, and a pause costs more than they do.
  if (!isAlone && isInLoop && !announcedJobs && !announcedTicks && $c_host_is_quiet()) isAlone = owesCheckpoint = true;
  const wasDraining = isDraining;
  try {
    while (isAlone && !hasFirstTick() && ticks.length + jobs.length > 0) {
      while (ticks.length && isAlone) ((isDraining = true), runTick());
      if (!isAlone) return leaveTicks(false);
      while (jobs.length && isAlone && !hasFirstTick()) runSomeJobs();
      if (!isAlone || hasFirstTick()) return leaveTicks(true);
    }
    if (isAlone && !ticks.length && !jobs.length) $c_sys_end_turn();
    return false;
  } finally {
    isDraining = wasDraining;
  }
}
const noteIdle = isIdle => void (isAlone = isIdle && !announcedJobs && !announcedTicks);
function finishEngineTurn(isAmongJobs = finishAlone()) {
  "use shared";
  // The engine takes those in the pause. Otherwise they would come behind its own of the next event.
  const owesRejections = owesCheckpoint && rejections.length > 0;
  if (ticks.length || jobs.length || owesRejections || (!isAlone && (!rejections.length || $c_host_microtasks()))) {
    const context = $c_dyn_context();
    $c_dyn_enter(undefined);
    noteIdle(!!(isInLoop && $c_host_may_pause() ? pauseTurn(isAmongJobs) : engine("finishTurn", isAmongJobs)));
    $c_dyn_enter(context);
  } else if (owesCheckpoint && isAlone) $c_host_pass_checkpoint();
  owesCheckpoint = false;
}
/** Returns to the engine's loop for the ticks and the jobs, so that they have no request below them. */
function pauseTurn(isAmongJobs) {
  guestNews |= Guest.PAUSES | (isAmongJobs ? Guest.IS_AMONG_JOBS : 0);
  return leaveToEngine();
}
/** What has arrived comes before a timeout. A child takes a few steps from its exit to its "close". */
const STEPS_BEFORE_TIMEOUTS = 4;
function takeArrivals(isForEngine) {
  "use shared";
  pollRound++;
  for (let n = 256; engineLeads === isForEngine && pollOnce(0, pollRound, n <= 0 || isEnding());) n--;
  return tasks.length > 0 && engineLeads === isForEngine && !isEnding();
}
function catchUp(isForEngine) {
  "use shared";
  dueBy = isForEngine || hasDueTimeout() ? dueUntil : 0;
  for (let steps = STEPS_BEFORE_TIMEOUTS; steps > 0 && takeArrivals(isForEngine); steps--) {
    const others = immediates.length;
    isForEngine ? runTasksForEngine(endOfTasks()) : runTasks();
    if (immediates.length > others) break;
  }
  dueBy = 0;
}
/** One of the engine's tasks stands for all that static code has made between two switches. These are their ends, and the last of all. */
const runsOfTasks = [];
let announcedTasks = 0;
function runTasksForEngine(end) {
  "use shared";
  for (openTaskBegan = timerCount; tasksTaken < end; finishEngineTurn()) runTask();
  if (openTaskBegan >= 0) noteEndOfTask();
  SYSTEM_HOOKS.takeSignals?.();
}
function runBatchForEngine(runs) {
  while (runs-- > 0) endOfBatch = $shift(runsOfTasks);
  runTasksForEngine(endOfBatch);
  if (!tasks.length && !immediates.length) $c_sys_hurry(0);
  restInEngine(false);
}
/** As in "runTasks", before the rejections of a batch. */
function takeResultsForEngine() {
  const end = endOfTasks();
  runReporting(() => SYSTEM_HOOKS.takeJobs?.());
  if (endOfTasks() > end) runTasksForEngine(endOfTasks());
}
function rest() {
  "use shared";
  (SYSTEM.collect(), $c_sys_rest());
}
function beforeServing(request) {
  if (request === Op.CALL || request === Op.SETTLED || request === Op.JOB || request === Op.TIMER) $c_sys_pause();
}
/** The engine's loop does not say when it waits, so a timer finds that out. */
let mayRestSoon = false;
function restInEngine(isTimer) {
  "use shared";
  SYSTEM_HOOKS.eachTurn?.($c_sys_clock(1));
  if (mayRestSoon && !isTimer) return;
  const delay = $c_sys_until_rest($c_sys_clock(1));
  if ((mayRestSoon = delay < 2 ** 30 && !(isTimer && !delay)))
    restTimer = afterInBackground(() => restInEngine(true), delay, false);
  else if (!delay) rest();
}
/** The program must not notice it, so no input is taken before it. */
let restTimer;
/** A loop that has other work need not look for input again until then. */
let quietUntil = 0;
/** A chain of immediates has millions of turns in a second. Few of them need to ask lull.h. */
let nextLull = 0;
/** Counts the calls on files that have ended. Bun looks for input after nine at most. */
let fileTasks = 0;
let hasPosted = false;
/** In Bun and Node.js nothing arrives between a task and its immediates. So the poll waits for those, but not twice in a row. */
let hasPutOffPoll = false;
let hasHadImmediates = false;
/**
 * As `auto_tick_active`. Returns true if it is time for a rest.
 * This frame has the time, half of which may spell an address and keep that cell for as long as the program waits.
 */
function runTimers() {
  "use shared";
  const [beginsWithTasks, isOfEntry] = [!engineLeads && hasPosted, awaitsEntry];
  if (beginsWithTasks) runTasks();
  if (engineLeads) return leaveRest(Rest.POLL);
  // They have ended the entry, and that is looked at before the immediates.
  if (isOfEntry && !awaitsEntry) return;
  hasBegunImmediates = true;
  hasHadImmediates ||= immediates.length > 0;
  ((hasKeys = false), runImmediates());
  if (hasMail) SYSTEM_HOOKS.mail.endYield();
  // No other immediate may overtake the poll along with those of the tasks.
  const pollsFirst = immediates.length > 0 || hasPutOffPoll || beginsWithTasks;
  const hadTasks = tasks.length > 0 && !pollsFirst && !engineLeads && !isEnding();
  if (hadTasks) ((hasBegunImmediates = false), runTasks());
  if (engineLeads) return leaveRest(Rest.POLL);
  hasBegunImmediates = false;
  if ((hasPutOffPoll = hadTasks && immediates.length > 0) || hasTaskEndedRun(isOfEntry)) return;
  // Their work counts as done by the end of the poll.
  hasPosted = tasks.length > 0;
  if (!immediates.length && !hasTasks()) $c_sys_hurry(0);
  ($c_sys_wipe(), $c_sys_pause());
  const isLast = !isBusy();
  let untilLull = 0;
  if (!(immediates.length && startOfPoll < nextLull) && !isLast) {
    ((nextLull = startOfPoll + 0.1), (untilLull = $c_sys_lull()));
    if (SYSTEM_HOOKS.untilSearch) untilLull = $min(untilLull, numberOnly(SYSTEM_HOOKS.untilSearch()));
  }
  const now = $c_sys_clock(1);
  if (!isLast) SYSTEM_HOOKS.eachTurn?.(now);
  const mayWait = !isLast && !immediates.length && !hasTasks() && !hasJobs();
  if (mayWait && !heldTimers) SYSTEM_HOOKS.mindPorts?.();
  let timeout = !mayWait ? 0 : timeouts.length ? $max($at(timeouts, 0).$$due - now, 0) : 2 ** 30;
  if (timeout && !(timeout = $min(timeout, $c_sys_until_rest(now)))) return true;
  if (timeout) timeout = $min(timeout, untilLull);
  if (timeout && SYSTEM_HOOKS.nextTurn) timeout = $min(timeout, SYSTEM_HOOKS.nextTurn - now);
  // What comes after the end of the entry belongs to another turn.
  if (awaitsEntry && !topLevels) timeout = 0;
  ((hasBegunTask = false), (dueBy = 0), (startOfPoll = now));
  let hasSkippedPoll = false;
  if (!SYSTEM_HOOKS.poll) timeout ? $c_sys_sleep(timeout) : (hasSkippedPoll = true);
  else if (timeout || now >= quietUntil || isLast || rejections.length) {
    quietUntil = pollOnce(Math.ceil(timeout), 0, false) ? 0 : now + 0.25;
    while (!quietUntil && needsWholeBatch() && pollOnce(0, 0, true));
  } else hasSkippedPoll = true;
  // In Bun, the immediates and a poll come between a task and the timeouts that become due while it runs.
  if (!engineLeads)
    dueUntil = (hasBegunTask || hasSkippedPoll) && immediates.length && !timeout ? startOfPoll : $c_sys_clock(1);
  if ((hasDueTimeout() || (immediates.length && !quietUntil)) && isBusy()) catchUp(false);
  // A task begins another turn.
  if (engineLeads && openTaskBegan >= 0) (leaveTasks(), leaveRest(Rest.TASKS));
  if (engineLeads) return restOfTurn ? leaveRest(Rest.POLL) : finishPoll();
  if (hasTaskEndedRun(isOfEntry)) return;
  for (; !engineLeads && mayFireTimeout(); finishTurn()) $at(timeouts, 0).$$fire();
  // The engine would look for input first.
  if (engineLeads && hasDueTimeout()) (finishEngineTurn(tookLeadInJob), finishTimeouts());
}
/** The rest of the turn, once an event has started the engine. That would take input which has come since. */
function finishPoll() {
  "use shared";
  for (finishEngineTurn(tookLeadInJob); pollOnce(0, 0, true););
  ((dueUntil = $c_sys_clock(1)), finishTimeouts());
}
function finishTimeouts() {
  "use shared";
  for (; mayFireTimeout(); finishEngineTurn()) $at(timeouts, 0).$$fire();
}
const finishLoopTurn = () => void (runTimers() && (rest(), finishTurn()));
/** Otherwise each event gets a turn of its own, for the tasks that it leaves. */
const needsWholeBatch = () => !engineLeads && (hasMail || hasPosted || rejections.length > 0 || !isBusy());
let holds = 0;
let eventSources = 0;
/** From the first "beforeExit" on, only what is referenced counts, and an uncaught exception ends the process at once. */
let hasDrained = false;
const waitsForAnything = () => topLevels > 0 && !hasDrained;
const isLoopActive = () => !hasFailed && (heldTimers > 0 || holds > 0 || hasTasks());
const hasWorkLeft = () =>
  hasProgramTimeout() || immediates.length > 0 || holds > 0 || eventSources > 0 || hasTasks() || hasJobs();
/** Whether another turn follows this one, as things stand. */
const isBusy = () => (waitsForAnything() ? hasWorkLeft() : !failureOfEntry && isLoopAlive());
/** Whether an error has made this turn the last. */
const isEnding = () => !!failureOfEntry || (hasFailed && !waitsForAnything() && !immediates.length);
/** Whether a task has ended the entry, and Bun would not get to the timers. */
const hasTaskEndedRun = isOfEntry => !awaitsEntry && (!!failureOfEntry || (isOfEntry && !isLoopAlive()));
/** As `auto_tick`. */
function finishTurnOfEntry() {
  ((awaitsEntry = true), finishLoopTurn());
  // Behind a task, the entry is looked at before the next poll.
  if (engineLeads && openTaskBegan >= 0)
    restOfTurn = (restOfTurn & ~Rest.POLL) | Rest.WAIT_FOR_ENTRY | (beforeTask ? 0 : Rest.TASKS);
  else if (awaitsEntry) reportRejections();
  awaitsEntry = false;
}
/** As `wait_for_entry_point`. */
function waitForEntry() {
  // The top level and its jobs come before the first refill, and the batch behind that is never empty.
  if (engineLeads) leaveRest(Rest.REFILL);
  else if (hasMailOrSignal()) SYSTEM_HOOKS.mail.refill();
  for (runBatches(true, 1); !engineLeads; runBatches()) {
    if (!topLevels || !hasWorkLeft()) return;
    finishTurnOfEntry();
    if (!topLevels || engineLeads) return;
  }
  leaveRest(Rest.WAIT_FOR_ENTRY);
}
/** As in Node.js, the listeners of a rejection may give the loop more to do. */
function awaitsReport() {
  "use shared";
  for (const promise of rejections) if (!promise.$$handled) return !hasFailed && !SYSTEM_HOOKS.ignoresRejections?.();
  return false;
}
function runWhileAlive() {
  for (let isAlive = isLoopAlive(); isAlive && !engineLeads; isAlive = isLoopAlive() || awaitsReport())
    ((hasMailOrSignal() || hasJobs()) && runBatches(), finishLoopTurn());
}
/** As `on_before_exit`, or `unsettled_entry_point` if the entry still waits. */
function windDown() {
  "use shared";
  const isUnsettled = topLevels > 0;
  hasDrained = true;
  for (let wasAlive = true; wasAlive && !hasFailed && !engineLeads;) {
    (runReporting(() => SYSTEM_HOOKS.drained?.()), finishTurn());
    if (engineLeads) return leaveRest(Rest.END_OF_BEFORE_EXIT);
    (reportEntry(), (wasAlive = isLoopAlive()));
    while (isUnsettled && !engineLeads && (isLoopAlive() || hasJobs())) {
      (runBatches(), reportEntry());
      if (isLoopAlive()) (finishTurnOfEntry(), reportEntry(), (wasAlive = true));
    }
    if (wasAlive) runUntilIdle();
  }
}
function runUntilIdle() {
  "use shared";
  do runWhileAlive();
  while (!engineLeads && (SYSTEM_HOOKS.takeSignals?.(), isLoopAlive()));
}
/** Until then the entry of the engine must not end, since a top level may yet await. */
let isInLoop = false;
/** As `Run::start`. */
function drainJobs() {
  ((isInLoop = true), finishTopLevel(), finishTurn(), waitForEntry(), reportEntry(), runUntilIdle());
  if (!engineLeads) windDown();
  if (engineLeads) leaveLoop();
  if (topLevels > 0 && !hasFailed) (SYSTEM_HOOKS.uncork?.(), reportUnsettled(!!SYSTEM_HOOKS.isQuiet?.()));
  reportRejections();
  if (hasPrintedError) engineLeads ? engine("set", process, "exitCode", 1) : (exitCode = 1);
  runReporting(() => SYSTEM_HOOKS.finish?.());
  if (engineLeads) (leaveRest(Rest.END_OF_BEFORE_EXIT), leaveLoop());
  if (exitCode !== undefined) $c_sys_exit(exitCode | 0);
}
/** Until when the last poll will do for a timeout, unless another one has been due since. Its callbacks may take long. */
let freshUntil = 0;
let startOfPoll = 0;
/** Waking the engine is slow, so that serves all that one wait has found. */
function pollForEngine(timeoutsWait) {
  let hasEvent = false;
  startOfPoll = $c_sys_clock(1);
  [hasPosted, freshUntil] = [tasks.length > 0, startOfPoll + 10];
  runReporting(() => (hasEvent = !!SYSTEM_HOOKS.poll(0, 0, false, false, timeoutsWait ? dueBy : 0)));
  dueBy = 0;
  while (hasEvent && (finishEngineTurn(), hasPosted || !tasks.length))
    runReporting(() => ((hasEvent = false), (hasEvent = !!SYSTEM_HOOKS.pollBatch())));
  if (!tasks.length) $c_sys_hurry(0);
  restInEngine(false);
}
/** Of "catchUp", which the engine takes one by one, since the tasks are best run by its own loop. */
let stepsLeft = 0;
/** Returns whether the turn is to end. If that is known, the poll of the next one will do. */
function putsArrivalsFirst(time, needsPoll) {
  dueBy = time;
  SYSTEM_HOOKS.beginStep?.();
  while (!needsPoll && freshUntil && pollOnce(0, 0, true));
  needsPoll ||= $c_sys_clock(1) > freshUntil;
  freshUntil = 0;
  const endsTurn = (!needsPoll && !isEnding() && !!SYSTEM_HOOKS.urgeArrivals?.()) || takeArrivals(true);
  if (!endsTurn) dueBy = refillsLeft = 0;
  return endsTurn;
}
// Bun refills its tasks before the timeouts, and meanwhile its thread has read another chunk of each download.
// After a busy spell, so many steps follow the others for that. They only begin for as long as the timeout was late anyway.
let refillsLeft = 0;
/** The "dueBy" of the latest step, if that is one of these. */
let dueOfRefill = 0;
let lateness = 0;
let endOfRefills = 0;
/** In milliseconds. An ordinary turn is shorter. */
const MIN_LATENESS = 10;
/** The steps for one timeout are no busy spell for the next. */
let lastStepAt = 0;
function noteStep(isFirst, due) {
  const now = $c_sys_clock(1);
  if (isFirst) refillsLeft = (lateness = now - $max(due, lastStepAt)) < MIN_LATENESS ? 0 : MAX_REFILLS;
  [lastStepAt, dueOfRefill] = [now, 0];
}
/** Returns whether the turn is to end for one. */
function refillsTasks(time) {
  if (refillsLeft === MAX_REFILLS) endOfRefills = lastStepAt + lateness;
  if (!refillsLeft || lastStepAt > endOfRefills || isEnding() || !SYSTEM_HOOKS.needsRefill?.())
    return ((refillsLeft = 0), false);
  (refillsLeft--, (dueOfRefill = time));
  return putsArrivalsFirst(time, true) && ((guestNews |= Guest.PUTS_TASKS_FIRST), true);
}
let dueInEngineBy = 0;
/** Before a timeout of the engine's own. */
function takeArrivalsForEngine(step, hasPolled, sinceDue) {
  noteStep(!step, $c_sys_clock(1) - sinceDue);
  // As in Bun, it need not wait for what has come during the poll.
  if (!step) dueInEngineBy = hasPolled ? startOfPoll : $c_sys_clock(1);
  if (step >= STEPS_BEFORE_TIMEOUTS) refillsTasks(dueInEngineBy) || (freshUntil = dueBy = 0);
  else if (putsArrivalsFirst(dueInEngineBy, step + 1 === STEPS_BEFORE_TIMEOUTS)) guestNews |= Guest.PUTS_TASKS_FIRST;
}
/** The engine calls this for as long as the first timeout is due, and comes before its own, by "spare" milliseconds. */
function fireForEngine(spare) {
  if (!timeouts.length) return;
  if ($at(timeouts, 0) === restTimer) return void $at(timeouts, 0).$$fire();
  const first = $at(timeouts, 0).$$due;
  noteStep(!hasDueTimeout(), first);
  if (!hasDueTimeout()) stepsLeft = STEPS_BEFORE_TIMEOUTS;
  if (stepsLeft > 0) {
    // The last step may not poll, so what has become due since the one before gets steps of its own.
    if (--stepsLeft > 0 && !(hasDueTimeout() && SYSTEM_HOOKS.hasLeftOutAfter?.(dueUntil)))
      dueUntil = $max($c_sys_clock(1), first);
    putsArrivalsFirst(dueUntil, false) ? (guestNews |= Guest.PUTS_TASKS_FIRST) : (stepsLeft = 0);
    return restInEngine(false);
  }
  if (refillsTasks(dueUntil)) return restInEngine(false);
  if (!mayFireTimeout()) return;
  freshUntil = dueBy = 0;
  do $at(timeouts, 0).$$fire();
  while (goesOnAlone() && mayFireTimeout() && $at(timeouts, 0).$$due <= first + spare);
}
/** Comes after a callback. Unless it returns true, the engine has to end the turn. */
function goesOnAlone() {
  "use shared";
  if (finishAlone()) guestNews |= Guest.IS_AMONG_JOBS;
  return isUndisturbed && !ticks.length && !jobs.length && !rejections.length;
}
/** One of the engine's immediates stands for all that static code has made between two switches. These are their numbers, and the sum. */
const runsOfImmediates = [];
let announcedImmediates = 0;
/** One that is cleared is often among the last, and then it need not wait for its turn to be freed. The first keeps the loop going. */
function dropImmediate(timer) {
  const first = $max(dueImmediates + announcedImmediates + 1, immediates.length - 8);
  let at = immediates.length - 1;
  while (at >= first && $at(immediates, at) !== timer) at--;
  if (at < first) return;
  for (; at + 1 < immediates.length; at++) $put(immediates, at, $at(immediates, at + 1));
  $pop(immediates);
}
/** The state is 1 if the loop is active, and -1 if it has failed. */
function runImmediatesForEngine(isNewRun, state) {
  hasFailed = state < 0;
  hasHadImmediates = true;
  const count = isNewRun && runsOfImmediates.length ? $shift(runsOfImmediates) : 0;
  ((dueImmediates += count), (announcedImmediates -= count));
  for (let isFirst = true; dueImmediates > 0 && immediates.length; isFirst = false) {
    const timer = $at(immediates, 0);
    // One that is not referenced only runs while the loop is alive, which may have changed.
    if (!isFirst && (!timerHas(timer, TimerIs.HELD) || timerHas(timer, TimerIs.MOVED))) return;
    (dueImmediates--, $shift(immediates));
    const isHeld = timerHas(timer, TimerIs.MOVED) ? engine("askTimer", timer.$$number) : timerHas(timer, TimerIs.HELD);
    // The engine's copy is further back in its queue.
    if (timerHas(timer, TimerIs.MOVED)) engine("stopTimer", timer.$$number);
    hasThrown = false;
    isHeld || (isHeld === false && state > 0) ? timer.$$fire() : timer.$$stop(true);
    if (!(hasThrown && dueImmediates) && !goesOnAlone()) return;
  }
}
const keepsTimeouts = () => true;
/** The test runner may hold them back. */
const keepsImmediates = () => !__mentions.testRunner;
// prettier-ignore
const Turn = { EVENTS: 0, TIMEOUTS: 1, IMMEDIATES: 2, MORE_IMMEDIATES: 3, IS_IDLE: 4, MAIL: 8, TASKS: 9, REJECTIONS: 10, RESULTS: 11, EARLY_TASKS: 16, ARRIVALS: 17 };
let hasJoined = false;
/** What the engine is told once. */
let guestNews = 0;
function beforeSwitch() {
  "use reserve";
  const count = immediates.length - dueImmediates - announcedImmediates;
  if (count > 0 && hasJoined)
    ($push(runsOfImmediates, count), (announcedImmediates += count), (guestNews |= Guest.HAS_NEW_IMMEDIATES));
  if (holds + heldTimers > 0) guestNews |= Guest.KEEPS_ALIVE;
  if (tasks.length && hasJoined && endOfTasks() > announcedTasks)
    ($push(runsOfTasks, (announcedTasks = endOfTasks())), (guestNews |= Guest.HAS_NEW_TASKS));
  if (eventSources > 0 || hasProgramTimeout()) guestNews |= Guest.EXPECTS_EVENTS;
  if (dueImmediates > 0) guestNews |= Guest.HAS_DUE_IMMEDIATES;
  if (drains() && !reportsTick) guestNews |= Guest.IS_DRAINING;
  $c_host_wake(timeouts.length && !isWaitingTimer(awaitedImmediate) ? $at(timeouts, 0).$$due : Infinity, guestNews);
  ((guestNews = 0), (isAlone = isUndisturbed = hasAllTicks = false));
}
/** Whether the engine's queue of ticks is known to be empty. */
let hasAllTicks = false;
/** Returns whether it has begun with the jobs, so that the others come before any tick. */
function serveTick(isLast) {
  hasAllTicks = !!isLast && announcedTicks === 1;
  runAnnouncedTick();
  // As the loop that has called this would go on.
  while (hasAllTicks && ticks.length) runInOwnContext(runTick);
  if (!hasAllTicks || !jobs.length || !hasOldTickQueue || $c_dyn_context() || $c_host_microtasks()) return false;
  return (noteIdle(true), finishAlone());
}
function takeTurn(turn, detail) {
  if (turn === Turn.REJECTIONS) return giveRejections(rejections);
  const [reason, outer] = [turn & ~Turn.IS_IDLE, $c_dyn_context()];
  $c_dyn_enter(undefined);
  (noteIdle(turn !== reason), (isUndisturbed = isAlone));
  if (openTaskBegan >= 0) noteEndOfTask();
  if (reason === Turn.EVENTS) pollForEngine(detail);
  else if (reason === Turn.MAIL) (runReporting(SYSTEM_HOOKS.mail.take(detail)), goesOnAlone());
  else if (reason === Turn.TASKS) runBatchForEngine(detail);
  else if (reason === Turn.RESULTS) takeResultsForEngine();
  else if (reason === Turn.EARLY_TASKS) ((hasFailed = !!detail), isEnding() || runTasksForEngine(endOfTasks()));
  else if (reason === Turn.ARRIVALS) takeArrivalsForEngine(detail >> 18, detail & 1, (detail >> 2) & 0xffff);
  else if (reason === Turn.TIMEOUTS) fireForEngine(detail);
  else runImmediatesForEngine(reason === Turn.IMMEDIATES, detail);
  $c_dyn_enter(outer);
}
function joinEngine() {
  engine("joinLoop", (turn, detail) => takeTurn(numberOnly(turn) | 0, numberOnly(detail)), !!SYSTEM_HOOKS.poll);
  hasJoined = true;
}
let lostTime = 0;
function afterHandOver(began) {
  beforeQuestion();
  if (tracksContexts) engine("trackContexts");
  // The next request announces the immediates.
  joinEngine();
  SYSTEM_HOOKS.mail?.handOver();
  if (hasPosted) guestNews |= Guest.HAS_POSTED;
  if (!keepsImmediates()) ((dueImmediates = 0), (awaitedImmediate = undefined));
  else if (hasBegunImmediates || dueImmediates > 0)
    ($push(runsOfImmediates, 0), (guestNews |= Guest.IS_AMONG_IMMEDIATES));
  // AOT would not have lost that time.
  lostTime = $c_sys_clock(1) - began;
  for (let n = 0; n < timeouts.length; n++)
    for (let timer = $at(timeouts, n); timer; timer = timer.$$later) timer.$$due += lostTime;
  dueUntil += lostTime;
  SYSTEM_HOOKS.handOver?.();
  SYSTEM_HOOKS.takeSignals?.();
  SYSTEM_HOOKS.shareChannels?.();
  SYSTEM_HOOKS.numberListeners?.();
  SYSTEM_HOOKS.mindPorts?.();
  if (hasDeferred) deferInEngine();
  if (hasDrained) guestNews |= Guest.HAS_DRAINED;
  if (hasPrintedError) noteError(hasFailed);
  // The program may have set it since.
  if (hasFailed && exitCode !== undefined) engine("set", process, "exitCode", exitCode);
}

function warnOfLeak(emitter, type, count, most) {
  const warning = new Error(leakMessage(emitter, type, count, most));
  defineOwn(warning, "name", plainly("MaxListenersExceededWarning"));
  $any(process).emitWarning(Object.assign(warning, { emitter, type, count }));
}

// Native resources

/** A copy is quicker than a search of many jobs. */
const isOnThread = buffer =>
  !!SYSTEM_HOOKS.someJobHas?.(
    x => x === buffer || ($is(x, "typed") && x.$$buffer === buffer),
    buffer.$$bytes.length / 256,
  );
const staysAttached = buffer => !!SYSTEM_HOOKS.staysAttached?.(buffer);
const tokens = [];
let [tokenLimit, survivorLimit] = [16, 128];
function dropReleased() {
  for (let n = tokens.length - 1; n >= 0; n--)
    if (!$at(tokens, n).release) ($put(tokens, n, $at(tokens, tokens.length - 1)), $pop(tokens));
}
function releaseUnused(isForced) {
  "use shared";
  if (isForced) tokens.length ? $c_settle_all() : $c_collect_all();
  else if (tokens.length) $c_settle();
  for (let n = tokens.length - 1; n >= 0; n--) {
    if ($at(tokens, n).release && !$c_has_one_owner($at(tokens, n))) continue;
    const { release, onlyFrees } = $at(tokens, n);
    ($put(tokens, n, $at(tokens, tokens.length - 1)), $pop(tokens));
    if (release) onlyFrees ? release() : SYSTEM.soon(release);
  }
  tokenLimit = 2 * tokens.length + 16;
  if (tokens.length <= survivorLimit) return;
  // Native memory does not bring the next collection any closer.
  ((survivorLimit = tokens.length), releaseUnused(true));
  survivorLimit = 2 * tokens.length + 128;
}

/** Whether it is a Uint8Array whose `length` is not up to a property or a subclass. */
const tellsItsLength = x =>
  $is(x, "typed") &&
  isBytes(x) &&
  ($prototypeOf(x) === Buffer.prototype || $prototypeOf(x) === Uint8Array.prototype) &&
  $c_dyn_flags(x, "length") < 0;

/** "$prelude" of the library. */
const SYSTEM = {
  hooks: SYSTEM_HOOKS,
  /** For a module that is also a member of another, as `fs.promises`. */
  keepExports: module => keepExports(objectOnly(module)),
  syncExports,
  /** Returns the original of a member of a module that the library does not replace. Only a changed one starts the engine. */
  unlessReplaced: (f, path) => (isBuiltin(f) ? f : engine("original", path)),
  sizeOfBuffers: () => 32768 * $c_dyn_buffer_pages(),
  isImported: id => !!IS_IMPORTED[textOnly(id)],
  /** Imports then see its present members. */
  renewExports: (module, id) => void (objectOnly(module).$$imports = EXPORTS[textOnly(id)] = undefined),
  /** A program may replace it before the library reads it. */
  promiseThen: Promise.prototype.then,
  plainClone(x) {
    const copies = newCopies();
    const copy = cloneWhole($any(x), copies);
    return copy === copies ? undefined : [copy];
  },
  resolvePromise: (promise, value) => void resolvePromise(objectOnly(promise), value),
  rejectPromise: (promise, error) => void rejectPromise(objectOnly(promise), error),
  report: error => void report(error),
  /** For an error that nothing has taken, once it is printed. A server outlasts one that is not fatal. */
  noteError,
  hasFailed: () => hasFailed,
  hasImmediates: () => immediates.length > 0,
  timeoutsWait: () => dueBy > 0,
  /** Whether they wait for a refill of the tasks. */
  isRefill: () => dueBy > 0 && dueBy === dueOfRefill,
  /** That includes its ticks and jobs. */
  isInTask: () => openTaskBegan >= 0,
  hasTimeoutBy: time => timeouts.length > 0 && $at(timeouts, 0).$$due <= numberOnly(time),
  /** Whether Bun would get to the first poll even if that many jobs of other threads were done by then. */
  isSureToPoll: jobCount =>
    hasHadImmediates || immediates.length > 0 || heldTimers + holds > numberOnly(jobCount) || hasTasks(),
  hasDrained: () => hasDrained,
  /** A timeout of node:vm ends the function, but not its caller. */
  outlastTimeout(f) {
    const wasStopping = $c_host_is_stopping();
    try {
      f(wasStopping);
    } catch (error) {
      if (wasStopping || !$c_host_cancel_stop()) throw error;
    }
  },
  stopIfTimedOut: () => void (__mentions.vm && stopIfAsked()),
  /** Unlike the program's abort, it takes place even if such a timeout is due. */
  abortDespiteTimeout(controller, reason, hasTimedOut) {
    if (!__mentions.vm || !isStaticSignal(controller.$$signal)) return void controller.abort(reason);
    (abortSignal(controller.$$signal, reason, hasTimedOut), stopIfAsked());
  },
  /** Calls both, even if such a timeout ends the first. */
  despiteTimeout(first, second) {
    try {
      first();
    } catch (error) {
      throw (second(), error);
    }
    return second();
  },
  /** For a Message of bodies.js, whose own handlers would let such a timeout pass. */
  moveMessage(message, o, name, make) {
    const { body } = message;
    try {
      return message.move(o, name, make);
    } catch (error) {
      throw (message.finishMoveLater(o, name, body), error);
    }
  },
  uninterrupted: f => uninterrupted(f, undefined),
  knownModule: name => knownModule(name),
  requiresLibrary: (f, name) =>
    textOnly(f.$$path).startsWith('["node:module",') && typeof name === "string" && name in SYSTEM_MODULES,
  codesWarned: { has: code => warnedCodes.has(code) || !claimsCode(code), add: code => void warnedCodes.add(code) },
  /** The built-in function that the library has replaced. It may be static too. */
  original: path => ORIGINALS[path] ?? engine("original", path),
  /** One of OPERATIONS in engine.js. */
  engine: (...args) => engine(...args),
  /** A module loads later than in Bun, so what it matches then must not show in `RegExp.$1`. The result is for "endSetup". */
  beginSetup: () => (beginSetup(), making++, __mentions.lastMatch ? $c_dyn_save_match() : undefined),
  endSetup: match => (making--, __mentions.lastMatch && $c_dyn_restore_match(match), $c_end_setup()),
  beginMaking: () => void making++,
  endMaking: () => void making--,
  engineLeads: () => engineLeads,
  mostListBytes: () => mostListBytes(),
  /** Static code only learns of that when the buffer crosses again. */
  engineHasDetached: buffer =>
    exposesObjects && exposedIds.has(buffer) && $c_host_has_detached(exposedIds.get(buffer) | 0),
  engineHas: o => $is(o, "host") || (exposesObjects && exposedIds.has(o)),
  /** For a getter that makes a member of a module, and puts that in its place. */
  makerOfMember: get => ((get.$$makesMember = true), get),
  mirrorInterface: (prototype, name) => mirrorInterface(prototype, name),
  /** For an object that has crossed. See OwnProperties in interfaces.js. */
  shareProperties: (o, properties) => void (o.$$ownProperties = properties),
  pollStream: real => $c_host_poll_stream(real.$$id | 0),
  engineRunsScripts: () => $c_host_runs_code(),
  /** For such an object and the engine's. */
  watchProperties(o, real) {
    engine("watchReal", real);
    ((o.$$twinIn = ""), $c_dyn_watch(objectOnly(o)));
  },
  /** Whether it is a static array of bytes that has some, and all of an ordinary buffer that only static code has. */
  canMoveBytes(x) {
    if (!unlessEmptyOrShared(x) || !$is(x, "typed") || x.$$size !== 1) return false;
    const buffer = bufferOf(x);
    if (x.length !== buffer.$$bytes.length || (__mentions.wasm && buffer.$$latestOfMemory)) return false;
    return !(exposesObjects && exposedIds.has(buffer)) && !staysAttached(buffer);
  },
  /** Detaches such an array, and returns a Uint8Array with its bytes. */
  moveBytes(view) {
    const buffer = bufferOf(view);
    const [size, moved] = [buffer.$$bytes.length, movedBuffer(buffer)];
    if (moved) return attach($typed("Uint8Array", 0), moved, 0, size);
    const copy = $typed("Uint8Array", size);
    return ($c_bytes_move(copy, 0, buffer.$$bytes, 0, size), detach(buffer, false), copy);
  },
  bufferOfBytes: x => ($is(x, "typed") && x.$$size === 1 ? bufferOf(x) : undefined),
  numberForm: options => $c_dyn_number_form(options),
  numberInForm: (x, form) => $c_dyn_number_in_form(x, form | 0),
  namesZone: () => void $c_dyn_names_zone(),
  /** Bun's native code does not go by the members of URL, which a program may replace. */
  hrefFor: (text, base) => parseURL(textOfURL(text), optionalText(base)),
  withoutOwner: text => $c_str_excerpt(textOnly(text), 0, textOnly(text).length),
  partOfURL: (href, part) => partOfURL(textOnly(href), numberOnly(part) | 0),
  withoutPart: (href, part) => $c_url_part(textOnly(href), numberOnly(part) | 0, 1, ""),
  isPolluted: () => isPolluted(),
  /** This also counts what is not enumerable. */
  mayInheritOptions: () => mayInheritOptions(),
  isAddition: (o, key) => isAddition(o, key),
  /** It may only have answered questions. */
  engineHasStarted: () => $c_host_microtasks() >= 0,
  /** Gives a member of the engine's version of a built-in this value, if the engine ever starts. */
  shareWithEngine: (o, key, value) => tellEngine("change", o, key, plainly(value), undefined),
  /** The engine's process.stdin, if it has made that. Otherwise it never will. */
  claimInput: () => tellEngine("claimInput", undefined, "stdin"),
  expectHandles: () => tellEngine("expectHandles", !engineLeads, "handles"),
  /** The engine's Bun.stdin.stream(), if it has made that. Otherwise it will call the function for it. */
  lendInput: f => tellEngine("lendInput", f, "stdin"),
  mirror: (o, path) => mirror(o, path),
  watchForHooks: o => watchForHooks(o),
  beforeEachChange: (o, f) => beforeEachChange(objectOnly(o), f),
  /** Whether static code is known to have all hooks of the engine, and with true, the engine all of static code. */
  hasAllHooks: inBoth => $c_host_has_finding(inBoth ? Hooks.ALL_IN_BOTH : Hooks.ALL_IN_PROGRAM),
  isOfLibrary: f => isOfLibrary(f) && !$hasOwn(f, "$$boundTarget"),
  noteStream: () => ($c_dyn_changes_builtin(), noteStream()),
  askForKeys: () => void $c_sys_note_keys(),
  /** Someone at a terminal waits for what the program does next. */
  hurry: () => $c_sys_hurry(1),
  setLater: (path, key, value) => tellEngine("mirror", path, key, "setting", value),
  exit: code => $c_sys_exit(numberOnly(code) | 0),
  /** Milliseconds by the wall (0) or by the clock of the timers (1), whatever the program has replaced. */
  clock: kind => $c_sys_clock(numberOnly(kind) | 0),
  /** As in Bun's own modules, these are never fake. */
  setTimeout: (f, delay, ...args) => startTimer("setTimeout", f, delay, ...args),
  setInterval: (f, delay, ...args) => startTimer("setInterval", f, delay, ...args),
  printError: text => $c_sys_write(2, textOnly(text)),
  /** Or is to be treated so, since a Uint8Array of its bytes would be. */
  isHost: x => $is(x, "host") || (hasHugeBytes && isHuge(x)),
  /** Whether the member is one that the library supplies, and nothing has used it yet. */
  isUnmade: (o, key) => suppliedPath(objectOnly(o), key) !== undefined,
  parseBytes,
  comesFromHost(f) {
    while (typeof f === "function" && !isFromHost(f)) f = $prototypeOf(f);
    return typeof f === "function" && !FUNCTION_PROTOTYPES.includes(f);
  },
  /** When the engine is to see the object, it gets what "make.call(o)" returns once, and that comes back as the object. */
  crossesAs: (o, make) => makeSlot(o, make),
  /** That result, if there is one yet. */
  crossed: o => o.$$real,
  isInBoth: o => $is(o, "host") || isBuiltin(o) || $hasOwn(o, "$$twinAt"),
  awaitInstance: (path, prototype) => void (awaitedClasses = { path, prototype, earlier: awaitedClasses }),
  addUnexported,
  showToEngine: (holder, key, value) => void (engineMembers = { holder, key, value, earlier: engineMembers }),
  tellOfMask,
  trackContexts: () => void (tracksContexts ||= (engineLeads && engine("trackContexts"), true)),
  engineFrameIn,
  graphOf,
  graphFrameIn,
  firstContextOf,
  outsideContexts,
  isDisposedFrame,
  contextFor,
  pollWith: poll => void ((SYSTEM_HOOKS.poll = poll), engineLeads && joinEngine()),
  /** Calls a function of one of the engine's modules, if and as soon as the engine starts. */
  callLater: (module, name, value) => tellEngine("callMember", module, name, value),
  /** The like for a native function that takes a list, so that the engine need not load its module. */
  giveLater: (file, name, list) => tellEngine("giveNative", file, name, list),
  /** The like for the only subscriber of one of its diagnostics channels, which may be undefined. */
  subscribeLater: (name, f) => tellEngine("subscribe", "node:diagnostics_channel", name, f),
  followChannels: f => tellEngine("followChannels", "node:diagnostics_channel", "", f),
  /** Calls one of the functions once it has settled, without handling a rejection. False if it is some other thenable. */
  observePromise(given, then, onValue, onError) {
    const promise = ownPromise(given);
    if (!isPromise(promise) || ($prototypeOf(promise) !== Promise.prototype && then !== Promise.prototype.then))
      return false;
    const react = () => (promise.$$state === FULFILLED ? onValue(promise.$$value) : onError(rejectionOf(promise)));
    const handled = promise.$$handled;
    promise.$$state === PENDING ? subscribe(promise, react) : $push(jobs, inCurrentContext(react));
    return ((promise.$$handled = handled), true);
  },
  /** A static promise for a real one of any realm or class, and undefined for anything else. */
  asPromise(given) {
    const x = ownPromise(given);
    if ($is(x, "host")) return ownPromise(engine("plainPromise", x));
    return $is(x, "object") && !isProxy(x) && $hasOwn(x, "$$handled") ? x : undefined;
  },
  /** Handles such a promise without calling its "then". */
  whenSettled: (promise, onValue, onError) =>
    subscribe(promise, () =>
      promise.$$state === FULFILLED ? onValue(promise.$$value) : onError?.(rejectionOf(promise)),
    ),
  /** Whether it is a Uint8Array that natives can take as it is. */
  isPlainBytes: x => !engineLeads && tellsItsLength(x),
  tellsItsLength,
  basename: HOST["node:path"].basename,
  isBytes: x => isBytes(x),
  isSharedBuffer: x => isSharedBuffer(x),
  /** A new Uint8Array of the bytes of a static view or buffer, whatever its properties and its prototype say. Otherwise undefined. */
  plainViewOf(given) {
    if (!$is(given, "object")) return;
    if (isAnyBuffer(given)) return new Uint8Array(given.$$bytes.length && given);
    const x = $hasOwn(given, "$$view") ? given.$$view : storageOf(given);
    if (!$is(x, "typed")) return;
    if (!x.length) return new Uint8Array(0);
    return attach(new Uint8Array(0), bufferOf(x), $c_bytes_offset(x, bufferOf(x).$$bytes), x.length * x.$$size);
  },
  copyOfRange(bytes, from, to) {
    // The range may end behind the bytes.
    const copy = allocZeroed(to - from);
    if ($is(copy, "typed") && $is(bytes, "typed"))
      $c_bytes_move(copy, 0, bytes, numberOnly(from) >>> 0, numberOnly(to) >>> 0);
    else copy.set(bytes.subarray(from, to));
    return copy;
  },
  /** Their ArrayBuffer and their offset in that, whatever their getters say. */
  placeOfBytes: bytes =>
    $is(bytes, "typed") ? [bufferOf(bytes), $c_bytes_offset(bytes, bufferOf(bytes).$$bytes)] : [bytes, 0],
  offsetOfText: text => (typeof text === "string" ? $c_str_offset(text) : -1),
  /** How many bytes of their ArrayBuffer follow them. */
  sizeBehind(bytes) {
    if (!$is(bytes, "typed")) return 0;
    const all = bufferOf(bytes).$$bytes;
    return all.length - $c_bytes_offset(bytes, all) - bytes.length;
  },
  hasBytesAt(bytes, from, part) {
    if (!$is(bytes, "typed") || !$is(part, "typed")) return false;
    const offset = $c_bytes_offset(bytes, bufferOf(bytes).$$bytes) + (numberOnly(from) >>> 0);
    return !$c_bytes_compare(attach($typed("Uint8Array", 0), bufferOf(bytes), offset, part.length), part);
  },
  /** Runs the ticks and the promise jobs in the middle of a turn. */
  runJobs() {
    if (!ticks.length && !jobs.length && !hasDeferred && !engineLeads) return void $c_sys_end_turn();
    const outer = $c_dyn_context();
    $c_dyn_enter(undefined);
    try {
      const isAmongJobs = engineLeads ? finishAlone() : (finishTurn(), tookLeadInJob);
      // One of them may have started it.
      if (engineLeads) finishEngineTurn(isAmongJobs);
    } finally {
      $c_dyn_enter(outer);
    }
  },
  /** Behind "runJobs", those that are left count as unhandled. */
  reportRejections(engineHasSome) {
    if (!engineHasSome && !rejections.length) return;
    const outer = $c_dyn_context();
    $c_dyn_enter(undefined);
    if (!engineLeads) ((beforeTask = -1), reportRejections());
    else (giveRejections(rejections), engine("reportRejections"));
    $c_dyn_enter(outer);
  },
  /** A timeout for housekeeping, which has no context and keeps nothing waiting. */
  afterInBackground,
  /** Counts what keeps the process alive. */
  hold(difference) {
    $c_dyn_changes_builtin();
    holds += numberOnly(difference);
  },
  /** Whether static code has nothing to do, and no more holds than these. */
  isOnlyHeldBy: count => holds === numberOnly(count) && !heldTimers && !immediates.length && !hasTasks(),
  /** Whether more than its tasks keep static code going. */
  isHeld: () => holds + heldTimers + immediates.length > 0 || waitsForAnything(),
  /** The next turn must not skip its poll. */
  awaitNextPoll() {
    $c_dyn_changes_builtin();
    quietUntil = 0;
  },
  /** Counts what may still call the program, even if it is not referenced. A top-level await waits for that. */
  expectEvents(difference) {
    $c_dyn_changes_builtin();
    eventSources += numberOnly(difference);
  },
  noteFileTask: () => void ((fileTasks = (fileTasks + 1) & 7) || (quietUntil = 0)),
  noteKeys(isLetter) {
    hasKeys = true;
    if (isLetter) $c_sys_note_letter();
  },
  isHeapNearlyFull,
  hasRoom: bytes => $c_has_room(bytes >>> 0),
  /** Before a client of a server is read or accepted. It may collect. */
  beforeInput: () => void $c_sys_before_input(),
  shouldLeaveHeap: count => $c_should_leave_heap(numberOnly(count) >>> 0),
  countCopy: count => void $c_count_copy(numberOnly(count) >>> 0),
  canGrowTo: bytes => canGrowTo(numberOnly(bytes)),
  needRoom: bytes => needRoom(numberOnly(bytes)),
  /** Takes how many members the record has with this one. */
  addMember(record, key, value, count) {
    if (!(numberOnly(count) & 16383)) needRoomToGrow(64 * numberOnly(count));
    $define(objectOnly(record), textOnly(key), value);
  },
  /** As "soon", but before the immediates that are waiting. */
  post(f, value) {
    ((hasPosted = true), SYSTEM.soon(f, value));
    if (hasJoined) guestNews |= Guest.HAS_POSTED;
  },
  /** As "post", for what the present poll has found. */
  afterPoll(f, value) {
    ((hasPosted = true), SYSTEM.soon(f, value));
    if (hasJoined) guestNews |= Guest.HAS_ARRIVALS;
  },
  /** What the threads have finished by the end of this batch of tasks follows at once. */
  askForRefill: () => void (wantsRefill = true),
  noteMail: isThere => void (hasMail = !!isThere),
  /** The present event is a task in Bun, where another thread has the socket. */
  noteTask: beginTask,
  /** Calls back in a turn of its own, as finished input does. */
  soon(f, value) {
    ($push(tasks, f), $push(tasks, value), $push(tasks, $c_dyn_context()));
  },
  /** Asks for the hook. */
  askForDeferred() {
    if (!hasDeferred && ((hasDeferred = true), engineLeads)) deferInEngine();
  },
  /**
   * Returns a token for the owner to keep. Its "release", which must not refer to the owner, is called some time after the last one has gone.
   * One that only frees memory does not wait for a turn of the loop, which may never come.
   */
  whenUnused(release, onlyFrees) {
    // Descriptors are scarcer than memory.
    const limit = onlyFrees ? tokenLimit + 96 : tokenLimit;
    if (tokens.length >= limit && (dropReleased(), 2 * tokens.length > limit)) releaseUnused();
    const token = $any({ release, onlyFrees });
    return ($push(tokens, token), token);
  },
  releaseUnused: isForced => void releaseUnused(!!isForced),
  /** Whether the result is EMFILE, and there is now room for another try. It runs no code of the program. */
  mayOpenAgain: (result, isRareCall = false) => result === -24 && !!SYSTEM_HOOKS.closeAbandoned?.(isRareCall),
};
