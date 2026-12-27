// The object model of an open program: what static_tier/dynamic.h leaves to the prelude, reflection and proxies.
// A declaration in this directory takes the place of one with the same name in the directory above.

// What `$state` says, as in dynamic.h.
const [FIXED_LENGTH, IRREGULAR, CLOSED, EXOTIC, BUILTIN] = [1, 8, 16, 32, 64];
/** With the last one, an index may be a number. */
const [WITH_UNLISTED, WITH_NAMES, WITH_SYMBOLS, WITH_NUMBERS] = [1, 2, 4, 8];
/** The engine has to hear of a change to it: a built-in, or a class that has a twin there. */
const isWatched = o => ($state(o) & BUILTIN) !== 0;
const isBuiltin = o => isWatched(o) && !$hasOwn(objectOnly(o), "$$twinIn") && !isOnlySealed(o);
const isExotic = o => ($state(o) & EXOTIC) !== 0;
/** The prototype of a built-in that has more members in the engine. */
const REMOTE = Object.create(null);
const isRemote = o => $is(o, "host") || (isBuiltin(o) && $prototypeOf(o) === REMOTE);
const isProxy = o => isExotic(o) && o.$$handler !== undefined;
function propertyKey(x) {
  const key = typeof x === "string" ? x : toKey(x, "string");
  return typeof key === "symbol" ? key : `${key}`;
}
function throwUnsupported(what) {
  "use shared";
  throw new TypeError(`Statically compiled code does not support ${what}`);
}
const quotesSource = () => traceLimit() > 0;
/** It runs none of the program's code. */
function describeValue(x) {
  if (!$is(x, "object")) return typeof x === "string" ? `"${x}"` : String(x);
  if (typeof x === "function" || isExotic(x))
    return typeof x === "function" ? "function" : isProxy(x) ? "ProxyObject" : "Object";
  const C = dataIn(x, "constructor");
  const name = typeof C === "function" ? textOnly($c_dyn_own(C, "name")) : "Object";
  return name === "Object" ? textOnly(dataIn(x, Symbol.toStringTag)) || name : name;
}
function dataIn(o, key) {
  for (; $is(o, "object"); o = $prototypeOf(o)) if ($c_dyn_flags(o, key) >= 0) return $c_dyn_own(o, key);
}
function throwAbout(form, value) {
  "use shared";
  throw errorAbout(textOnly(form), $any(value), "");
}
const uncompiled = () => throwUnsupported("this built-in function");

// The internal methods of the specification. A key is a string or a symbol. A refusal is its message, and success is "".

const READ_ONLY_TEXT = "Attempted to assign to readonly property.";
const CLOSED_TEXT = "Attempting to define property on object that is not extensible.";
const orThrow = refusal => void (refusal && throwTypeError(refusal));
const inEngine = (name, ...args) => engine("reflect", name, ...args);
/** Calls the trap of a proxy, or `otherwise` with the same arguments. */
function trap(proxy, name, otherwise, ...args) {
  "use shared";
  if ($is(proxy, "host")) return inEngine(name, proxy, ...args);
  const [handler, target, f] = [proxy.$$handler, objectOnly(proxy.$$target), trapOf(proxy, name)];
  if (!f) return otherwise(target, ...args);
  const result = $call(f, handler, target, ...args);
  if (name === "getOwnPropertyDescriptor")
    return handler === LONG_WRAPPER ? result : checkedDescriptor(target, args[0], result);
  if (name === "ownKeys") return checkedKeys(target, result);
  return (orThrow(brokenInvariant(name, target, args[0], args[1], result)), result);
}
function trapOf({ $$handler: handler }, name) {
  stopIfLate();
  if (!handler) throwTypeError("Proxy has already been revoked. No more operations are allowed to be performed on it");
  const f = handler[name];
  return f == null || typeof f === "function"
    ? f
    : throwTypeError(`'${name}' property of a Proxy's handler should be callable`);
}
/** What a trap may not say about its target. proxies.js has the rest. */
function brokenInvariant(name, target, key, value, result) {
  "use shared";
  if (name === "get" || (name === "has" ? !result : result && (name === "set" || name === "deleteProperty"))) {
    const d = bindingDescriptor(target, key, name === "get" || name === "set");
    if (!d || (d.configurable && (name === "get" || name === "set" || isExtensible(target)))) return "";
    if (name === "has")
      return `Proxy 'has' must return 'true' for ${d.configurable ? "a non-extensible 'target' object with a configurable property" : "non-configurable properties"}`;
    if (name === "deleteProperty")
      return `Proxy handler's 'deleteProperty' method should return false when the target${d.configurable ? " has property and is not extensible" : "'s property is not configurable"}`;
    if (d.writable === false && !Object.is(d.value, name === "get" ? result : value))
      return name === "get"
        ? "Proxy handler's 'get' result of a non-configurable and non-writable property should be the same value as the target's property"
        : "Proxy handler's 'set' on a non-configurable and non-writable property on 'target' should either return false or be the same value already on the 'target'";
    if (isAccessor(d) && (name === "get" ? !d.get && result !== undefined : !d.set))
      return name === "get"
        ? "Proxy handler's 'get' result of a non-configurable accessor property without a getter should be undefined"
        : "Proxy handler's 'set' method on a non-configurable accessor property without a setter should return false";
  }
  if (name === "isExtensible" && !result === isExtensible(target))
    return `Proxy object's 'isExtensible' trap returned ${!!result} when the target is ${result ? "non-" : ""}extensible. It should have returned ${!result}`;
  if (name === "preventExtensions" && result && isExtensible(target))
    return "Proxy's 'preventExtensions' trap returned true even though its target is extensible. It should have returned false";
  if (name === "getPrototypeOf" && result !== null && !$is(result, "object"))
    return "Proxy handler's 'getPrototypeOf' trap should either return an object or null";
  if (name === "getPrototypeOf" && !isExtensible(target) && result !== prototypeOf(target))
    return "Proxy's 'getPrototypeOf' trap for a non-extensible target should return the same value as the target's prototype";
  if (name === "setPrototypeOf" && result && !isExtensible(target) && key !== prototypeOf(target))
    return "Proxy 'setPrototypeOf' trap returned true when its target is non-extensible and the new prototype value is not the same as the current prototype value. It should have returned false";
  return "";
}
const textOfKey = key => (typeof key === "symbol" ? (key.description ?? "") : key);
const refusedByTrap = (name, key) =>
  `Proxy${name === "set" ? " object" : ""}'s '${name}' trap returned falsy value for property '${textOfKey(key)}'`;

