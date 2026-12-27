function $loadFallbacks() {
  return require("./fallbacks");
}
/** Gives an object the members of the engine's that it lacks. Reading one starts the engine. */
function $completeFromEngine(o, key, names) {
  for (const name of names) {
    const set = value =>
      Object.defineProperty(o, name, { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    if (Object.hasOwn(o, name)) continue;
    Object.defineProperty(o, name, {
      get: () => $inEngine(`${key}.${name}`),
      set,
      enumerable: true,
      configurable: true,
    });
  }
  return o;
}
/** A typed array that "$sys" can read, for any view or buffer. Otherwise undefined. */
function $typedArrayOf(x) {
  if (typeof x !== "object" || x === null) return;
  if ($prelude.isHost(x)) return $prelude.isHost((x = $prelude.localBytes(x))) ? undefined : x;
  if ($prelude.sizeOfBuffer(x) !== undefined) return new Uint8Array(x);
  if (!ArrayBuffer.isView(x)) return;
  return $prelude.wordsOf(x) ?? ($prelude.isTypedArray(x) ? x : $prelude.plainViewOf(x));
}
/** For the helpers that copy a module. With an accessor, a member of a built-in is not read until it is used. */
function $describeExport(module, key) {
  const [UNLISTED, ACCESSOR] = [1, 8];
  const flags =
    $isObject(module) && $prelude.isNative(module) && !$prelude.isHost(module) ? $prelude.flagsOf(module, key) : 0;
  if (flags < 0) return;
  if (!(flags & ACCESSOR)) return Object.getOwnPropertyDescriptor(module, key, "as it is held");
  const [get, set] = [() => module[key], value => void (module[key] = value)];
  return { get, set, enumerable: !(flags & UNLISTED), configurable: true };
}

/** A "finally" block that starts with this also runs after a timeout of node:vm, as the destructors of native code do. */
var $evenIfStopped;
