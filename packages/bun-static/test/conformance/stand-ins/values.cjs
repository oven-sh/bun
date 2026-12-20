// Compares and shows values with nothing but the language.

const kindOf = x => Object.prototype.toString.call(x).slice(8, -1);
const isObject = x => typeof x === "object" && x !== null;
const keysOf = o => Reflect.ownKeys(o).filter(key => Object.prototype.propertyIsEnumerable.call(o, key));
const UNORDERED = ["Map", "Set"];
const ORDERED = ["Headers", "URLSearchParams", "FormData"];

/** Such as "expect.any(String)". */
class Pattern {
  #test;
  constructor(test, pattern) {
    this.#test = test;
    this.pattern = pattern;
  }
  asymmetricMatch(x) {
    return this.#test(x);
  }
}

function show(x, depth = 0) {
  if (typeof x === "string") return JSON.stringify(x);
  if (typeof x === "function") return `[function ${x.name}]`;
  if (!isObject(x)) return String(x);
  if (depth > 5) return "...";
  try {
    if (x instanceof Error) return `${x.name}${x.code ? ` [${x.code}]` : ""}: ${x.message}`;
    if (Array.isArray(x) || ArrayBuffer.isView(x)) return `[${Array.from(x.slice(0, 200), y => show(y, depth + 1))}]`;
    if ([...UNORDERED, ...ORDERED].includes(kindOf(x))) return show([...x], depth + 1);
    const keys = Object.keys(x).sort();
    return `{${keys.slice(0, 50).map(key => `${key}:${show(x[key], depth + 1)}`)}}`;
  } catch {
    return "?";
  }
}

function hasSameBytes(a, b) {
  if (a.byteLength !== b.byteLength) return false;
  if (!a.byteLength) return true;
  const bytesOf = x =>
    ArrayBuffer.isView(x) ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
  return !Buffer.compare(bytesOf(a), bytesOf(b));
}

/** "mode" is "strict", "subset" or undefined. "equal.difference" is then the innermost member that differs. */
function equal(a, b, mode, outer = []) {
  if (Object.is(a, b)) return true;
  if (b instanceof Pattern) return b.asymmetricMatch(a);
  if (!isObject(a) || !isObject(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (outer.includes(a)) return true;
  const [kind, path] = [kindOf(b), [...outer, a]];
  function isEqualAt(key) {
    if (equal(a[key], b[key], mode, path)) return true;
    equal.difference ??= { key, got: a[key], wanted: b[key] };
    return false;
  }
  if (mode === "subset" && kind === "Object") return keysOf(b).every(isEqualAt);
  if (kindOf(a) !== kind && (kind !== "Object" || mode)) return false;
  if (ArrayBuffer.isView(b) || kind.endsWith("ArrayBuffer")) return hasSameBytes(a, b);
  if (kind === "Date" || kind === "Number" || kind === "Boolean") return Object.is(+a, +b);
  if (kind === "RegExp" || kind === "URL" || kind === "String") return `${a}` === `${b}`;
  if (b instanceof Error) return ["name", "message"].every(isEqualAt);
  if (ORDERED.includes(kind)) return equal([...a], [...b], mode, path);
  if (UNORDERED.includes(kind)) {
    const wanted = [...b];
    const isWanted = (x, n) => equal(x, wanted[n], mode, path) || wanted.some(y => equal(x, y, mode, path));
    return a.size === b.size && [...a].every(isWanted);
  }
  if (kind === "Array") return isEqualAt("length") && b.findIndex((_, n) => !isEqualAt(n)) < 0;
  const [own, wanted] = [keysOf(a), keysOf(b)];
  if (mode === "strict" && own.length !== wanted.length) return false;
  return [...new Set([...own, ...wanted])].every(isEqualAt);
}

module.exports = { equal, isObject, keysOf, Pattern, show };
