// The rest of util.types. The engine would copy a whole graph of objects to answer one.
// Spelled, without the system library: "(node:)?util(\/types)?"|\bbinding\(

const hasTag = (x, tag) => !$is(x, "remote") && x[Symbol.toStringTag] === tag;
const tagOfFunction = f =>
  __open
    ? $is(f, "remote") || $hasOwn(f, "$$boundTarget")
      ? ""
      : textOnly(f[Symbol.toStringTag])
    : textOnly(["", "AsyncFunction", "GeneratorFunction", "AsyncGeneratorFunction"][f.$$flavor]);
const iterates = (x, test) => $hasOwn(x, "$$map") && test(x.$$map);
const tests = {
  ArgumentsObject: x => $is(x, "indexed") && !$is(x, "array") && !$is(x, "typed"),
  GeneratorObject: x => $hasOwn(x, "$$frame"),
  MapIterator: x => iterates(x, isMap),
  SetIterator: x => iterates(x, isSet),
  WeakMap: x => (__open ? (!$is(x, "remote") ? isWeakMap(x) : undefined) : x instanceof WeakMap),
  WeakSet: x => (__open ? (!$is(x, "remote") ? isWeakSet(x) : undefined) : x instanceof WeakSet),
  ModuleNamespaceObject: x =>
    (__open && isNamespace(x)) ||
    (!(__open && isProxy(x)) && hasTag(x, "Module") && (typeof x[CUSTOM_INSPECT] === "function" || undefined)),
  AsyncFunction: x =>
    typeof x === "function" &&
    ((__open
      ? !$hasOwn(x, "$$boundTarget") && $prototypeOf(x) === FUNCTION_PROTOTYPES[1]
      : tagOfFunction(x) === "AsyncFunction") ||
      tagOfFunction(x) === "AsyncGeneratorFunction"),
  GeneratorFunction: x => typeof x === "function" && tagOfFunction(x).endsWith("GeneratorFunction"),
};
for (const name of ["External", "CryptoKey", "KeyObject", "Float16Array", "BigInt64Array", "BigUint64Array"])
  tests[name] = () => false;
if (!__open) tests.Proxy = () => false;
for (const kind of "Int8 Uint8Clamped Int16 Uint16 Int32 Uint32 Float32 Float64".split(" ")) {
  const name = `${kind}Array`;
  tests[name] = x => $is(x, "typed") && (__open ? x.$$kindOfArray === name : hasTag(x, name));
}
for (const name of ["String", "Number", "Boolean", "BigInt", "Symbol"]) {
  const type = name.toLowerCase();
  tests[`${name}Object`] = x => typeof primitiveIn(x) === type;
}
for (const [kind, test] of Object.entries(tests)) {
  const f = x => (
    $runtimeOnly(),
    $is(x, "host")
      ? !!forward(f, undefined, x)
      : $is(x, "object") && (test(x) ?? (__open && !!forward(f, undefined, x)))
  );
  HOST["node:util.types"][`is${kind}`] = Object.defineProperty(f, "name", { value: `is${kind}` });
}
