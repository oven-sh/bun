const said = [];
const kind = v =>
  v === null
    ? "null"
    : typeof v !== "object" && typeof v !== "function"
      ? typeof v
      : Object.prototype.toString.call(v).slice(8, -1) + ":" + (v.constructor?.name ?? "none");
const input = JSON.parse('{"text":"a1b2","list":[3,1,2],"ms":86400000,"record":{"x":1,"y":[2]}}');
for (let turn = 0; turn < 100; turn++) {
  said.length = 0;
  const { text, list, ms, record } = input;
  said.push(
    kind(text.split("")),
    kind(text.split(/\d/)),
    kind(text.match(/\d/)),
    kind(text.match(/\d/g)),
    kind(text.match(/z/)),
    kind(text.matchAll(/\d/g)),
    kind(/(?<n>\d)/.exec(text)),
    kind(/(?<n>\d)/.exec(text).groups),
    kind(/(\d)/d.exec(text).indices),
    kind(text[Symbol.iterator]()),
    kind(new String(text)),
    kind(Object(1)),
    kind(Object(1n)),
    kind(Object(Symbol.iterator)),
    kind(Object(true)),
  );
  said.push(
    kind(Object.keys(record)),
    kind(Object.values(record)),
    kind(Object.entries(record)),
    kind(Object.fromEntries([["a", 1]])),
    kind(Object.getOwnPropertyNames(record)),
    kind(Object.getOwnPropertySymbols(record)),
    kind(Object.getOwnPropertyDescriptor(record, "x")),
    kind(Object.getOwnPropertyDescriptors(record)),
    kind(Object.create(null)),
    kind(Object.groupBy(list, x => x & 1)),
    kind(Map.groupBy(list, x => x & 1)),
    kind(Reflect.ownKeys(record)),
    kind(structuredClone(record)),
    kind(structuredClone(new Map([[1, new Set([2])]]))),
    kind(structuredClone(new Date(ms))),
    kind(structuredClone(/a/g)),
    kind(structuredClone(new Uint8Array(2))),
    kind(structuredClone(new Error("e"))),
  );
  said.push(
    kind(list.toSorted()),
    kind(list.toReversed()),
    kind(list.toSpliced(0, 1)),
    kind(list.with(0, 9)),
    kind(list.entries()),
    kind(list.keys()),
    kind(list.values()),
    kind(list.concat(1)),
    kind(list.flat()),
    kind(new Date(ms)),
    kind(new Date(ms).toJSON()),
    kind(Date(ms)),
    kind(new Intl.NumberFormat("en").formatToParts(1)),
    kind(new Intl.DateTimeFormat("en").resolvedOptions()),
    kind(new Intl.Segmenter("en").segment(text)),
    kind(Intl.getCanonicalLocales("en")),
    kind(new WeakRef(record)),
    kind(new WeakRef(record).deref()),
    kind(new Proxy(list, {})),
    kind(new Proxy(function () {}, {})),
    kind(Proxy.revocable({}, {})),
    kind(JSON.parse("[1]")),
    kind(JSON.parse("{}")),
    kind(JSON.parse("null")),
    kind(JSON.parse("1")),
    kind(Symbol.for("a")),
    kind(BigInt(1)),
    kind(new Set(list).union(new Set([9]))),
    kind(new Map().entries()),
    kind(new Set().values()),
    kind(Iterator.from(list)),
    kind(list.values().map(x => x)),
    kind(list.values().toArray()),
  );
}
console.log(said.join(" "));
