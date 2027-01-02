// The originals of the members of built-ins that the program replaces, for the library to go on with. See static_tier/replaced.h.

/**
 * By key, a list with three values for each holder: that, an object that has the original, and what "useByBuiltins" says.
 * The second is undefined for what the program has added.
 */
const REPLACED_MEMBERS = Object.create(null);
let hasReplacedMembers = false;
/** Built-ins read these for their callers. */
const PROTOCOL_KEYS = ["next", "return", "add", "set", "exec", "flags", Symbol.iterator, Symbol.asyncIterator];
PROTOCOL_KEYS.push(Symbol.match, Symbol.matchAll, Symbol.replace, Symbol.search, Symbol.split);
const COMMON_CLASSES = ["Array", "String", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "Function", "Buffer"];
const ASKED_KEYS = ["has", "keys", "size", "join", "toString", "toLocaleString"];
const CLASSES_WITH_PRIVATE_NAMES = ["Function", "Map", "Set", "WeakMap", "WeakSet", "Object", "Promise", "String"];
const PRIVATE_NAMES =
  " call apply get set has add delete clear forEach size resolve reject charCodeAt keys create defineProperty getPrototypeOf getOwnPropertyDescriptor getOwnPropertyNames getOwnPropertySymbols ";
/**
 * 1 for a protocol. 2 more if none reads it by name for its caller, so that the prelude gets the original whatever it knows of the receiver.
 * 4 more if src/js has it under a private name, or in a "Safe" class.
 */
function useByBuiltins(o, key) {
  const isOf = name => pathOfHolder(o).startsWith(`["${name}",`);
  const isInternal = typeof key === "string" && !ASKED_KEYS.includes(key) && COMMON_CLASSES.some(isOf);
  const hasPrivateName =
    pathOfHolder(o) === '["globalThis"]'
      ? key !== "Date"
      : typeof key === "string" && PRIVATE_NAMES.includes(` ${key} `) && CLASSES_WITH_PRIVATE_NAMES.some(isOf);
  return +PROTOCOL_KEYS.includes(key) + 2 * isInternal + 4 * hasPrivateName;
}
/** Native code calls these too. */
const HOOK_KEYS = ["constructor", "prepareStackTrace", "toJSON", "valueOf"];
/** The library calls their toString by name, and that of others for a conversion. */
const FORMATTING_CLASSES = ["BigInt", "Buffer", "Function", "Number", "Object"];
const PLAIN_GLOBALS =
  " atob btoa decodeURI decodeURIComponent encodeURI encodeURIComponent isFinite isNaN parseFloat parseInt ";
const isCapitalized = name => name >= "A" && name < "[";
/** These two are first found as the prototype of something else. */
const pathOfHolder = o =>
  o === Object.prototype ? '["Object",' : o === Function.prototype ? '["Function",' : textOnly(o.$$path);
function staysForLibrary(o, key) {
  const path = pathOfHolder(o);
  if (path === '["globalThis"]')
    return (
      typeof key === "string" && (isCapitalized(key) ? GLOBAL_NAMES : PLAIN_GLOBALS).includes(` ${textOnly(key)} `)
    );
  // Bun's own code sees a change to a module, to the process or to the console.
  if (!isCapitalized(path.slice(2)) || path.startsWith('["Bun"')) return false;
  if (key === "toString") return FORMATTING_CLASSES.some(name => path.startsWith(`["${name}"`));
  return typeof key === "string" ? !HOOK_KEYS.includes(key) : PROTOCOL_KEYS.includes(key);
}
/** The language reads these for whoever awaits, iterates or copies. */
const LANGUAGE_KEYS = ["then", "next", "return", "throw", "done", "value", "length"];
/**
 * Whether a new member has to be kept from the library, which makes its use 8 more. See "is_added_name".
 * That slows the program's reads of it, so it is only for the names that the library spells, and those like variables of the environment.
 */
function isAddedName(o, key) {
  const { hashesOfNames } = SYSTEM_HOOKS;
  if (!hashesOfNames || o !== Object.prototype || typeof key !== "string" || LANGUAGE_KEYS.includes(key)) return false;
  let hash = 0;
  for (let n = 0; n < key.length; n++) hash = (hash * 61 + key.charCodeAt(n)) % 16777213;
  return key.indexOf("_") > 0 || hashesOfNames().includes(hash.toString(16).padStart(6, "0"));
}
/** Comes before the change. There is no descriptor for a deletion. */
function keepOriginal(o, key, d) {
  "use shared";
  "use rare";
  if (!staysForLibrary(o, key)) return;
  settleMember(o, key);
  const list = listOnly(REPLACED_MEMBERS[key] ?? $any([]));
  const at = positionOfHolder(list, o);
  const [flags, value] = [$c_dyn_flags(o, key), $c_dyn_own(o, key)];
  // Other attributes replace nothing. A shortcut of sealed.h that gives up has to find its method as usual.
  const keepsValue = flags >= 0 && d && !isAccessor(d) && !(flags >= ACCESSOR ? isData(d) : hasValue(d));
  if (keepsValue && isSealedHolder(o)) return;
  if (at >= 0) {
    if (list[at + 1] ? !d || !restoresOriginal(objectOnly(list[at + 1]), key, d) : d) return;
    for (let n = at + 3; n < list.length; n++) list[n - 3] = list[n];
    $truncate(list, list.length - 3);
  } else {
    const original = flags < 0 ? undefined : $create(null);
    if (flags >= ACCESSOR) $c_dyn_put_accessor(objectOnly(original), key, value[0], value[1], flags & ~ACCESSOR);
    else if (typeof value === "function" || (original && o.$$path === '["globalThis"]'))
      $c_dyn_put(objectOnly(original), key, value, flags);
    else if (original) return;
    const isName = !original && isAddedName(o, key);
    ($push(list, o), $push(list, original), $push(list, useByBuiltins(o, key) + 8 * isName));
    REPLACED_MEMBERS[key] = list;
    if (isName) $c_dyn_note_replaced(REPLACED_MEMBERS, objectOnly(o), key);
    if (!original) return;
  }
  hasReplacedMembers = true;
  $c_dyn_note_replaced(REPLACED_MEMBERS, objectOnly(o), key);
}
/** A file of the library loads when it is first used, and some copy members by their descriptors. */
function originalToCopy(o, key) {
  const list = making && isWatched(o) && REPLACED_MEMBERS[key];
  const at = list ? positionOfHolder(listOnly(list), o) : -1;
  if (at >= 0) return list[at + 1];
}
const isPlainForLibrary = iterator =>
  !$hasOwn(iterator, "next") && isPlainSteps(iterator, iterator.$$ownNext) && $c_dyn_is_for_library();
/** With a computed key, the read is for the caller of the built-in. */
function memberForCaller(o, key) {
  "use shared";
  "use visible";
  return $c_dyn_get_for(objectOnly(o), key, o);
}
function positionOfHolder(list, o) {
  let at = list.length - 3;
  while (at >= 0 && list[at] !== o) at -= 3;
  return at;
}
const restoresOriginal = (original, key, d) =>
  $c_dyn_flags(original, key) >= ACCESSOR
    ? $hasOwn(d, "get") && d.get === $c_dyn_own(original, key)[0]
    : $hasOwn(d, "value") && d.value === $c_dyn_own(original, key);