function prototypeOf(o) {
  if (isExotic(o) || isRemote(o))
    return isProxy(o) ? trap(o, "getPrototypeOf", Reflect.getPrototypeOf) : inEngine("getPrototypeOf", o);
  const proto = $prototypeOf(o);
  return proto === Steps.prototype ? Iterator.prototype : proto;
}
function changePrototype(o, proto) {
  "use shared";
  if (proto !== null && !$is(proto, "object")) throwTypeError("Prototype value can only be an object or null");
  if (!$is(o, "object")) return "";
  // The engine stops looking at the first wrapper.
  if (($is(o, "host") && proto !== o) || hasWords(o))
    for (let above = proto; above; above = $prototypeOf(hasWords(above) ? above.$$target : above))
      if (above === o) return "cyclic __proto__ value";
  if (isExotic(o))
    return trap(o, "setPrototypeOf", Reflect.setPrototypeOf, proto)
      ? ""
      : o === proto && $is(o, "host")
        ? "cyclic __proto__ value"
        : "Proxy 'setPrototypeOf' returned false indicating it could not set the prototype value. The operation was expected to succeed";
  if ($prototypeOf(o) === proto)
    return (
      unfinishedReparentings &&
        tellPrototype(o, proto, exposedIds.has(o) && (isCopiedKind(o) || mayHaveOldCopy(o)), false),
      ""
    );
  if (o === Object.prototype) return "Cannot set prototype of immutable prototype object";
  if (isWatched(o) && isSealedHolder(o))
    throwTypeError("Cannot change the prototype of a built-in in a sealed program");
  if ($state(o) & CLOSED) return READ_ONLY_TEXT;
  for (let above = proto; above; above = $prototypeOf(hasWords(above) ? above.$$target : above))
    if (above === o || ($is(above, "host") && engine("inherits", above, o))) return "cyclic __proto__ value";
  if (__mentions.stack && o.$$frames && holderOfStack(proto) !== Error.prototype) ownStack(o);
  (keepSteps(o), keepTimer(o));
  keepKind(o, proto);
  if (__inParts && ($hasOwn(o, "$$makeReal") || $hasOwn(o, "$$isCopied")) && !$hasOwn(o, "$$firstPrototype"))
    o.$$firstPrototype = $prototypeOf(o);
  if (isWatched(o) && !$hasOwn(o, "$$interface") && !$hasOwn(o, "$$mirrored") && !$hasOwn(o, "$$pair"))
    tellEngine("reparent", o, proto);
  else if (isWatched(o)) reparentVersion(o, proto);
  if (engineLeads) reparentWithEngine(o, proto);
  else if (!isRemote(o)) $c_dyn_set_prototype(o, proto);
  return "";
}
/** The loop goes on calling these. */
function keepTimer(o) {
  if (!(o instanceof Timer) || !$hasOwn(o, "$$timerState")) return;
  [o.$$start, o.$$fire, o.$$stop, o.$$cancel, o.$$hold] = [o.$$start, o.$$fire, o.$$stop, o.$$cancel, o.$$hold];
  [o.$$change, o.$$moveToEngine, o.$$noteMove, o.$$send] = [o.$$change, o.$$moveToEngine, o.$$noteMove, o.$$send];
}
/** Only a dynamic object has a state, and the build may have closed one with a fixed layout. */
const isExtensible = o =>
  isExotic(o) ? !!trap(o, "isExtensible", Reflect.isExtensible) : !($state($mayBeFrozen(o) ? $any(o) : o) & CLOSED);
const preventExtensions = o =>
  isExotic(o) ? !!trap(o, "preventExtensions", Reflect.preventExtensions) : ($c_dyn_close(o, 0), true);
const hasLastIndex = (o, key) => key === "lastIndex" && $is(o, "object") && $hasOwn(o, "$$pattern");
const settleMember = (o, key) => {};
const originalToCopy = (o, key) => {};
function describe(subject, name) {
  "use shared";
  const [o, key] = [toObject(subject), propertyKey(name)];
  if (isExotic(o)) {
    const found = trap(o, "getOwnPropertyDescriptor", describe, key);
    return $is(o, "host") && found ? completed(toDescriptor(found)) : found;
  }
  settleMember(o, key);
  const original = originalToCopy(o, key);
  if (original) return describe(original, key);
  if (key === "stack") ownStack(o);
  if (hasLastIndex(o, key))
    return { value: o.$$lastIndex, writable: !hasFixedIndex(o), enumerable: false, configurable: false };
  const flags = $c_dyn_flags(o, key);
  const value = $c_dyn_own(o, key);
  if (
    flags < 0
      ? isRemote(o) && mayBeRemote(o, key)
      : flags & ACCESSOR && isBuiltin(o) && value[0]?.$$isStub && !isLazyMember(value[0])
  ) {
    const found = inEngine("getOwnPropertyDescriptor", o, key);
    // A module's own symbol is another one in the engine than in the build, and a key that is listed needs a descriptor.
    if (!found && flags >= 0 && typeof key === "symbol")
      return { value: undefined, writable: true, enumerable: !(flags & UNLISTED), configurable: true };
    return found && completed(toDescriptor(found));
  }
  if (flags < 0) return;
  if (hasMarks && isExport(o, key, flags)) {
    const own = describeExport(o, key, settledExport(o, key, flags));
    if (own) return own;
  }
  const [enumerable, configurable] = [!(flags & UNLISTED), !(flags & PERMANENT)];
  return flags & ACCESSOR
    ? { get: value[0], set: value[1], enumerable, configurable }
    : { value, writable: !(flags & READ_ONLY), enumerable, configurable };
}
const settledExport = (o, key, flags) => flags;
function describeExport(o, key, flags) {
  "use shared";
  return exportOf(objectOnly(o), propertyKey(key), !!(flags & ACCESSOR));
}
const isAccessor = d => $hasOwn(d, "get") || $hasOwn(d, "set");
const isData = d => $hasOwn(d, "value") || $hasOwn(d, "writable");
const completed = d =>
  isAccessor(d)
    ? { get: d.get, set: d.set, enumerable: !!d.enumerable, configurable: !!d.configurable }
    : { value: d.value, writable: !!d.writable, enumerable: !!d.enumerable, configurable: !!d.configurable };
