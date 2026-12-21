// The requests other than calls that system/fallbacks.js may answer in the engine's place.

/** As "withoutEngine". Once the engine leads, it alone knows of modules and of global variables. */
function otherRequest(operation, values) {
  "use shared";
  const isOffered =
    operation === "makeError" ||
    (!engineLeads && (operation === "load" || operation === "import" || isGlobalObject(values[0])));
  return isOffered ? SYSTEM_HOOKS.fallbacks().request(operation, values) : values;
}
const inspectedEvent = x => textOnly(__module("node:util").inspect(x));
const isGlobalObject = o => $is(o, "object") && isBuiltin(o) && o.$$path === '["globalThis"]';
const reparentsGlobal = __spells(/setPrototypeOf\((global(This)?|self)\b|\b(global(This)?|self)\.__proto__ = /);
/** Only an empty object is between the two. */
const inheritsOnlyObject = o => !engineLeads && !reparentsGlobal && isGlobalObject(o);

/** Libraries keep asking for "window" and the like. */
function noteAbsent(o, key) {
  "use shared";
  if (inheritsOnlyObject(o) && $prototypeOf(o) === REMOTE && typeof key === "string" && !isNamedGlobal(key))
    $c_dyn_note_absent_global(objectOnly(o), key);
}

/** Code that runs in the engine has to see what is assigned to it, and loader.js finds the plugins there. */
const sharesMeta = __spells(/\bimport\.meta\.(__askPlugins|\w+ (\?\?|\|\|)?= )/);
const newMeta = () => (engineLeads || sharesMeta ? engine("meta") : SYSTEM_HOOKS.fallbacks().newMeta());

__native(Object.getOwnPropertyDescriptor(__module, "resolve").get, () => SYSTEM_HOOKS.fallbacks().resolver());
__native(Object.getOwnPropertyDescriptor(__module, "cache").get, () => SYSTEM_HOOKS.fallbacks().cache());
/** Whether the program may compare it with what node:module has. */
const namesCache = __spells(/(?<!this\.)\b_cache\b/);
const addsLoader = __spells(/\.extensions\[[^\]]+\] = /);
__native(Object.getOwnPropertyDescriptor(__module, "extensions").get, () =>
  addsLoader && !engineLeads ? SYSTEM_HOOKS.fallbacks().extensions() : engine("require").extensions,
);

Object.assign(SYSTEM, {
  process: () => process,
  namesCache: () => namesCache,
  directory: () => $c_sys_directory(),
  addLoader: (extension, load) => tellEngine("addLoader", undefined, extension, load),
  /** Whether the program has defined or deleted that member of a built-in, as long as the engine does not lead. */
  wasChanged: (o, key) => !!changesByName?.[key]?.some(change => change[0] === "change" && change[1] === o),
  /** Calls a built-in if the engine ever starts. It must not lead yet. */
  defer(f, ...args) {
    const call = ["call", f, undefined, ...args];
    return ($c_dyn_changes_builtin(), $push(changes, call), call);
  },
  /** Takes that call back, and returns whether that was in time. */
  withdraw: call => changes.includes(call) && !!changes.splice(changes.indexOf(call), 1),
  collatorWith(compare) {
    const collator = Object.create(Intl.Collator.prototype);
    return (setComparer(collator, compare), collator);
  },
  /** It only asks the system once about a standard stream. Loggers ask for each line. */
  wasTerminal: fd => fd >= 0 && $c_sys_is_terminal(numberOnly(fd) | 0),
  /** Undefined if it cannot be read. */
  readText: path => $c_sys_read(textOnly(path)),
});
