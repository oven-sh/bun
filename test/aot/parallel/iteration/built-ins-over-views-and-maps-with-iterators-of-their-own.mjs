// Set, Map, WeakSet, groupBy and Array.from over views and maps whose iterators are their own: laid at once, late, by a descriptor, by a prototype, by a class.
const out = [],
  show = v =>
    typeof v === "bigint"
      ? v + "n"
      : typeof v === "string"
        ? JSON.stringify(v)
        : Object.is(v, -0)
          ? "-0"
          : Array.isArray(v)
            ? "[" + v.map(show).join() + "]"
            : String(v);
const t = f => {
  try {
    out.push(show(f()));
  } catch (e) {
    out.push(e.name);
  }
};
const sum = s => {
    let n = 0;
    for (const x of s) n += x;
    return n;
  },
  text = s => {
    let r = "";
    for (const x of s) r += typeof x + show(x);
    return r;
  };
const gives = (...l) =>
  function* () {
    yield* l;
  };
for (let r = 0; r < 20; r++) {
  out.length = 0;
  {
    t(() => {
      const v = new Int32Array([3, 1, 2]);
      v[Symbol.iterator] = function* () {
        yield 0.5;
        yield 1.5;
      };
      return sum(new Set(v));
    });
    t(() => {
      const v = new Float64Array([3, 1]);
      v[Symbol.iterator] = function* () {
        yield "text";
        yield -0;
        yield null;
      };
      return text(new Set(v));
    });
    t(() => {
      const v = new BigInt64Array([3n]);
      v[Symbol.iterator] = function* () {
        yield 7;
        yield 8.5;
      };
      return sum(new Set(v));
    });
    t(() => {
      const v = new Uint8Array(2);
      v[Symbol.iterator] = gives({ a: 1 }, [2]);
      let r = "";
      new Set(v).forEach(x => {
        r += typeof x;
      });
      return r;
    });
  }
  {
    t(() => {
      const m = new Map([[1, 2]]);
      m[Symbol.iterator] = function* () {
        yield "xy";
        yield 7;
      };
      let r = "";
      for (const p of new Set(m)) r += typeof p + (p.length ?? "-");
      return r;
    });
    t(() => {
      const m = new Map([["a", 1]]);
      m[Symbol.iterator] = gives(["p", 5.5], { 0: "q", 1: "r" });
      return text([...new Map(m).keys()]) + text([...new Map(m).values()]);
    });
    t(() => {
      const m = new Map([["a", 1]]);
      m[Symbol.iterator] = gives(1);
      return new Map(m).size;
    });
    t(() => {
      const m = new Map([[{}, 1]]);
      m[Symbol.iterator] = gives({ k: 1 });
      return new WeakSet(m) instanceof WeakSet;
    });
  }
  {
    t(() => {
      const v = new Int32Array([3, 1]);
      v[Symbol.iterator] = function* () {
        yield 0.5;
        yield "s";
      };
      const seen = [];
      Object.groupBy(v, x => {
        seen.push(typeof x + show(x));
        return "k";
      });
      return seen.join();
    });
    t(() => {
      const v = new Int16Array([3, 1]);
      v[Symbol.iterator] = function* () {
        yield 2.5;
      };
      return sum(Map.groupBy(v, x => "k").get("k"));
    });
    t(() => {
      const m = new Map([[1, 2]]);
      m[Symbol.iterator] = function* () {
        yield "ab";
      };
      return text(Map.groupBy(m, x => x.length).get(2));
    });
    t(() => {
      const v = new Int32Array([3]);
      v[Symbol.iterator] = gives("z");
      return text(Array.from(v, x => x)) + text(Array.from(v));
    });
  }
  {
    const lay = (o, f) => {
      o[Symbol.iterator] = f;
      return o;
    };
    t(() => {
      const v = new Int32Array([3, 1]),
        a = sum(new Set(v));
      lay(v, gives(0.25));
      return a + sum(new Set(v));
    });
    t(() => {
      const v = new Int32Array([3, 1]);
      Object.defineProperty(v, Symbol.iterator, { value: gives("d") });
      return text(new Set(v));
    });
    t(() => {
      const v = new Int32Array([3, 1]);
      Object.setPrototypeOf(v, { [Symbol.iterator]: gives("p") });
      return text(new Set(v));
    });
    t(() => {
      const m = new Map([[1, 2]]);
      Object.assign(m, { [Symbol.iterator]: gives(4.5) });
      return sum(new Set(m));
    });
    t(() => {
      const v = new Int32Array([3, 1]);
      v.name = "n";
      return sum(new Set(v));
    });
    t(() => sum(new Set(new Int32Array([2147483647, -1]))));
    t(() => {
      class V extends Int32Array {
        *[Symbol.iterator]() {
          yield "c";
        }
      }
      return text(new Set(new V(2)));
    });
  }
}
const all = new Int32Array([3]);
all[Symbol.iterator] = function* () {
  yield Promise.resolve(0.5);
  yield "q";
};
const l = await Promise.all(all);
out.push(text(l));
console.log(out.join(" | "));