const fieldsOfDescriptor = d => d;
function toDescriptor(descriptor) {
  "use visible";
  "use shared";
  if (!$is(descriptor, "object")) return throwTypeError("Property description must be an object.");
  const given = fieldsOfDescriptor(descriptor);
  const d = $create(null);
  if ("enumerable" in given) d.enumerable = !!given.enumerable;
  if ("configurable" in given) d.configurable = !!given.configurable;
  if ("value" in given) d.value = given.value;
  if ("writable" in given) d.writable = !!given.writable;
  if ("get" in given && (d.get = given.get) !== undefined && typeof d.get !== "function")
    throwTypeError("Getter must be a function.");
  if ("set" in given && (d.set = given.set) !== undefined && typeof d.set !== "function")
    throwTypeError("Setter must be a function.");
  if (isAccessor(d) && isData(d))
    throwTypeError(
      `Invalid property.  '${"value" in d ? "value" : "writable"}' present on property with getter or setter.`,
    );
  return d;
}
function fromDescriptor(d) {
  "use shared";
  const out = {};
  for (const name of ["value", "writable", "get", "set", "enumerable", "configurable"])
    if ($hasOwn(d, name)) $define(out, name, d[name]);
  return out;
}
const isArrayIndex = key => typeof key === "string" && `${key >>> 0}` === key && key !== "4294967295";
const isTypedIndex = (o, key) => $is(o, "typed") && typeof key === "string" && (`${+key}` === key || key === "-0");
const flagFrom = (given, old, bit) => (given === undefined ? old & bit : given ? 0 : bit);
function defineOwn(o, key, d) {
  "use shared";
  if ($is(o, "host") || isLent(o, key))
    return inEngine("defineProperty", o, key, fromDescriptor(d)) ? "" : refusedByTrap("defineProperty", key);
  if (isExotic(o)) return defineInProxy(o, key, d);
  if (hasLastIndex(o, key)) return defineLastIndex(o, d);
  settleMember(o, key);
  const isLength = $is(o, "array") && key === "length" && $hasOwn(d, "value");
  if (isLength) d.value = convertedLength(d.value);
  const isUnreadStack = key === "stack" && !($state(o) & CLOSED) && lacksStack(o);
  if (isUnreadStack && !$hasOwn(d, "value") && !isAccessor(d)) captureStack(o);
  const old = isUnreadStack ? UNLISTED : $c_dyn_flags(o, key);
  const was = $c_dyn_own(o, key);
  if (isTypedIndex(o, key)) {
    if (old < 0) return `Attempting to store out-of-bounds property on a typed array at index: ${key}`;
    const what = isAccessor(d)
      ? "accessor"
      : d.configurable === false
        ? "non-configurable"
        : d.enumerable === false
          ? "non-enumerable"
          : d.writable === false && "non-writable";
    return what
      ? `Attempting to store ${what} property on a typed array at index: ${key}`
      : ($hasOwn(d, "value") && (o[key] = d.value), "");
  }
  if (old < 0) {
    if ($is(o, "array") && $state(o) & FIXED_LENGTH && isArrayIndex(key) && key >= $c_dyn_length(o))
      return "Attempting to define numeric property on array with non-writable length property.";
    if ($state(o) & CLOSED) return CLOSED_TEXT;
  } else if (old & PERMANENT) {
    if (hasMarks && isExport(o, key, old)) {
      const own = describeExport(o, key, old);
      if (own) return refusedExport(d, own.value);
    }
    const refusal = old & ACCESSOR ? refusedChange(old, d, undefined, was[0], was[1]) : refusedChange(old, d, was);
    if (refusal) return refusal;
  }
  const wasAccessor = old >= 0 && old & ACCESSOR;
  // Most getters of the process stand for data, which a change of attributes keeps.
  if (wasAccessor && was[0] && isData(d) && !$hasOwn(d, "value") && o.$$path === '["process"]')
    d.value = $call(was[0], o);
  if (isWatched(o) && !(old >= 0 && $hasOwn(d, "value") && d.value === was && !$hasOwn(o, "$$ownProperties")))
    changeBuiltin(o, key, d, wasAccessor ? undefined : was);
  if (isLent(o, key)) return "";
  if (isWatched(o) && (wasAccessor || $hasOwn(d, "get")) && isBuiltin(o)) {
    keepFirstGetter(o, key, wasAccessor && was[0]);
    if (key === "self" && !wasAccessor) o.$$keepsSelfSetter = was === o;
  }
  const flags =
    flagFrom(d.enumerable, old, UNLISTED) |
    flagFrom(d.configurable, old, PERMANENT) |
    flagFrom(d.writable, wasAccessor ? READ_ONLY : old, READ_ONLY);
  if (isLength)
    return ($c_dyn_put(o, key, d.value, flags), $c_dyn_length(o) === d.value ? "" : "Unable to delete property.");
  if (isAccessor(d) || (wasAccessor && !isData(d)))
    $c_dyn_put_accessor(
      o,
      key,
      $hasOwn(d, "get") ? d.get : wasAccessor && was[0],
      $hasOwn(d, "set") ? d.set : wasAccessor && was[1],
      flags,
    );
  else $c_dyn_put(o, key, $hasOwn(d, "value") ? d.value : wasAccessor ? undefined : was, flags);
  return "";
}
function justValue(value) {
  const d = $create(null);
  return ((d.value = value), d);
}
const plainly = value => ({ value, writable: true, enumerable: true, configurable: true });
/** Whether it is a proxy that leaves its properties to its target to describe and to define, and no code would see us ask. */
function passesDefinitions({ $$handler: handler }) {
  if (!$is(handler, "object")) return false;
  for (let o = handler; o; o = $prototypeOf(o)) if (isExotic(o)) return false;
  return !("getOwnPropertyDescriptor" in handler || "defineProperty" in handler);
}
function keepFirstGetter(o, key, get) {
  "use shared";
  if (!$hasOwn(o, "$$firstGetters")) o.$$firstGetters = $create(null);
  o.$$firstGetters[key] ??= get || false;
}
/** Whether the program has defined the getter of a built-in. Bun's "self" would keep its setter, until it gets a value. */
const hasGivenGetter = (o, key) =>
  !(key === "self" && $hasOwn(o, "$$keepsSelfSetter") && o.$$keepsSelfSetter) &&
  $hasOwn(o, "$$firstGetters") &&
  key in o.$$firstGetters &&
  o.$$firstGetters[key] !== $c_dyn_own(o, key)[0];
/** Whether a variable that only the engine has is an accessor, or cannot be written. */
function isGuardedGlobal(o, key) {
  "use shared";
  if (!engineLeads || !isRemote(o) || o.$$path !== '["globalThis"]') return false;
  const d = describe(o, key);
  return !!d && !d.writable;
}
/** Against the specification, the engine lets the heir of a string's wrapper shadow a character. */
const isCharacterOf = (o, key) =>
  $hasOwn(o, "$$primitive") && isArrayIndex(key) && +textOnly(key) < textOnly(o.$$primitive).length;
