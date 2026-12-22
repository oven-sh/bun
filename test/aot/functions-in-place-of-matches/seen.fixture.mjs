const line = (...values) => console.log(...values.map(v => (typeof v === "string" ? v : JSON.stringify(v))));
const frames = error =>
  error.stack
    .split("\n")
    .slice(1)
    .map(l =>
      l
        .trim()
        .replace(/^at /, "")
        .replace(/ ?\(.*$/, ""),
    )
    .slice(0, 2);
function show(name, make) {
  let got;
  try {
    got = make();
  } catch (error) {
    got =
      error.name +
      ": " +
      error.message +
      (["thrower", "reader"].includes(frames(error)[0]) ? " " + frames(error).join(" < ") : "");
  }
  line(name, got === undefined ? "undefined" : got);
}
const late = JSON.parse("[0]").map(() => f => f)[0];

for (let round = 0; round < 3; round++) {
  show("stack", () =>
    "ab".replace(/b/g, function inner() {
      return frames(new Error("x")).join("<");
    }),
  );
  show("stack of a function nobody knows", () =>
    "ab".replace(
      /b/g,
      late(function inner() {
        return frames(new Error("x")).join("<");
      }),
    ),
  );
  show("stack of replaceAll", () =>
    "ab".replaceAll(/b/g, function inner() {
      return frames(new Error("x")).join("<");
    }),
  );
  const text = JSON.parse('["ab"]')[0],
    replace = JSON.parse('["replace"]')[0],
    known = "ab";
  const inner = function inner() {
    return frames(new Error("x")).join("<");
  };
  show("stack of a text nobody knows", () => text.replace(/b/g, inner));
  show("stack of a name nobody knows", () => known[replace](/b/g, inner));
  show("stack of neither known", () => text[replace](/b/g, late(inner)));
  for (const at of [0, 1, 3]) {
    let n = 0;
    show("throws at " + at, () =>
      "a1b2c3d4".replace(/\d/g, function thrower(m) {
        if (n++ === at) throw new RangeError("at " + m);
        return "<" + m;
      }),
    );
    line(n, RegExp.lastMatch, RegExp.leftContext);
  }
  show("null", () =>
    "a1".replace(/\d/g, function reader() {
      return null.x;
    }),
  );

  const moving = /\d/g;
  show("lastIndex", () =>
    "1a2b3".replace(moving, m => {
      const was = moving.lastIndex;
      moving.lastIndex = 1;
      return "[" + was + m + "]";
    }),
  );
  line(moving.lastIndex);
  const once = /\d/;
  once.lastIndex = 7;
  show("lastIndex of one match", () =>
    "1a2b3".replace(once, m => {
      const was = once.lastIndex;
      once.lastIndex = 2;
      return "[" + was + m + "]";
    }),
  );
  line(once.lastIndex);
  const frozen = Object.freeze(/\d/g);
  show("frozen", () => "1a2".replace(frozen, m => m + m));
  const becomesFrozen = /\d/g;
  show("becomes frozen", () =>
    "1a2".replace(becomesFrozen, m => {
      Object.freeze(becomesFrozen);
      return m + m;
    }),
  );
  const compiledAnew = /\d/g;
  show("compiled anew", () =>
    "1a2b3".replace(compiledAnew, m => {
      compiledAnew.compile("[ab]", "g");
      return "<" + m + ">";
    }),
  );
  line(String(compiledAnew));
  const asksItself = /(\w)(\d)/g;
  show("the same pattern inside", () =>
    "a1b2c3".replace(asksItself, (m, a, b) => "x9y8".replace(asksItself, (_, c, d) => a + c + d + b) + RegExp.$1),
  );
  show("exec inside", () =>
    "a1b2".replace(/(\w)(\d)/g, (m, a, b) => /(.)(.)/.exec("pq")[2] + a + b + RegExp.$1 + RegExp.lastMatch),
  );
  show("statics", () =>
    "a1b2c3".replace(
      /([a-z])(\d)/g,
      m => RegExp.$1 + RegExp.$2 + RegExp.lastMatch + RegExp.leftContext.length + RegExp.rightContext,
    ),
  );
  line(RegExp.$1, RegExp.lastMatch, RegExp.lastParen);

  show("arguments", () =>
    "xa1".replace(/(a)(z)?(\d)/g, function () {
      return JSON.stringify([...arguments]) + arguments.length + typeof this;
    }),
  );
  show("strict this", () =>
    "a".replace(/a/g, function () {
      "use strict";
      return String(this);
    }),
  );
  show("nine groups", () => "abcdefghi".replace(/(a)(b)(c)(d)(e)(f)(g)(h)(i)/g, (...all) => JSON.stringify(all)));
  show("ten groups", () => "abcdefghij".replace(/(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)/g, (...all) => JSON.stringify(all)));
  show("groups none", () => "ab".replace(/(a)|(b)/g, (m, a, b) => `[${a},${b}]`));
  show("named", () =>
    "a1b2".replace(/(?<letter>[a-z])(?<digit>\d)/g, (...all) => JSON.stringify(all.at(-1)) + all.length),
  );
  show("named and none", () => "b".replace(/(?<a>a)?b/g, (...all) => String(all.at(-1).a) + Object.keys(all.at(-1))));

  for (const [name, value] of [
    ["undefined", undefined],
    ["null", null],
    ["number", 1.5],
    ["minus zero", -0],
    ["true", true],
    ["bigint", 12n],
    ["list", [1, [2, 3]]],
    ["object", { toString: () => "o" }],
    ["by valueOf", { valueOf: () => "v", toString: () => ({}) }],
    ["by symbol", { [Symbol.toPrimitive]: hint => hint }],
    ["dollar", "$&$1"],
    ["function", String],
  ])
    show(name, () => "a1b2".replace(/\d/g, () => value));
  show("symbol", () => "a1b2".replace(/\d/g, () => Symbol("s")));
  show("toString throws", () =>
    "a1b2".replace(/\d/g, m => ({
      toString() {
        throw new TypeError("t" + m);
      },
    })),
  );
  show("toString replaces", () =>
    "a1b2".replace(/([a-z])\d/g, (m, a) => ({ toString: () => "q1".replace(/([a-z])\d/g, (_, b) => a + b) })),
  );
  show("an async function", () => "a1".replace(/\d/g, async m => m));
  show("a generator", () => "a1".replace(/\d/g, function* () {}));
  show("a class", () => "a1".replace(/\d/g, class {}));
  show("bound", () =>
    "a1b2".replace(
      /\d/g,
      function (x, m) {
        return this.k + x + m;
      }.bind({ k: "k" }, "x"),
    ),
  );
  show("a proxy", () => "a1b2".replace(/\d/g, new Proxy(m => m + m, {})));
  show("a built-in", () =>
    "a1b2".replace(/[a-z]/g, String.prototype.toUpperCase.call.bind(String.prototype.toUpperCase)),
  );

  show("empty matches", () => "a😀b".replace(/(?:)/g, (m, at) => at));
  show("empty matches by code points", () => "a😀b".replace(/(?:)/gu, (m, at) => at));
  show("sticky", () => {
    const y = /a/y;
    y.lastIndex = 1;
    return "aaa".replace(y, m => "<" + m + ">") + y.lastIndex;
  });
  show("global and sticky", () => "aab".replace(/a/gy, m => "<" + m + ">"));
  show("indices", () => "a1".replace(/(?<d>\d)/dg, (...all) => all.length + typeof all.at(-1)));
  show("a text of one match", () => {
    const long = "z".repeat(600) + "1" + "z".repeat(600);
    const got = long.replace(/\d/g, m => m + "—");
    return [got.length, got.indexOf("—"), got === long];
  });
  show("gives the same text", () => {
    const t = "q" + round + "a1";
    return t.replace(/\d/g, m => m) === t;
  });
  show("a sum that is kept", () => {
    const kept = [];
    const got = "a1b2c3".replace(/\d/g, m => {
      const t = "k" + m + kept.length;
      kept.push(t);
      return t;
    });
    return got + kept.join("");
  });
  show("wider and wider", () =>
    "a1b2c3d4".replace(/\d/g, m => "n".repeat(200 * m) + (m > 2 ? "ж" : "é")).replace(/n+/g, m => m.length),
  );
}

const own = /\d/g;
own.exec = function (text) {
  line("exec is asked", text.length);
  return RegExp.prototype.exec.call(this, text);
};
show("own exec", () => "a1b2".replace(own, m => "<" + m + ">"));
class Asks extends RegExp {
  [Symbol.replace](text, f) {
    return "asked " + text + f("m");
  }
}
show("a class of patterns", () => "a1".replace(new Asks("1"), m => m + "!"));
