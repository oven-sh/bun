function isNamed<T>(x: T, name: string): boolean {
  return $asMade(x, (it): boolean => ($kindOf(it) === $Kind.OfLibrary || $kindOf(it) === $Kind.Typed) && $classNameOf(it) === name);
}

function isOf<T>(x: T, kind: $Kind): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === kind);
}

function isCalled<T>(x: T, word: string): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Function && $kindAndNameOfMade(it).split(" ")[0].includes(word));
}

export function isRegExp<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.OfLibrary && "$pattern" in it);
}

export function isPromise<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $isPromise(it));
}

export function isUint8Array<T>(x: T): boolean {
  return isNamed(x, "Uint8Array") || isNamed(x, "Buffer");
}

export function isArrayBufferView<T>(x: T): boolean {
  return isOf(x, $Kind.Typed) || isNamed(x, "DataView");
}

export function isProxy<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $hasMember(it, "$traps"));
}

function isTagged<T>(x: T, tags: string): boolean {
  return $asMade(x, (it): boolean => $hasMember(it, "$next") && $kindOf(it) !== $Kind.Instance && tags.includes($$tagOf(it)));
}

export function isGeneratorObject<T>(x: T): boolean {
  return isTagged(x, "[object Generator]") || $asMade(x, (it): boolean => $kindOf(it) === $Kind.OfLibrary && $$tagOf(it) === "[object AsyncGenerator]");
}

export function isMapIterator<T>(x: T): boolean {
  return isTagged(x, "[object Map Iterator]");
}

export function isSetIterator<T>(x: T): boolean {
  return isTagged(x, "[object Set Iterator]");
}

export function isEventTarget<T>(x: T): boolean {
  return $mentions("EventTarget") || $mentions("AbortSignal") || $mentions("AbortController") ? x instanceof EventTarget : false;
}

function wraps<T>(x: T): string {
  return $asMade(x, (it): string => ($hasMember(it, "$shape") && it.$inside !== undefined ? $typeof(it.$inside) : ""));
}

export function isBoxedPrimitive<T>(x: T): boolean {
  return wraps(x) !== "";
}

export function isNumberObject<T>(x: T): boolean {
  return wraps(x) === "number";
}

export function isStringObject<T>(x: T): boolean {
  return wraps(x) === "string";
}

export function isBooleanObject<T>(x: T): boolean {
  return wraps(x) === "boolean";
}

export function isBigIntObject<T>(x: T): boolean {
  return wraps(x) === "bigint";
}

export function isSymbolObject<T>(x: T): boolean {
  return wraps(x) === "symbol";
}

export function isArgumentsObject<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $hasMember(it, "$shape") && it.$isArguments);
}

export function isKeyObject<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $hasMember(it, "$shape") && $$tagOf(it) === "[object KeyObject]");
}

export function isCryptoKey<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $hasMember(it, "$shape") && $$tagOf(it) === "[object CryptoKey]");
}

function isNotThere<T>(x: T): boolean {
  return false;
}

export { isNotThere as isExternal, isNotThere as isFloat16Array };

export function isMap<T>(x: T): boolean {
  return isOf(x, $Kind.Map);
}

export function isSet<T>(x: T): boolean {
  return isOf(x, $Kind.Set);
}

export function isNativeError<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Error && $classNameOf(it) !== "DOMException");
}

export function isTypedArray<T>(x: T): boolean {
  return isOf(x, $Kind.Typed);
}

export function isAsyncFunction<T>(x: T): boolean {
  return isCalled(x, "Async");
}

export function isGeneratorFunction<T>(x: T): boolean {
  return isCalled(x, "Generator");
}

export function isSharedArrayBuffer<T>(x: T): boolean {
  return isNamed(x, "SharedArrayBuffer");
}

export function isAnyArrayBuffer<T>(x: T): boolean {
  return isNamed(x, "ArrayBuffer") || isSharedArrayBuffer(x);
}

export function isDate<T>(x: T): boolean {
  return isNamed(x, "Date");
}

export function isWeakMap<T>(x: T): boolean {
  return isNamed(x, "WeakMap");
}

export function isWeakSet<T>(x: T): boolean {
  return isNamed(x, "WeakSet");
}

export function isArrayBuffer<T>(x: T): boolean {
  return isNamed(x, "ArrayBuffer");
}

export function isDataView<T>(x: T): boolean {
  return isNamed(x, "DataView");
}

export function isUint8ClampedArray<T>(x: T): boolean {
  return isNamed(x, "Uint8ClampedArray");
}

export function isUint16Array<T>(x: T): boolean {
  return isNamed(x, "Uint16Array");
}

export function isUint32Array<T>(x: T): boolean {
  return isNamed(x, "Uint32Array");
}

export function isInt8Array<T>(x: T): boolean {
  return isNamed(x, "Int8Array");
}

export function isInt16Array<T>(x: T): boolean {
  return isNamed(x, "Int16Array");
}

export function isInt32Array<T>(x: T): boolean {
  return isNamed(x, "Int32Array");
}

export function isFloat32Array<T>(x: T): boolean {
  return isNamed(x, "Float32Array");
}

export function isFloat64Array<T>(x: T): boolean {
  return isNamed(x, "Float64Array");
}

export function isBigInt64Array<T>(x: T): boolean {
  return isNamed(x, "BigInt64Array");
}

export function isBigUint64Array<T>(x: T): boolean {
  return isNamed(x, "BigUint64Array");
}