function setProperty(start, key, value, receiver) {
  "use shared";
  for (let o = start; o && o !== REMOTE; o = $prototypeOf(o)) {
    if ($is(o, "host") || isLent(o, key)) return inEngine("set", o, key, value, receiver) ? "" : READ_ONLY_TEXT;
    if (isExotic(o)) {
      if (o === start || start !== receiver || !isCharacterOf(o, key)) return storeInProxy(o, key, value, receiver);
      o = objectOnly(o.$$target);
      continue;
    }
    if (hasLastIndex(o, key)) {
      if (hasFixedIndex(o)) return READ_ONLY_TEXT;
      break;
    }
    if (o === receiver && isTypedIndex(o, key)) return ($c_dyn_put(o, key, +value, 0), "");
    const flags = $c_dyn_flags(o, key);
    if (flags < 0 && isTypedIndex(o, key)) return "";
    if (flags < 0 && o === receiver && isGuardedGlobal(o, key))
      return inEngine("set", o, key, value, o) ? "" : READ_ONLY_TEXT;
    if (flags < 0) continue;
    if (flags & READ_ONLY) {
      if (o !== start && start === receiver && isCharacterOf(o, key)) continue;
      return key === "length" && $is(start, "array") ? "Array length is not writable" : READ_ONLY_TEXT;
    }
    if (!(flags & ACCESSOR)) break;
    const set = $c_dyn_own(o, key)[1];
    // Such a getter stands for data that the build cannot know.
    if (!set && o === receiver && (isRemote(o) || o.$$path === '["process"]') && !hasGivenGetter(o, key))
      return defineOwn(o, key, plainly(value));
    if (isWatched(receiver)) $c_dyn_changes_builtin();
    return set ? ($call(set, receiver, value), "") : READ_ONLY_TEXT;
  }
  if (!$is(receiver, "object")) return READ_ONLY_TEXT;
  const holder =
    isExotic(receiver) && key !== "stack" && passesDefinitions(receiver) ? objectOnly(receiver.$$target) : receiver;
  if (!$state(holder) && !$is(holder, "indexed") && key !== "lastIndex" && $c_dyn_flags(holder, key) <= 0)
    return ($define(holder, key, value), "");
  const old =
    isExotic(receiver) && !$is(receiver, "host")
      ? trap(receiver, "getOwnPropertyDescriptor", describe, key)
      : ($is(receiver, "host") || $c_dyn_flags(receiver, key) >= 0 || hasLastIndex(receiver, key)) &&
        describe(receiver, key);

  if (old) return old.writable === true ? defineOwn(receiver, key, justValue(value)) : READ_ONLY_TEXT;
  const refusal = defineOwn(receiver, key, plainly(value));
  return refusal && !isExotic(receiver) && isArrayIndex(key) ? READ_ONLY_TEXT : refusal;
}
function deleteProperty(o, key) {
  "use shared";
  if ($is(o, "host") && key !== lastHostKey) noteDeletion(o.$$id | 0, key);
  if (isExotic(o)) return !!trap(o, "deleteProperty", Reflect.deleteProperty, key);
  const flags = $c_dyn_flags(o, key);
  if (isWatched(o) && (flags < 0 ? isRemote(o) : !(flags & PERMANENT)))
    changeBuiltin(o, key, undefined, flags & ACCESSOR ? undefined : $c_dyn_own(o, key));
  return !hasLastIndex(o, key) && $c_dyn_remove(o, key);
}
/** The engine's has an accessor there too, at least until that is used. */
const reparentVersion = (o, proto) => {};
const isLazyMember = getter => !engineLeads && getter.$$isLazy;
function needRoomForIndices(o) {
  "use shared";
  "use rare";
  "use sparse";
  if (!$is(o, "indexed") || $isSparse(o)) return;
  let count = 0;
  for (let i = 0; i < o.length; i++) if ($present(o, i)) count++;
  needRoomToGrow(48 * count);
}
/** See packKeys in bridge.h. */
function remoteKeys(o, mode) {
  "use shared";
  const packed = objectOnly(engine("keysOf", o, mode & ~WITH_NUMBERS));
  const [out, count] = [[], lengthOfList(packed)];
  if (count > 2 ** 27) throw newStackOverflow();
  for (let i = 0, index = 0; i < count; i++) {
    const key = packed[i];
    if (typeof key !== "number") {
      $push(out, key);
      continue;
    }
    if (-key > 4096 + out.length) (needRoomToCopy(-key, true), $reserve(out, (out.length - key + count - i) | 0));
    for (const end = key < 0 ? index - key : (index = key) + 1; index < end; index++)
      (needRoomForNext(out.length), $push(out, mode & WITH_NUMBERS ? index : `${index}`));
  }
  return out;
}
function listKeys(subject, mode) {
  "use shared";
  const o = toObject(subject);
  if (isRemote(o)) return remoteKeys(o, mode);
  if (!isExotic(o)) {
    if (mode & WITH_UNLISTED && (__mentions.listsHidden || __mentions.showsHidden)) ownStack(o);
    if ($is(o, "indexed") && mode & WITH_NAMES && o.length > HUGE / 8) needRoomForIndices(o);
    const keys = $c_dyn_keys(o, mode);
    if (mode & WITH_UNLISTED && mode & WITH_NAMES && hasLastIndex(o, "lastIndex")) {
      let at = 0;
      while (isArrayIndex(keys[at])) at++;
      insertAt(keys, at, ["lastIndex"]);
    }
    return keys;
  }
  // To check the answer of a trap would take several times the room of the keys.
  if (o.$$handler === LONG_WRAPPER) return listKeys(withListedCharacters(o.$$target), mode);
  const out = [];
  for (const key of listOnly(trap(o, "ownKeys", ownKeys)))
    if (mode & (typeof key === "string" ? WITH_NAMES : WITH_SYMBOLS) && (mode & WITH_UNLISTED || isListed(o, key)))
      $push(out, key);
  return out;
}
const listOnly = x => ($is(x, "array") ? x : badReceiver());
const isListed = (o, key) =>
  isExotic(o) || isRemote(o) ? !!describe(o, key)?.enumerable : !($c_dyn_flags(o, key) & UNLISTED);

const isListedKey = (o, key) => isListed(o, key);
const noteAbsent = (o, key) => {};
/**
 * The engine is not told of the methods and accessors that a program adds to Object.prototype, which its objects inherit all the same.
 * Other values stay out, since the library could take them for options.
 */
function lacksAddition(o, key) {
  "use shared";
  const flags = $is(o, "host") ? $c_dyn_flags(Object.prototype, key) : -1;
  if (flags < 0 || (!(flags & ACCESSOR) && typeof $c_dyn_own(Object.prototype, key) !== "function")) return false;
  return !!engine("lacksAddition", o, key);
}
/** In the order of dynamic.h. */
const HOOKS = [
  function get(o, key, receiver) {
    if (o === REMOTE)
      return isBuiltin(receiver) && mayBeRemote(receiver, key)
        ? engine("get", receiver, key)
        : (noteAbsent(receiver, key), $c_dyn_get_for(Object.prototype, key, receiver));
    if (o.$$handler === LONG_WRAPPER)
      return characterOfHuge(o, key) || $c_dyn_get_for(withCharacters(o.$$target, key), key, receiver);
    const value = o === receiver && $is(o, "host") ? getInEngine(o, key) : trap(o, "get", Reflect.get, key, receiver);
    return hasAddedKeys && value === undefined && lacksAddition(o, key)
      ? $c_dyn_get_for(Object.prototype, key, receiver)
      : value;
  },
  function set(o, key, value, defines) {
    if (!defines && $is(o, "host") && writesAtOnce(o, key, value)) return;
    if (!defines && isBusyGlobal(o, key) && !$c_dyn_flags(objectOnly(o), key))
      return void $c_dyn_put(objectOnly(o), key, value, 0);
    if (!defines && o === Error && amendsSetting(key, value)) return;
    // Sloppy code is not told of a refusal.
    if (defines === null) return void setProperty(toObject(o), key, value, o);
    if (!defines && $is(o, "host")) engine("set", o, key, value);
    else orThrow(defines ? defineOwn(o, key, plainly(value)) : setProperty(toObject(o), key, value, o));
  },
  function has(o, key, own, start) {
    if (o === REMOTE) noteAbsent(start, key);
    if (o === REMOTE)
      return key in Object.prototype || (isBuiltin(start) && mayBeRemote(start, key) && !!engine("has", start, key));
    return !!(own ? describe(o, key) : trap(o, "has", Reflect.has, key) || (hasAddedKeys && lacksAddition(o, key)));
  },
  (o, key) => void (deleteProperty(toObject(o), key) || throwPermanent()),
  propertyKey,
  (what, f) =>
    what === 2 ? throwTooLong() : what ? throwAbout("\0 is not a constructor" + QUOTES_CALLER, f) : throwReadOnly(),
  instanceOf,
  target => {
    const f = engineLeads ? (foreignBehind(target) ?? target) : target;
    return $is(f, "host") ? engine("prototypeBeside", f) : undefined;
  },
];
/** What a `Realm` points at, then what else the runtime may hand out. */
const REALM = [
  ...[Object, Array, String, Number, Boolean, Symbol, BigInt].map(C => C.prototype),
  Function.prototype[Symbol.hasInstance],
  ...FUNCTION_PROTOTYPES,
];

