// What the traps of a proxy may not say about its target. The properties of a handle are not looked at.

/** The descriptor, if it can bind a trap. Looking at an ordinary object cannot be seen, so that is mostly left out. */
function bindingDescriptor(target, key, isForValue) {
  if (isExotic(target)) return isProxy(target) ? describe(target, key) : undefined;
  const flags = $c_dyn_flags(target, key);
  if (hasMarks && isForValue && isExport(target, key, flags)) return;
  const binds = isForValue
    ? flags & PERMANENT && flags & (READ_ONLY | ACCESSOR)
    : flags & PERMANENT || $state(target) & CLOSED;
  if (flags < 0 ? hasLastIndex(target, key) : binds && !isRemote(target)) return describe(target, key);
}
/** The target of a view of BigInts does not have the elements. */
const mayHaveMore = target => isExtensible(target) || (isBigView(target) && !isProxy(target));
/** Whether a property that is `own` could be defined as `d`. */
function isCompatible(d, own, mayGrow) {
  if (!own || own.configurable) return !!own || mayGrow;
  if (d.configurable || d.enumerable === !own.enumerable || (isAccessor(own) ? isData(d) : isAccessor(d))) return false;
  if (isAccessor(own)) return (!$hasOwn(d, "get") || d.get === own.get) && (!$hasOwn(d, "set") || d.set === own.set);
  return own.writable || (!d.writable && (!$hasOwn(d, "value") || Object.is(d.value, own.value)));
}
function checkedDescriptor(target, key, result) {
  "use shared";
  if (result !== undefined && !$is(result, "object"))
    throwTypeError("result of 'getOwnPropertyDescriptor' call should either be an Object or undefined");
  if (isRemote(target)) return result && completed(toDescriptor(result));
  const own = describe(target, key);
  if (!result) {
    if (own && !own.configurable)
      throwTypeError("When the result of 'getOwnPropertyDescriptor' is undefined the target must be configurable");
    if (own && !isExtensible(target))
      throwTypeError("When 'getOwnPropertyDescriptor' returns undefined, the 'target' of a Proxy should be extensible");
    return;
  }
  const [mayGrow, d] = [mayHaveMore(target), completed(toDescriptor(result))];
  if (!isCompatible(d, own, mayGrow))
    throwTypeError("Result from 'getOwnPropertyDescriptor' fails the IsCompatiblePropertyDescriptor test");
  if (!d.configurable && (!own || own.configurable))
    throwTypeError(
      "Result from 'getOwnPropertyDescriptor' can't be non-configurable when the 'target' doesn't have it as an own property or if it is a configurable own property on 'target'",
    );
  if (!d.configurable && d.writable === false && own.writable)
    throwTypeError(
      "Result from 'getOwnPropertyDescriptor' can't be non-configurable and non-writable when the target's property is writable",
    );
  return d;
}
function brokenDefinition(target, key, d) {
  "use shared";
  const [own, mayGrow] = [describe(target, key), mayHaveMore(target)];
  const undefinedThere = "even though getOwnPropertyDescriptor of the Proxy's target returned undefined";
  if (!own && !mayGrow) return `returned true ${undefinedThere} and the target is non-extensible`;
  if (!own) return d.configurable === false ? `returned true for a non-configurable field ${undefinedThere}` : "";
  if (!isCompatible(d, own, mayGrow))
    return "did not define a property on its target that is compatible with the trap's input descriptor";
  if (d.configurable === false && own.configurable)
    return "did not define a non-configurable property on its target even though the input descriptor to the trap said it must do so";
  return !own.configurable && own.writable && d.writable === false
    ? "returned true for a non-writable input descriptor when the target's property is non-configurable and writable"
    : "";
}
function defineInProxy(proxy, key, d) {
  "use shared";
  const [handler, target, f] = [proxy.$$handler, objectOnly(proxy.$$target), trapOf(proxy, "defineProperty")];
  if (!f) return defineOwn(target, key, d);
  if (!$call(f, handler, target, key, fromDescriptor(d))) return refusedByTrap("defineProperty", key);
  const broken = isRemote(target) ? "" : brokenDefinition(target, key, d);
  return broken && throwTypeError(`Proxy's 'defineProperty' trap ${broken}`);
}
function storeInProxy(proxy, key, value, receiver) {
  "use shared";
  const [handler, target, f] = [proxy.$$handler, objectOnly(proxy.$$target), trapOf(proxy, "set")];
  if (!f) return setProperty(target, key, value, receiver);
  if (!$call(f, handler, target, key, value, receiver)) return refusedByTrap("set", key);
  return (orThrow(brokenInvariant("set", target, key, value, true)), "");
}
function checkedKeys(target, result) {
  "use shared";
  if (!$is(result, "object")) throwTypeError("Proxy handler's 'ownKeys' method must return an object");
  const keys = [];
  const left = new Set();
  for (let n = 0, count = indexOf(result.length); n < count; n++) {
    const key = result[n];
    if (typeof key !== "string" && typeof key !== "symbol")
      throwTypeError(
        "Proxy handler's 'ownKeys' method must return an array-like object containing only Strings and Symbols",
      );
    if (($push(keys, key), $call(SET_ADD, left, key), left.size === n))
      throwTypeError("Proxy handler's 'ownKeys' trap result must not contain any duplicate names");
  }
  if (isRemote(target)) return keys;
  const [mayGrow, permanent, others] = [mayHaveMore(target), [], []];
  for (const key of listOnly(ownKeys(target)))
    $push(bindingDescriptor(target, key, false)?.configurable === false ? permanent : others, key);
  for (const list of mayGrow ? [permanent] : [permanent, others])
    for (const key of list)
      if (!left.delete(key))
        throwTypeError(
          `Proxy object's ${list === permanent ? "'target' has the non-configurable" : "non-extensible 'target' has configurable"} property '${textOfKey(key)}' that was not in the result from the 'ownKeys' trap`,
        );
  if (left.size && !mayGrow)
    throwTypeError("Proxy handler's 'ownKeys' method returned a key that was not present in its non-extensible target");
  return keys;
}
