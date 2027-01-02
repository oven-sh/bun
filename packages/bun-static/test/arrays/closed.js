// Sparse arrays with fixed layouts, in each representation of elements.
function Stack() {}
Stack.prototype = Object.create(Array.prototype);
const one = process.argv.length - 1;
const say = (...all) => console.log(all.join(" "));
const far = n => +`${n * one}`;

const names = [];
for (const id of [7, 4e8, 3e9, 2e5]) names[far(id)] = `user ${id}`;
say(names.length, names[far(4e8)], names[200000], names[5], 200000 in names, Object.keys(names), Object.values(names));
say(names.push("last"), names[far(3e9 + 1)], delete names[far(4e8)], Object.entries(names));
names.length = 200001 * one;
say(names.length, names.indexOf("user 200000"), names.filter(Boolean), names.pop(), names.length);

const small = [];
for (let i = 300000; i--;) small[far(i)] = i % 7 ? -(i & 255) : undefined;
say(
  small.length,
  small.slice(-9).map(x => 1 / x),
  small[299776],
  small.lastIndexOf(undefined),
);

const wide = [one];
wide[far(5e5)] = -one >>> 0;
wide[far(-1)] = 9;
wide[3] = 4;
let sum = 0;
for (const x of wide) sum += x ?? 1;
say(sum, wide[far(-1)], wide.length);

const mixed = [];
for (let i = 0; i < 2000; i++) mixed[far(i * 1e6)] = i & 1 ? i / 2 : [`${i}`];
say(mixed.length, mixed[far(1e6)], mixed[far(2e6)], Object.keys(mixed).length);
mixed.length = 2e6 + one;
say(JSON.stringify(mixed.slice(-2)), mixed.flat(), (mixed.length = 0), mixed[far(1e6)]);

const queue = [one, 2, 3, 4];
say(
  queue.map((x, i) => (x === 2 && queue.splice(i, 1), x * 2)),
  queue,
);

function defaults() {
  arguments[0] = "first";
  arguments[2] = "third";
  return (say(arguments.length, arguments[2], Object.keys(arguments)), say.apply(null, arguments));
}
(defaults(one), defaults(one, 2, 3), defaults());
const stack = new Stack();
say(stack.length, stack.push(one), stack.length);
for (const length of [far(-1), far(2 ** 40)])
  try {
    say(new Uint8Array(length).length);
  } catch (error) {
    say(error.name, error.message);
  }
say(new Array(far(2 ** 32 - 1)).length, Int8Array.of(3, one).toSorted().with(-1, 9).toReversed());
say(
  Object.freeze([one]).sort(),
  (function () {
    return Object.prototype.toString.call(arguments);
  })(),
);
