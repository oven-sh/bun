const out = [],
  say = (...x) => out.push(x.map(String).join(" "));
{
  const key = (i, j) => i + "," + j,
    same = (a, b) => key(a, b),
    m = Object.create(null);
  m["1,2"] = "a";
  m["__proto__,x"] = "p";
  const at = (a, b) => m[key(a, b)],
    at2 = (a, b) => m[same(a, b)];
  say(
    at(1, 2),
    at("1", "2"),
    at2(1, 2),
    at("__proto__", "x"),
    at(NaN, 0),
    key(1, 2) === "1,2",
    typeof key(1, 2),
    key(1, 2).length,
  );
}
{
  const pre = (a, b) => a + b,
    o = { x: 1 };
  say(
    o[pre("__pro", "to__")] === Object.prototype,
    (() => {
      const q = {};
      q[pre("__pro", "to__")] = { z: 5 };
      return [q.z, Object.keys(q).length].join();
    })(),
    pre("__pro", "to__") in o,
    Object.hasOwn(o, pre("__pro", "to__")),
  );
}
{
  const id = (a, b) => a + b,
    l = [10, 20, 30];
  l["01"] = "s";
  say(
    l[id("", 1)],
    l[id("0", "1")],
    l[id(1, "")],
    l[id("", "2")],
    l[id("1", ".0")],
    l[id("len", "gth")],
    Object.keys(l).join(),
  );
}
{
  const S = Symbol("s"),
    pick = x => (typeof x === "symbol" ? x : "k" + x),
    o = { [S]: "sym", k1: "one" },
    log = [],
    part = n => ({
      toString() {
        log.push(n);
        return n;
      },
    }),
    two = (a, b) => `${a}:${b}`,
    t = f => {
      try {
        return String(f());
      } catch (e) {
        return e.constructor.name;
      }
    };
  say(
    o[pick(S)],
    o[pick(1)],
    t(() => o[two(part("a"), part("b"))]),
    log.join(""),
    t(() => o[two(Symbol("x"), part("c"))]),
    log.join(""),
    t(
      () =>
        o[
          two(part("d"), {
            toString() {
              throw new RangeError("r");
            },
          })
        ],
    ),
    log.join(""),
  );
}
{
  const k = (a, b) => a + "/" + b,
    mp = new Map([
      ["1/2", "m"],
      [k(3, 4), "n"],
    ]),
    o = { [k(1, 2)]: "o" };
  class C {
    static [k("a", "b")]() {
      return "c";
    }
  }
  say(
    mp.get(k(1, 2)),
    mp.get(k("3", 4)),
    mp.has(k(1, 3)),
    o[k(1, 2)],
    k(1, 2) in o,
    Object.hasOwn(o, k(1, 2)),
    delete o[k(1, 2)],
    k(1, 2) in o,
    C[k("a", "b")](),
    [...mp.keys()].join(),
  );
}
{
  const j = (a, b) => a + "-" + b,
    n = {};
  let s = "";
  for (let i = 0; i < 300; i++) {
    const x = j(i % 7, i % 5);
    n[x] = (n[x] ?? 0) + 1;
    if (i % 100 === 0) s += x + ";";
    const p = i & 1 ? j("a", i) : "plain";
    if (i === 99) s += p + ";";
  }
  n[j("x".repeat(100), "y".repeat(100))] = 1;
  say(
    s + n["0-0"],
    Object.keys(n).length,
    n[j("x".repeat(100), "y".repeat(100))],
    n[j("\u4e2d", "")] ?? "none",
    j("", "").length,
  );
}
{
  const path = n => (n ? path(n - 1) + "/" + n : "r"),
    o = { "r/1/2": "ok" },
    twice = n => path(n);
  say(
    o[path(2)],
    o[twice(2)],
    ["r/1"].map(x => x + "/2").map(x => o[x])[0],
    Object.entries({ a: 1 }).map(([, v]) => o["r/" + v + "/" + 2])[0],
  );
}
{
  const key = (a, b) => `${a}:${b}`,
    m = {},
    log = [];
  let calls = 0;
  const K = (a, b) => {
    calls++;
    return key(a, b);
  };
  for (let i = 0; i < 6; i++) {
    m[K(i & 1, 0)] ??= i;
    m[K("n", i & 1)] = (m[K("n", i & 1)] ?? 0) + 1;
    m[K("p", 0)] ||= [];
    m[K("p", 0)].push(i);
  }
  const one = {
    toString() {
      log.push("t");
      return "q:r";
    },
  };
  m["q:r"] = 5;
  m[one] += 1;
  m[one]++;
  say(JSON.stringify(m), calls, log.join(""), m["q:r"]);
  const l = [1, 2];
  l[key("0", "").slice(0, 1)] += 5;
  l["" + 1]++;
  say(l.join());
}
console.log(out.join("\n"));