// What open/lower.ts calls

const generalOperator = (op, unary) => (bigintOperators[`${op} ${unary}`] ??= bigintOperator(op, unary));
function instanceOf(o, C) {
  if (!$is(C, "object")) return throwTypeError("Right hand side of instanceof is not an object");
  if ($is(C, "host") || (isBuiltin(C) && $is(o, "host"))) return !!engine("instanceof", o, C);
  const custom = C[Symbol.hasInstance];
  checkClass(C, custom);
  return custom == null || (custom.$$isStub && !$is(o, "object")) ? isInstance(o, C) : !!$call(custom, C, o);
}
function isInstance(o, C) {
  "use shared";
  if (typeof C !== "function") return false;
  if ($hasOwn(C, "$$boundTarget")) return instanceOf(o, C.$$boundTarget);
  if (!$is(o, "object")) return false;
  const { prototype } = C;
  if (!$is(prototype, "object")) throwTypeError("instanceof called on an object with an invalid prototype property.");
  const hasTwin = $hasOwn(prototype, "$$twinAt");
  for (; o; o = $prototypeOf(o)) {
    if (hasTwin && ($is(o, "host") || (isBuiltin(o) && isOfStream(o))))
      return !!forward(Object.prototype.isPrototypeOf, prototype, o);
    if (isExotic(o) || isRemote(o))
      return inheritsOnlyObject(o)
        ? prototype === Object.prototype
        : (o = prototypeOf(o)) === prototype || isInstance(o, C);
    if ($prototypeOf(o) === prototype) return true;
  }
  return false;
}
const inheritsOnlyObject = o => false;
const isOfStream = builtin => isRemote(builtin) || "pipe" in builtin;
/** `new` on a built-in that makes its own result. */
function constructed(result, callee, target) {
  "use shared";
  const made = typeof result === "symbol" || typeof result === "bigint" ? throwNoConstructor() : toObject(result);
  const proto = target !== callee && target.prototype;
  if (target !== callee && $prototypeOf(objectOnly(callee)) !== Error) leaveOutFrames(made, target);
  if (!$is(proto, "object")) return made;
  return callee === Object ? $create(proto) : (changePrototype(made, proto), made);
}
const refuseSymbol = x => typeof x === "symbol" && throwTypeError("Cannot convert a symbol to a string");
function prototypeToExtend(parent) {
  "use shared";
  if (parent === null) return null;
  if (!$c_dyn_is_constructor(parent)) throwTypeError("The superclass is not a constructor.");
  const { prototype } = parent;
  return prototype === null || $is(prototype, "object")
    ? prototype
    : throwTypeError("The value of the superclass's prototype property is not an object or null.");
}
function linkClass(C, prototype, parent) {
  "use shared";
  if (parent) $c_dyn_set_prototype(C, parent);
  $c_dyn_put(C, "prototype", prototype, UNLISTED | READ_ONLY | PERMANENT);
  $c_dyn_put(prototype, "constructor", C, UNLISTED);
}
/** Inference takes it for a symbol, and the runtime for the key of an internal slot. */
const newPrivateName = () => $c_symbol_hide(newSymbol(undefined, ""));
const deleteQuietly = (o, key) => deleteProperty(toObject(o), propertyKey(key));
const deleteStrictly = (o, key) => delete o[key];
const storeStrictly = (o, key, value) => void (o[key] = value);
const addCallee = (list, f) => $c_dyn_put(objectOnly(list), "callee", f, UNLISTED);
const staticKey = key =>
  key === "prototype" ? throwTypeError("Attempting to change configurable attribute of unconfigurable property.") : key;
const hasPrivateField = (o, key) => $hasOwn(o, key);
function nameFunction(f, key, prefix) {
  "use shared";
  const name = typeof key !== "symbol" ? key : key.description === undefined ? "" : `[${key.description}]`;
  if ($c_dyn_flags(f, "name") & READ_ONLY) $c_dyn_put(f, "name", prefix + name, UNLISTED | READ_ONLY);
}
const setLiteralPrototype = (o, proto) =>
  void ((proto === null || $is(proto, "object")) && $c_dyn_set_prototype(o, proto));
const storeQuietlyFor = (o, key, value, receiver) => setProperty(objectOnly(o), propertyKey(key), value, receiver);
const storeFor = (o, key, value, receiver) => orThrow(storeQuietlyFor(o, key, value, receiver));
function spread(to, from) {
  "use shared";
  if (!$c_dyn_spread(to, from)) copyExcept(to, from, undefined);
}
function copyExcept(to, source, except) {
  "use shared";
  if (!source) return;
  if (isLongAndFull(source) && !mayNameElement(except)) return copyByIndex(to, source, true);
  const from = toObject(source);
  keys: for (const key of keysToCopy(from, WITH_NAMES | WITH_SYMBOLS | WITH_NUMBERS)) {
    if (except)
      for (const other of except)
        if ((typeof other === "string" ? other : propertyKey(other)) === spelled(key)) continue keys;
    if (isStillOwn(from, key)) $define(to, key, from[key]);
  }
}
/** Whether it is long, and its listed keys are all of its indices. Those would take far more memory than it does. */
const isLongAndFull = x =>
  typeof x === "string" ? x.length > 1024 : $is(x, "array") && x.length > 1024 && isFullList(x);
function isFullList(list) {
  "use shared";
  "use sparse";
  if (!isOrdinaryData(list) || $isSparse(list)) return false;
  for (let i = 0; i < list.length; i++) if (!$present(list, i)) return false;
  return !$c_dyn_added_keys(list).length;
}
function mayNameElement(keys) {
  if (keys) for (const key of keys) if (typeof key !== "string" || isArrayIndex(key)) return true;
  return false;
}
function copyByIndex(to, from, defines) {
  "use shared";
  "use rare";
  const length = numberOnly(from.length) | 0;
  if (length > HUGE / 8) needRoomToGrow(($is(to, "indexed") ? 24 : 72) * length);
  for (let i = 0; i < length; i++)
    if (defines) $define(to, i, from[i]);
    else if (typeof from === "string" || isStillOwn(objectOnly(from), i)) to[i] = from[i];
}
const spelled = key => (typeof key === "number" ? `${key}` : key);
function keysToCopy(o, mode, isList) {
  const keys = listOnly(listKeys(o, isProxy(o) ? mode | WITH_UNLISTED : mode));
  if ($is(o, "indexed") || isExotic(o)) needRoomToCopy(keys.length, isList);
  return keys;
}
const isStillOwn = (o, key) => isRemote(o) || isListed(o, key);
/** Asking about each key of each object of the engine would double the requests of a loop. */
let lastShrunkHost = 0;
/** A loop does not come back to it. */
let lastHostKey = "";
/** The first few keys that it has lost. */
const lostHostKeys = [];
function noteDeletion(id, key) {
  "use shared";
  if (id !== lastShrunkHost) ((lastShrunkHost = id), $truncate(lostHostKeys, 0));
  if (lostHostKeys.length < 8) $push(lostHostKeys, key);
}
function mayHaveLost(key) {
  for (let n = 0; n < lostHostKeys.length; n++) if (lostHostKeys[n] === key) return true;
  return false;
}
function isStillInExotic(o, key) {
  "use shared";
  "use rare";
  if ($is(o, "host"))
    return (
      (lastHostKey = textOnly(key)),
      !lastShrunkHost || o.$$id !== lastShrunkHost || !mayHaveLost(key) || key in o
    );
  const [handler, target] = [o.$$handler, objectOnly(o.$$target)];
  if (
    $is(handler, "plain") &&
    !$state(target) &&
    $prototypeOf(handler) === Object.prototype &&
    !$hasOwn(handler, "getOwnPropertyDescriptor") &&
    !$hasOwn(handler, "getPrototypeOf")
  )
    return isStillInherited(target, key);
  const d = trap(o, "getOwnPropertyDescriptor", describe, key);
  return d ? !!d.enumerable : isStillInherited(prototypeOf(o), key);
}
const isStillListed = (o, key) =>
  isExotic(o)
    ? isStillInExotic(o, key)
    : isRemote(o) || !$is(o, "object") || $hasOwn(o, key) || isStillInherited(o, key);
