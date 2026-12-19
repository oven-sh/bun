function $loadFallbacks() {
  return require("./fallbacks");
}
/** Gives an object the members of the engine's that it lacks. Reading one starts the engine. */
function $completeFromEngine(o, key, names) {
  for (const name of names) {
    const set = value =>
      Object.defineProperty(o, name, { value, writable: true, enumerable: true, configurable: true });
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
  return $prelude.wordsOf(x) ?? (x instanceof DataView ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : x);
}
/** For the helper of TypeScript that copies a module. With no descriptor it makes a getter, so that a member of a built-in is not read until it is used. */
function $describeExport(module, key) {
  return $prelude.isNative(module) && !$prelude.isHost(module)
    ? undefined
    : Object.getOwnPropertyDescriptor(module, key);
}
