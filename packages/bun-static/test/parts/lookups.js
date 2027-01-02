// Lookups that have a quick path, first as the profile sees them. With an argument, then with what they do not expect.
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name;
  }
};
const often = f => {
  let last;
  for (let n = 0; n < 300; n++) last = attempt(f);
  return String(last);
};
const names = ["STATIC_TEST_A", "STATIC_TEST_B"];
const variables = () => names.map(name => process.env[name]);
const kinds = x =>
  [
    x instanceof String,
    x instanceof Error,
    x instanceof Array,
    x instanceof Int32Array,
    x instanceof Uint8Array,
    x instanceof Map,
    x instanceof Date,
    x instanceof Promise,
  ]
    .map(Number)
    .join("");
const keys = x =>
  ["tag" in x, "map" in x, "length" in x, "0" in x, "NaN" in x, Symbol.iterator in x].map(Number).join("");
const store = (o, key, value) => ((o[key] = value), o[key]);
const tagOf = o => o.tag;
const above = {
  get size() {
    return this.own;
  },
  tag: 1,
};
const below = {
  __proto__: above,
  own: 2,
  read() {
    return [super.size, super.tag, super.length, super.other];
  },
};
const list = [1];
const usual = [{}, { a: 1 }, { b: 1, tag: 2 }, Object.create(null), list];
const all = () =>
  console.log(
    often(variables),
    often(() => below.read()),
    ...usual.map(x => often(() => [kinds(x), keys(x), tagOf(x), store({ a: 1 }, names[0], 3)])),
  );
all();

if (process.argv[2]) {
  const changes = [
    () => (process.env[names[0]] = "set"),
    () => delete process.env[names[0]],
    () => (process.env.STATIC_TEST_B = "named"),
    () => Reflect.deleteProperty(process.env, names[1]),
    () => Object.assign(process.env, { [names[0].toLowerCase().toUpperCase()]: "made" }),
    () =>
      Object.defineProperty(process.env, names[1], {
        value: "defined",
        writable: true,
        enumerable: true,
        configurable: true,
      }),
    () => names.forEach(name => delete process.env[name]),
    () => {
      for (let n = 0; n < 500; n++) process.env["STATIC_TEST_" + n] = "x";
    },
    () => (process.env[names[1]] = "after many"),
    () => (process.env = { [names[0]]: "replaced" }),
    () => (list.tag = undefined),
    () => delete list.tag && list.pop(),
    () => Object.setPrototypeOf(list, above),
    () => Object.setPrototypeOf(usual[3], above),
    () => ((above.tag = 5), (above.other = 6)),
    () =>
      Object.defineProperty(above, "tag", {
        get() {
          return this.own;
        },
      }),
    () => delete above.tag,
    () => Object.setPrototypeOf(below, [1, 2, 3]),
    () => Object.setPrototypeOf(below, null),
  ];
  for (const change of changes) (change(), all());

  const liar = new Proxy({}, { getPrototypeOf: () => Map.prototype });
  const { proxy, revoke } = Proxy.revocable({}, {});
  const heir = Object.create(proxy);
  revoke();
  const others = [
    undefined,
    1,
    "s",
    1n,
    Symbol(),
    new String("s"),
    new RangeError(),
    new (class extends Array {})(),
    new Int32Array(1),
    Buffer.from("a"),
    new Map(),
    new Date(0),
    (async () => {})(),
    Error.prototype,
    Object.create(Date.prototype),
    Object.setPrototypeOf(() => {}, Error.prototype),
    Object.create([]),
    liar,
    Object.create(liar),
    proxy,
    heir,
    new Proxy([], {}),
    new Proxy(function () {}, { getPrototypeOf: () => Error.prototype }),
  ];
  for (const x of others)
    console.log(
      often(() => kinds(x)),
      often(() => keys(x)),
      often(() => tagOf(x)),
    );
  const setter = {
    set [names[0]](value) {
      this.seen = value;
    },
  };
  for (const change of [
    Object.freeze,
    Object.preventExtensions,
    o => Object.setPrototypeOf(o, setter),
    o => new Proxy(o, { set: () => false }),
  ])
    console.log(
      often(() => store(change({ a: 1 }), names[0], 4)),
      often(() => store(change({ a: 1 }), "a", 4)),
    );
}
export {};