function isStillInherited(start, key) {
  "use shared";
  for (let o = start; o; o = $prototypeOf(o))
    if (isRemote(o)) return true;
    else if (isExotic(o)) return isStillInExotic(o, key);
    else if ($hasOwn(o, key)) return !($c_dyn_flags(o, key) & UNLISTED);
  return false;
}
function keysOf(subject, inherited) {
  "use shared";
  if (inherited && subject == null) return [];
  const o = toObject(subject);
  if (inherited && $state(o) & (EXOTIC | BUILTIN)) {
    if (lastShrunkHost && $is(o, "host") && o.$$id === lastShrunkHost) lastShrunkHost = 0;
    if (isRemote(o)) return remoteKeys(o, 0);
    if (isExotic(o))
      return typeof subject === "string" ? keysOf(withListedCharacters(o.$$target), true) : keysOfProxy(o);
  }
  const keys = listOnly(listKeys(o, WITH_NAMES));
  if (!inherited || !$c_dyn_inherits_keys(o)) return keys;
  for (const key of keysOf(prototypeOf(o), true)) if (!$hasOwn(o, key) && !isTypedIndex(o, key)) $push(keys, key);
  return keys;
}
/** Also those that are not listed: a loop asks about each when it gets there. */
function keysOfProxy(o) {
  "use shared";
  const keys = keysToCopy(o, WITH_NAMES, true);
  const above = keysOf(prototypeOf(o), true);
  const count = keys.length;
  if (count > 8 && above.length > 8) {
    const own = new Set();
    for (const key of keys) own.add(key);
    for (const key of above) if (!own.has(key)) $push(keys, key);
  } else
    for (const key of above) {
      let at = 0;
      while (at < count && $at(keys, at) !== key) at++;
      if (at === count) $push(keys, key);
    }
  return keys;
}
const countKeys = (method, o) => (method === KEYS && $is(o, "plain") ? $c_dyn_count_keys(o) : -1);
function firstNames(o) {
  "use shared";
  const first = $is(o, "plain") ? $c_dyn_first_key(o) : undefined;
  return first === undefined ? keysOf(o, true) : $any([first]);
}
const namesOf = (o, inherited) => keysOf(o, inherited);
const ownValue = (o, key) => o[key];
const isOrdinaryData = o => !($state(o) & (EXOTIC | BUILTIN | IRREGULAR));
const plainOwnValue = (o, key) => ($c_dyn_flags(objectOnly(o), key) & (UNLISTED | ACCESSOR) ? undefined : [o[key]]);
const ownNames = o => listKeys(o, WITH_UNLISTED | WITH_NAMES);
const ownSymbols = o => listKeys(o, WITH_UNLISTED | WITH_SYMBOLS);
const ownKeys = o => listKeys(o, WITH_UNLISTED | WITH_NAMES | WITH_SYMBOLS);
const hasOwn = (o, key) =>
  $hasOwn(toObject(o), key) ||
  hasLastIndex(o, key) ||
  hasLazyStack(o, key) ||
  (isBuiltin(o) && isRemote(o) && !!describe(o, key));
const toObject = x => ($is(x, "object") ? x : ($nonnull(x), wrap(x)));
function wrap(x) {
  "use rare";
  "use shared";
  const wrapper = $create($prototypeOf(x));
  wrapper.$$primitive = x;
  if (typeof x !== "string") return wrapper;
  $c_dyn_put(wrapper, "length", x.length, UNLISTED | READ_ONLY | PERMANENT);
  if (x.length <= 16) return withCharacters(wrapper, "0");
  const proxy = newProxy(wrapper, LONG_WRAPPER);
  return ((proxy.$$primitive = x), proxy);
}
/** Or an empty string. Reading one makes no property. */
function characterOfHuge(wrapper, key) {
  "use shared";
  const [text, name] = [textOnly(wrapper.$$primitive), textOnly(key)];
  return text.length > HUGE && `${name >>> 0}` === name ? text.charAt(name >>> 0) : "";
}
/** The wrapper of a long string gets its elements when one is first asked for. A huge one only gets that, unless it is the first. */
function withCharacters(wrapper, key) {
  "use shared";
  const [o, text] = [objectOnly(wrapper), textOnly(wrapper.$$primitive)];
  if (digitValue(textOnly(key).charCodeAt(0)) < 10 && $c_dyn_flags(o, 0) < 0) {
    if (text.length > HUGE && key !== "0") {
      const character = characterOfHuge(o, key);
      return (character && $c_dyn_put(o, key, character, READ_ONLY | PERMANENT), o);
    }
    needRoomToCopy(text.length);
    for (let i = 0; i < text.length; i++) $c_dyn_put(o, i, text.charAt(i), READ_ONLY | PERMANENT);
  }
  return o;
}
/** The same, if their keys may be listed next. */
function withListedCharacters(wrapper) {
  const [o, { length }] = [withCharacters(wrapper, "0"), textOnly(wrapper.$$primitive)];
  return (length > HUGE / 8 && needRoomToGrow(48 * length), o);
}
const isProxyOf = (x, o) => $is(x, "object") && isExotic(x) && x.$$target === o;
/** A trap that is not here goes to the target. So names are read without a hook. HOOKS has the elements, and listKeys the keys. */
const LONG_WRAPPER = {
  __proto__: null,
  set: (o, key, value, self) =>
    !setProperty(withCharacters(o, key), key, value, isProxyOf(self, o) && !(key in o) ? o : self),
  has: (o, key) => !!characterOfHuge(o, key) || key in withCharacters(o, key),
  getOwnPropertyDescriptor: (o, key) => describe(withCharacters(o, key), key),
  defineProperty: (o, key, d) => Reflect.defineProperty(withCharacters(o, key), key, { __proto__: null, ...d }),
  deleteProperty: (o, key) => Reflect.deleteProperty(withCharacters(o, key), key),
  preventExtensions: o => Reflect.preventExtensions(withCharacters(o, "0")),
};

// Object, Reflect, Function and Proxy

