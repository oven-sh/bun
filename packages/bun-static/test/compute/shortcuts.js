// Forms that are compiled without the object that they spell.
const one = process.argv.length > 0 ? 1 : 0;
const show = (...values) => console.log(JSON.stringify(values));

function defaults(a) {
  const b = arguments.length > 1 && arguments[1] !== undefined ? arguments[1] : "b";
  a = String(Math.max(1, 2, 3, 4, 5, 6)) + a;
  return a + b + arguments[0] + arguments[5] + arguments.length;
}
async function later() {
  await defaults(1, 2, 3, 4, 5, 6, 7);
  return arguments.length + arguments[4];
}
const counts = {
  get none() {
    return arguments.length;
  },
  Made: function () {
    this.n = arguments.length;
  },
};
for (const args of [[], [one], [one, undefined], [one, 2, 3, 4], [one, 2, 3, 4, "e", "f"]])
  show(
    defaults(...args),
    defaults.bind(0, "x")(...args),
    new counts.Made(...args).n,
    counts.none,
    await later(...args),
  );
show(defaults(), defaults(one, 2, 3, 4, 5, 6), defaults.call(0, one), [one].map(defaults));

async function atOnce(x, y = x.length) {
  try {
    if (y === 1) throw new RangeError();
    if (y === 2) return Promise.resolve(x);
    if (y === 3) return x;
  } finally {
    show("left", y);
  }
}
for (const x of [undefined, "a", "ab", "abc", "abcd"]) atOnce(x?.repeat(one)).then(show, error => show(error.name));
await (
  async () => async () =>
    await 0
)();

for (const length of [65, 257, 1000, 5e6 * one])
  for (const at of [0, 33, length - 33, length - 1]) {
    const [objects, mixed] = [new Array(length), [0.5]];
    mixed.length = length;
    objects[at] = mixed[at] = [`${at} ${length}`];
    show(objects[at], at - 1 in objects, length - 1 in mixed, mixed[0]);
  }
show(Array.from({ length: 2 * one }), Uint8Array.from({ length: 3 }, (x, n) => (x ?? one) + n).join());
