// Calls each built-in on random operands, and prints what its model does not allow. models.test.ts puts MODELS and Use in front.
const [THIS, REST, RESULT, CALLED] = [0, 5, 6, 7];
let seed = +process.argv[2] || 1;
const below = n => (seed = (seed * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];
const some = (most, make) => Array.from({ length: below(most + 1) }, () => make());
const isObject = x => Object(x) === x;

/** Of one call: the objects that it gets, what they notice, and the items of the iterators. */
let made, noticed, calls, items;
function any(depth = 2) {
  return make(
    pick(
      depth ? [...KINDS, "object", "array", "array", "function", "undefined", "string", "string"] : KINDS.slice(0, 8),
    ),
    depth,
  );
}
const notice = (use, value) =>
  function () {
    return (noticed?.push([this, use]), value);
  };
const SPY = { toString: notice(Use.convert, "1"), valueOf: notice(Use.convert, 1), toJSON: notice(Use.serialize, 1) };
const MAKERS = {
  undefined: () => {},
  null: () => null,
  boolean: () => !below(2),
  number: () => pick([0, 1, 2, -1, 10, 0.5, NaN]),
  string: () => pick(["", "a", "g", "a b/a", "NFD", "1", '{"a":[1]}', "\u3042a"]),
  symbol: () => Symbol.iterator,
  bigint: () => 1n,
  object: inner =>
    Object.assign(
      Object.create(below(2) ? SPY : Object.prototype),
      inner && pick([{ a: inner() }, { 0: inner(), length: 2 }]),
    ),
  function: inner =>
    function self(...args) {
      const result = inner();
      return (calls.push({ self, args: [this, ...args], result }), result);
    },
  array: (inner, list = some(3, below(3) ? inner : () => make("array", 1))) => (delete list[below(9)], list),
  map: inner => new Map(some(2, () => [inner(), inner()])),
  set: inner => new Set(some(2, inner)),
  weakMap: () => new WeakMap(),
  weakSet: () => new WeakSet(),
  regexp: () => pick([/a/, /(a)|(b)/g, /(?<x>a)/dg, /(x)?a/y]),
  date: () => new Date(pick([0, NaN])),
  typed: () => new Uint8Array(2),
  iterator: (inner, source = make(pick(["array", "set"]), 1), steps = source.values()) => (
    items.set(steps, [...source]),
    steps
  ),
};
const KINDS = Object.keys(MAKERS);
function make(kind, depth) {
  const x = MAKERS[kind](depth && (() => any(depth - 1)));
  return (isObject(x) && made.add(x), x);
}
const CLASSES = Object.entries({
  array: Array,
  map: Map,
  set: Set,
  weakMap: WeakMap,
  weakSet: WeakSet,
  regexp: RegExp,
  date: Date,
  iterator: Iterator,
});
const kindOf = x =>
  x === null
    ? "null"
    : ArrayBuffer.isView(x)
      ? "typed"
      : (CLASSES.find(
          ([, C]) =>
            Object.getPrototypeOf(x ?? 0) === C.prototype ||
            (C === Iterator && x instanceof C && !made.has(Object.getPrototypeOf(x))),
        )?.[0] ?? typeof x);

/** Pairs of the steps that lead to a value, and that value. */
function edgesOf(o) {
  const kind = kindOf(o);
  const edges = Object.entries(o ?? 0).map(([key, x]) => [[key, "*", "&", ...(key >= 0 ? ["[]"] : [])], x]);
  if (kind === "iterator" && !items.has(o)) items.set(o, [...o]);
  for (const x of kind === "map" || kind === "set" ? o.values() : (items.get(o) ?? [])) edges.push([["[]"], x]);
  for (const x of kind === "map" ? o.keys() : []) edges.push([["$key"], x]);
  return edges;
}
function check(model, f, holder, complain) {
  [made, calls, items] = [new Set(), [], new Map()];
  function operand(root, need = pick(model.needs[root] ?? ["present"])) {
    if (need === "present") return model.call?.callee.root === root && below(4) ? make("function", 2) : any();
    return need === "itself" ? holder : make(need === "reference" ? pick(["object", "array"]) : need, 2);
  }
  const args = [];
  for (let n = 1; n <= model.params && model.needs[n]?.[0] !== "absent"; n++) args.push(operand(n));
  const roots = [operand(THIS), args[0], args[1], args[2], args[3]].map(x => [x]);
  roots[REST] = args.length < model.params ? [] : some(2, () => operand(REST));
  args.push(...roots[REST]);
  const before = new Map([...made].map(o => [o, edgesOf(o)]));
  let result, threw;
  const notes = (noticed = []);
  try {
    result = model.name.startsWith("new ") ? new f(...args) : Reflect.apply(f, roots[THIS][0], args);
  } catch (error) {
    threw = true;
    if (model.quiet) complain("throws");
    if (Reflect.ownKeys(error).some(key => made.has(error[key]))) complain("throws an operand");
  }
  noticed = undefined;
  [roots[RESULT], roots[CALLED]] = [threw ? [] : [result], calls.map(call => call.result)];

  function step(o, name) {
    const kind = kindOf(o);
    if (name === "$flat" && kind !== "array") return [o];
    if (o == null) return [];
    if (name === "$prototype") return [Object.getPrototypeOf(o)];
    if (name === "$each" || name === "$listed")
      return kind === "map"
        ? [...o]
        : [...step(o, "[]"), ...(kind === "array" || !o[Symbol.iterator] ? [undefined] : [])];
    const found = [...(before.get(o) ?? []), ...edgesOf(o)].filter(([names]) =>
      names.includes(name === "$flat" ? "[]" : name),
    );
    return found.length || !(name >= 0) ? found.map(([, x]) => x) : [undefined];
  }
  const at = ({ root, path }) => path.reduce((all, name) => all.flatMap(o => step(o, name)), roots[root]);
  const isPair = (x, y) =>
    !made.has(x) && !made.has(y) && Array.isArray(x) && Array.isArray(y) && [0, 1].every(n => Object.is(x[n], y[n]));
  const gives = (from, x) =>
    from.path
      ? at(from).some(y => Object.is(x, y) || isPair(x, y))
      : from.kind === "unknown" || (!made.has(x) && (from.kind === "json" || from.kind === kindOf(x)));
  function explain(root, path, x) {
    const sources = model.flows.filter(
      ([to]) =>
        to.root === root && to.path.length === path.length && to.path.every((name, n) => path[n].includes(name)),
    );
    const [, from] = sources.find(([, from]) => gives(from, x)) ?? [];
    if (!from) complain("puts " + kindOf(x) + " at " + [root, ...path.map(names => names[0])].join("."));
    else if (from.isNew && from.kind !== "json")
      for (const [names, y] of edgesOf(x)) explain(root, [...path, names], y);
  }
  function usedAs(use, isDeep = o => false) {
    const found = new Set(model.uses.flatMap(([place, how]) => (how & use ? at(place) : [])));
    for (const o of found) if (isDeep(o)) for (const [, x] of [...(before.get(o) ?? []), ...edgesOf(o)]) found.add(x);
    return found;
  }

  if (!threw) explain(RESULT, [], result);
  const kept = usedAs(Use.keep, isObject);
  for (const [o, old] of before) {
    const now = edgesOf(o);
    if (now.length === old.length && now.every(([names, x], n) => names[0] === old[n][0][0] && Object.is(x, old[n][1])))
      continue;
    if (!usedAs(Use.change).has(o) || (now.length > old.length && !usedAs(Use.grow & ~Use.change).has(o)))
      complain("changes " + kindOf(o));
    for (const [names, x] of now)
      if (!old.some(([, y]) => Object.is(x, y)))
        explain(
          roots.findIndex(all => all.includes(o)),
          [names],
          x,
        );
  }
  for (const o of made) if (!Object.isExtensible(o) && !usedAs(Use.reshape).has(o)) complain("closes an operand");
  for (const [o, use] of notes)
    if (!kept.has(o) && !usedAs(use, use === Use.convert ? Array.isArray : isObject).has(o))
      complain("converts an operand");
  for (const { self, args } of calls)
    if (!model.call || !at(model.call.callee).includes(self)) kept.has(self) || complain("calls an operand");
    else
      for (const [n, x] of args.entries())
        if (
          !model.call.args.at(model.call.repeats && n >= model.call.args.length ? -1 : n)?.some(from => gives(from, x))
        )
          complain("passes " + kindOf(x) + " as " + n);
  const counted = usedAs(Use.keep | Use.count, isObject);
  return [!threw, [...made].filter(o => !counted.has(o)).map(o => new WeakRef(o))];
}

const later = () => new Promise(resolve => setTimeout(resolve));
setTimeout(async () => {
  for (const [model, f, holder] of MODELS()) {
    const complaints = new Set();
    // The collector may take a stale word for a reference, but not each time.
    let left;
    for (let round = 0; round < 8 && left?.length !== 0; round++) {
      const outcomes = Array.from({ length: round ? 40 : 1000 }, () =>
        check(model, f, holder, what => complaints.add(what)),
      );
      if (!round && !outcomes.some(([returned]) => returned)) complaints.add("never returns");
      made = calls = items = undefined;
      (await later(), Bun.gc(true), await later());
      left = outcomes.flatMap(([, refs]) => refs.filter(ref => ref.deref()));
    }
    if (left.length) complaints.add("keeps an operand");
    if (complaints.size) console.log(model.name + " " + [...complaints].join(", "));
  }
  console.log("done");
});
export {};