const DESCRIPTOR_FIELDS = ["enumerable", "writable", "configurable", "value", "get", "set"];
function defineProperty(o, name, d) {
  "use shared";
  if (!$is(o, "object")) return throwTypeError("Properties can only be defined on Objects.");
  const key = propertyKey(name);
  if (key !== "lastIndex" && $c_dyn_define_plainly(o, key, d, DESCRIPTOR_FIELDS)) return o;
  return (orThrow(defineOwn(o, key, toDescriptor(d))), o);
}
/** For a descriptor of the runtime's, which is to inherit nothing. One without a prototype takes longer to apply. */
function ownFields(d) {
  const above = Object.prototype;
  return "get" in above || "set" in above || "value" in above || "writable" in above ? { __proto__: null, ...d } : d;
}
function defineByOwnFields(o, key, d) {
  "use shared";
  if (key === "lastIndex" || !$c_dyn_define_plainly(o, key, d, DESCRIPTOR_FIELDS))
    orThrow(defineOwn(o, key, toDescriptor(ownFields(d))));
}
function defineProperties(o, descriptors) {
  "use shared";
  if (!$is(o, "object")) return throwTypeError("Properties can only be defined on Objects.");
  if ($c_dyn_define_all(o, descriptors, DESCRIPTOR_FIELDS)) return o;
  const pairs = [];
  const from = toObject(descriptors);
  for (const key of keysToCopy(from, WITH_NAMES | WITH_SYMBOLS))
    if (isStillOwn(from, key)) $push(pairs, [key, toDescriptor(descriptors[key])]);
  for (const [key, d] of pairs) orThrow(defineOwn(o, key, d));
  return o;
}
function restrict(o, flags) {
  "use shared";
  if (!$is(o, "object")) return o;
  if (!isExotic(o) && !$is(o, "typed")) return ($c_dyn_close(o, flags), o);
  if (!preventExtensions(o)) throwTypeError("Unable to prevent extension in Object.preventExtensions");
  for (const key of flags ? ownKeys(o) : []) {
    const found = flags & READ_ONLY ? describe(o, key) : undefined;
    if (flags & READ_ONLY && !found) continue;
    orThrow(
      defineOwn(
        o,
        key,
        found && isData(found)
          ? { __proto__: null, configurable: false, writable: false }
          : { __proto__: null, configurable: false },
      ),
    );
  }
  return o;
}
function isRestricted(o, flags) {
  "use shared";
  if (!$is(o, "object") || ($state(o) & flags) === flags) return true;
  if (isExtensible(o)) return false;
  for (const key of ownKeys(o)) {
    const d = describe(o, key);
    if (d && (d.configurable || (flags & READ_ONLY && d.writable && isData(d)))) return false;
  }
  return true;
}
function accessorAbove(subject, name, kind) {
  for (let o = toObject(subject), key = propertyKey(name), d; o; o = prototypeOf(o))
    if ((d = describe(o, key))) return isAccessor(d) ? d[kind] : undefined;
}
function entriesOf(subject, withKeys) {
  "use shared";
  const known = $c_dyn_entries(subject, +withKeys);
  if (known) return known;
  // Its keys would be in both heaps.
  if (!withKeys && $is(subject, "host")) return listOf(engine("valuesOf", subject));
  const o = toObject(subject);
  // Each takes the place of a key.
  const out = keysToCopy(o, withKeys ? WITH_NAMES : WITH_NAMES | WITH_NUMBERS, true);
  let count = 0;
  for (let i = 0; i < out.length; i++) {
    const key = out[i];
    if (isStillOwn(o, key)) (needRoomForNext(count), (out[count++] = withKeys ? [key, o[key]] : o[key]));
  }
  if (count < out.length) out.length = count;
  return out;
}
__native(Object, function (x) {
  "use factory";
  return x == null ? {} : toObject(x);
});
implement(Object, {
  keys: o => keysOf(o, false),
  values: o => (
    $nonnull(o, "Object.values requires that input parameter not be null or undefined"),
    entriesOf(o, false)
  ),
  entries: o => (
    $nonnull(o, "Object.entries requires that input parameter not be null or undefined"),
    entriesOf(o, true)
  ),
  assign(target, ...sources) {
    $nonnull(target, "Object.assign requires that input parameter not be null or undefined");
    const to = toObject(target);
    for (const source of sources) {
      if (!source || $c_dyn_assign(to, source)) continue;
      if (isLongAndFull(source)) {
        copyByIndex(to, source, false);
        continue;
      }
      const from = toObject(source);
      for (const key of keysToCopy(from, WITH_NAMES | WITH_SYMBOLS | WITH_NUMBERS, $is(to, "indexed")))
        if (isStillOwn(from, key)) to[key] = from[key];
    }
    return to;
  },
  create(proto, descriptors) {
    if (proto !== null && !$is(proto, "object")) throwTypeError("Object prototype may only be an Object or null.");
    // An heir of an instance of the engine is for that one's methods, which may tell it from a wrapper.
    if ($is(proto, "host") && !hasOwn(proto, "constructor"))
      return forward(Object.create, undefined, proto, descriptors);
    return descriptors === undefined ? $create(proto) : defineProperties($create(proto), descriptors);
  },
  getPrototypeOf: o => prototypeOf(o ?? toObject(o)),
  setPrototypeOf: (o, proto) => (
    orThrow(o == null ? "Cannot set prototype of undefined or null" : changePrototype(o, proto)),
    o
  ),
  freeze: o => ($is(o, "host") ? forward(Object.freeze, undefined, o) : restrict(o, READ_ONLY | PERMANENT), o),
  seal: o => (restrict(o, PERMANENT), o),
  preventExtensions: o => (restrict(o, 0), o),
  isFrozen: o => isRestricted(o, READ_ONLY | PERMANENT),
  isSealed: o => isRestricted(o, PERMANENT),
  isExtensible: o => $is(o, "object") && isExtensible(o),
  getOwnPropertyDescriptor: (o, key) => describe(o, key),
  getOwnPropertyNames: o => ownNames(o),
  getOwnPropertySymbols: o => ownSymbols(o),
});
implement(Object.prototype, {
  propertyIsEnumerable(name) {
    const key = propertyKey(name);
    return isListed(toObject(this), key);
  },
  get __proto__() {
    return prototypeOf(this ?? toObject(this));
  },
  toLocaleString() {
    "use visible";
    return this.toString();
  },
  __defineGetter__(key, get) {
    ($nonnull(this), $callable(get, "invalid getter usage"));
    defineByOwnFields(toObject(this), propertyKey(key), { get, enumerable: true, configurable: true });
  },
  __defineSetter__(key, set) {
    ($nonnull(this), $callable(set, "invalid setter usage"));
    defineByOwnFields(toObject(this), propertyKey(key), { set, enumerable: true, configurable: true });
  },
  __lookupGetter__(key) {
    return accessorAbove(this, key, "get");
  },
  __lookupSetter__(key) {
    return accessorAbove(this, key, "set");
  },
});
__native(Object.getOwnPropertyDescriptor(Object.prototype, "__proto__").set, function (proto) {
  $nonnull(this, "Object.prototype.__proto__ called on null or undefined");
  if (proto === null || $is(proto, "object")) orThrow(changePrototype(this, proto));
});
/** Set by system.js. */
let afterConstruction;
function construct(F, args, target) {
  "use shared";
  if (!$c_dyn_is_constructor(F)) throwTypeError("Reflect.construct requires the first argument be a constructor");
  if (target !== F && !$c_dyn_is_constructor(target))
    throwTypeError("Reflect.construct requires the third argument be a constructor if present");
  if (!$is(args, "object")) throwTypeError("Reflect.construct requires the second argument be an object");
  // Only the engine has the prototypes of that realm, for a target without one.
  if (target !== F && engineLeads && isBuiltin(F) && foreignBehind(target))
    return inEngine("construct", F, listOf(args), target);
  const made = $c_dyn_apply(F, undefined, listOf(args), target);
  if (afterConstruction && target !== F) afterConstruction(made, F, target);
  return made;
}
/** As "foreignTargetOf", but also past static proxies. */
function foreignBehind(f) {
  "use shared";
  "use rare";
  while (typeof (f = innermostOf(f)) === "function")
    if (!$is(f, "host")) f = isProxy(f) ? f.$$target : undefined;
    else if (isForeign(f)) return f;
    else if (f === (f = engine("originOf", f))) return;
}
implement(Reflect, {
  construct: (F, args, ...target) => construct(F, args, target.length ? target[0] : F),
  defineProperty: (o, key, d) => !defineOwn(reflected(o, "defineProperty"), propertyKey(key), toDescriptor(d)),
  deleteProperty: (o, key) => deleteProperty(reflected(o, "deleteProperty"), propertyKey(key)),
  get: (o, key, ...self) =>
    hasLastIndex(o, key) ? o.$$lastIndex : $c_dyn_get_for(reflected(o, "get"), key, self.length ? self[0] : o),
  set: (o, key, value, ...self) =>
    !setProperty(reflected(o, "set"), propertyKey(key), value, self.length ? self[0] : o),
  has: (o, key) => key in reflected(o, "has"),
  ownKeys: o => ownKeys(reflected(o, "ownKeys")),
  isExtensible: o => isExtensible(reflected(o, "isExtensible")),
  preventExtensions: o => preventExtensions(reflected(o, "preventExtensions")),
  setPrototypeOf(o, proto) {
    if ((reflected(o, "setPrototypeOf"), proto !== null && !$is(proto, "object")))
      throwTypeError("Reflect.setPrototypeOf requires the second argument be either an object or null");
    return !changePrototype(o, proto);
  },
});
implement(Function.prototype, {
  [Symbol.hasInstance](o) {
    return isInstance(o, this);
  },
  toString() {
    "use shared";
    if (textOfAllFunctions()) return textOfAllFunctions();
    if (typeof this !== "function") return throwTypeError("Type error");
    return (
      $c_dyn_source(this) || textOfNativeFunction(isProxy(this) ? "ProxyObject" : textOnly($c_dyn_own(this, "name")))
    );
  },
});
/** A usual test for plain objects asks for that of Object again and again. */
const textOfNativeFunction = name =>
  name === "Object" ? "function Object() { [native code] }" : `function ${unboundName(name)}() { [native code] }`;
