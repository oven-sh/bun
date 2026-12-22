// from() of every kind of view over sets, maps, iterators of the engine and of the program, generators, texts, array-likes and views, with and without a mapper, in loops and outside.
const out = [];
const say = (...values) => out.push(values.map(String).join(" "));
const list = [3, 1, 2],
  set = new Set([5, 6, 7]),
  map = new Map([
    [1, 10],
    [2, 20],
  ]);
function* numbers(n) {
  try {
    for (let i = 0; i < n; i++) yield i * 2;
    return 99;
  } finally {
    say("closed", n);
  }
}
const own = (n, log) => ({
  [Symbol.iterator]() {
    let i = 0;
    return {
      get next() {
        log && say("next read");
        return () => {
          log && say("next");
          return {
            get done() {
              log && say("done");
              return i >= n;
            },
            get value() {
              log && say("value");
              return i++;
            },
          };
        };
      },
      return() {
        say("return");
        return {};
      },
    };
  },
});
const sources = {
  list: () => list,
  set: () => set,
  setValues: () => set.values(),
  setEntries: () => set.entries(),
  mapValues: () => map.values(),
  mapKeys: () => map.keys(),
  mapEntries: () => map.entries(),
  map: () => map,
  values: () => list.values(),
  keys: () => list.keys(),
  holes: () => [1, , 3].values(),
  doubles: () => [0.5, 1.5].values(),
  generator: () => numbers(3),
  own: () => own(3),
  ownLogged: () => own(2, true),
  text: () => "123",
  textIterator: () => "45"[Symbol.iterator](),
  like: () => ({ length: 3, 0: 1, 1: "2", 2: 3.7 }),
  likeHoles: () => ({ length: 2 }),
  view: () => new Uint8Array([9, 8]),
  viewValues: () => new Uint8Array([9, 8]).values(),
  floats: () => new Float64Array([1.5, 2.5]),
  empty: () => new Set(),
  emptyLike: () => ({}),
  number: () => 5,
  taken: () => list.values().take(2),
  mapped: () => set.values().map(x => x * 2),
  bad: () => ({ [Symbol.iterator]: 5 }),
  badIterator: () => ({ [Symbol.iterator]: () => 5 }),
  noNext: () => ({ [Symbol.iterator]: () => ({}) }),
  nothing: () => null,
  undef: () => undefined,
  big: () => new Set([1n, 2n]),
  proxy: () => new Proxy([1, 2], {}),
  args: () =>
    (function () {
      return arguments;
    })(4, 5),
  objects: () => new Set([{ valueOf: () => 3 }, "x"]),
};
class Bytes extends Uint8Array {
  constructor(...a) {
    super(...a);
    this.made = a.length;
  }
}
function Short(n) {
  return new Uint8Array(Math.max(0, n - 1));
}
const kinds = { Uint8Array, Int32Array, Float64Array, Uint8ClampedArray, BigInt64Array, Float16Array, Bytes };
const mappers = {
  none: undefined,
  half: x => x / 2,
  index: (x, i) => i,
  big: x => BigInt(Math.trunc(Number(x)) || 0),
  that: function (x) {
    return this?.k ?? 7;
  },
};
for (let turn = 0; turn < 2; turn++)
  for (const [k, kind] of Object.entries(kinds))
    for (const [s, make] of Object.entries(sources))
      for (const [m, mapper] of Object.entries(mappers)) {
        let text;
        try {
          const v =
            m === "that" ? kind.from(make(), mapper, { k: 4 }) : mapper ? kind.from(make(), mapper) : kind.from(make());
          text = v.constructor.name + v.length + ":" + Array.from(v).join();
        } catch (error) {
          text = error.constructor.name + " " + error.message;
        }
        say(k, s, m, text);
      }
for (const strange of [Short, Array, Map, Object, 5, null, undefined, class {}, () => 1])
  for (const s of ["list", "set", "generator", "like"]) {
    let text;
    try {
      text = String(Uint8Array.from.call(strange, sources[s]())?.length);
    } catch (error) {
      text = error.constructor.name + " " + error.message;
    }
    say("call", typeof strange === "function" ? strange.name : strange, s, text);
  }
function loop(n) {
  let r = 0;
  for (let i = 0; i < n; i++) {
    r +=
      Uint8Array.from(set)[1] +
      Uint8Array.from(map.values()).length +
      Float64Array.from({ length: 2 }, (_, k) => k + i)[1] +
      Int32Array.from(list.values(), x => x + i)[0];
    set.add(i & 3);
  }
  return r;
}
for (let turn = 0; turn < 3; turn++) say(loop(6));
{
  const changing = new Set([1, 2]);
  let n = 0;
  say(
    Uint8Array.from(changing, x => {
      if (n++ < 2) changing.add(x + 10);
      return x;
    }).join(),
  );
  const grows = new Map([[1, 1]]);
  const it = grows.keys();
  say(
    Uint8Array.from({
      [Symbol.iterator]() {
        return {
          next() {
            const step = it.next();
            if (grows.size < 4) grows.set(grows.size + 1, 0);
            return step;
          },
        };
      },
    }).join(),
  );
}
{
  let closed = 0;
  const iterator = {
    [Symbol.iterator]() {
      let i = 0;
      return {
        next() {
          if (i === 2) throw new Error("next");
          return { done: false, value: i++ };
        },
        return() {
          closed++;
          return {};
        },
      };
    },
  };
  try {
    Uint8Array.from(iterator);
  } catch (error) {
    say(error.message, closed);
  }
  const gen = numbers(5);
  try {
    Uint8Array.from(gen, x => {
      if (x === 4) throw new Error("mapper");
      return x;
    });
  } catch (error) {
    say(error.message, JSON.stringify(gen.next()));
  }
}
{
  const it = set.values();
  it.next();
  say(Uint8Array.from(it).join(), Uint8Array.from(it).length);
  const moved = Object.assign(set.values(), { next: () => ({ done: true }) });
  say(Uint8Array.from(moved).length);
}
{
  const frames = e =>
    String(e.stack)
      .split("\n")
      .slice(1, 3)
      .map(line => line.trim().replace(/\(?\S*views-from-iterators\.js:\d+:\d+\)?/, "F"))
      .join(" | ");
  for (const act of [
    () => Uint8Array.from(null),
    () => Uint8Array.from(set, 5),
    () => Uint8Array.from({ [Symbol.iterator]: 5 }),
    () => Uint8Array.from.call(5, []),
    () =>
      Uint8Array.from(numbers(2), () => {
        throw new Error("m");
      }),
  ])
    try {
      act();
    } catch (error) {
      say(error.message, frames(error));
    }
}
say(Uint8Array.from.name, Uint8Array.from.length);
console.log(out.join("\n"));