/** The build runs this too. */
function bind(self, ...bound) {
  const target = this;
  if (typeof target !== "function") throwTypeError("|this| is not a function inside Function.prototype.bind");
  if (needsRealBinding(target) && !hasCopied(self, ...bound)) return engine("bind", target, self, ...bound);
  const f = !canConstruct(target)
    ? bound.length
      ? (...args) =>
          bound.length === 1 ? callWith(target, self, bound[0], ...args) : callWith(target, self, ...bound, ...args)
      : (...args) => callWith(target, self, ...args)
    : function callee(...args) {
        "use factory";
        if (new.target)
          return Reflect.construct(target, [...bound, ...args], new.target === callee ? target : new.target);
        if (bound.length === 1) return callWith(target, self, bound[0], ...args);
        return bound.length ? callWith(target, self, ...bound, ...args) : callWith(target, self, ...args);
      };
  return (markBound(f, target, bound.length), f);
}
/** The engine finds the realm of a function past its own bound ones, but not past a wrapper. */
const needsRealBinding = f => false;
__native(needsRealBinding, f => isExotic(f) && engineLeads && mayPassOtherRealm(f));
function mayPassOtherRealm(f) {
  "use shared";
  "use rare";
  while (isProxy(f)) f = f.$$target;
  return $is(f, "host") && $c_host_origin(idOf(f) | 0) !== Origin.MAIN;
}
/** A copy only follows its object if it crosses with each call. */
function hasCopied(...values) {
  "use shared";
  "use rare";
  for (let n = 0; n < values.length; n++) {
    const x = values[n];
    if ($is(x, "object") && !$is(x, "host") && isCopiedKind(x)) return true;
  }
  return false;
}
const canConstruct = f => (f.$$boundTarget ? canConstruct(f.$$boundTarget) : !!f.prototype && !f[Symbol.toStringTag]);
const markBound = (f, target) =>
  Object.defineProperty(
    Object.setPrototypeOf(Object.assign(f, f.prototype && { prototype: undefined }), Object.getPrototypeOf(target)),
    "$$boundTarget",
    { value: target },
  );
__native(canConstruct, f => $c_dyn_is_constructor(f));

__native(markBound, (f, target, count) => {
  "use shared";
  const length = $hasOwn(target, "length") && target.length;
  $c_dyn_put(
    f,
    "length",
    typeof length === "number" && length > count ? Math.trunc(length) - count : 0,
    UNLISTED | READ_ONLY,
  );
  $c_dyn_put(f, "name", `bound ${textOnly(target.name)}`, UNLISTED | READ_ONLY);
  f.$$boundTarget = target;
  const isUsual = $is(target, "host") && !__mentions.vm && !foreignTargetOf(target);
  const proto = isUsual ? Function.prototype : prototypeOf(target);
  if (proto !== Function.prototype) $c_dyn_set_prototype(f, proto);
});

function newProxy(target, handler) {
  "use shared";
  if (!$is(target, "object")) throwTypeError("A Proxy's 'target' should be an Object");
  if (!$is(handler, "object")) throwTypeError("A Proxy's 'handler' should be an Object");
  const proxy =
    typeof target !== "function"
      ? $c_dyn_exotic($create(null), 0)
      : $c_dyn_is_constructor(target)
        ? $c_dyn_exotic(function callee(...args) {
            "use frame";
            "use factory";
            "use rare";
            if (!new.target) return trap(callee, "apply", Reflect.apply, this, args);
            const made = trap(callee, "construct", construct, args, new.target);
            return $is(made, "object")
              ? made
              : throwTypeError("Result from Proxy handler's 'construct' method should be an object");
          }, 0)
        : $c_dyn_exotic(function callee(...args) {
            "use frame";
            "use method";
            "use rare";
            return trap(callee, "apply", Reflect.apply, this, args);
          }, 0);
  proxy.$$target = target;
  proxy.$$handler = handler;
  return proxy;
}
globalThis.Proxy = function Proxy(target, handler) {
  "use factory";
  $runtimeOnly();
  return new.target ? newProxy(target, handler) : throwTypeError("calling Proxy constructor without new is invalid");
};
Proxy.prototype = undefined;
Object.defineProperty(
  Proxy,
  "revocable",
  hidden((target, handler) => {
    $runtimeOnly();
    const proxy = newProxy(target, handler);
    return { proxy, revoke: (0, () => revokeProxy(proxy)) };
  }),
);
/** A pattern would change RegExp.$1. */
function unboundName(name) {
  while (name.startsWith("bound ")) name = name.slice(6);
  return name;
}
