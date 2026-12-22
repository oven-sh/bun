// Reflect.apply, apply and a spread hand lists of every length and kind to functions that read none of them, and to functions that do.
const lines = [];
const say = (...parts) => lines.push(parts.join(" "));
const of = e => (e instanceof RangeError ? "RangeError " + e.message : e instanceof Error ? e.name : String(e));

const nothing = () => {};
let calls = 0;
const counted = function () {
  calls++;
};
const whoIsThis = function () {
  "use strict";
  return typeof this === "object" ? this.tag : this;
};
const throwing = () => {
  throw new Error("thrown by the callee");
};
function* steps() {
  yield 1;
  yield 2;
}
async function later() {
  await 0;
  return 3;
}
const countsArguments = function () {
  return arguments.length;
};
const rest = (...all) => all.length;
const evaluates = function () {
  return eval("arguments.length");
};
const evaluatesInArrow = function () {
  return (() => eval("arguments[0]"))();
};
const first = a => a;

const lengths = [0, 1, 3, 4, 5, 6, 7, 63, 64, 65, 66, 1000, 4095, 4096, 4097, 20000];
for (const length of lengths) {
  const list = new Array(length).fill(1);
  const before = calls;
  Reflect.apply(nothing, undefined, list);
  nothing.apply(undefined, list);
  nothing(...list);
  Reflect.apply(counted, undefined, list);
  counted.apply(null, list);
  counted(...list);
  const that = { tag: "that" };
  say(
    length,
    calls - before,
    Reflect.apply(whoIsThis, that, list),
    whoIsThis.apply(that, list),
    Reflect.apply(whoIsThis, undefined, list),
  );
  say(
    length,
    [...Reflect.apply(steps, undefined, list)],
    [...steps.apply(undefined, list)],
    await Reflect.apply(later, undefined, list),
    await later(...list),
  );
  say(
    length,
    Reflect.apply(countsArguments, undefined, list),
    rest.apply(undefined, list),
    Reflect.apply(first, undefined, list),
    Reflect.apply(evaluates, undefined, list),
    evaluatesInArrow.apply(undefined, list),
  );
  try {
    Reflect.apply(throwing, undefined, list);
  } catch (e) {
    say(length, e.message, /\n\s+at /.test(e.stack));
  }
}

// Lists whose elements somebody watches, or that are no plain arrays.
const watched = [];
const proxy = new Proxy([1, 2, 3], {
  get(target, key) {
    watched.push(String(key));
    return target[key];
  },
});
Reflect.apply(nothing, undefined, proxy);
nothing.apply(undefined, proxy);
say(watched.join());
const getters = [1, , 3];
Object.defineProperty(getters, 1, {
  get() {
    watched.push("getter");
    return 2;
  },
});
Reflect.apply(nothing, undefined, getters);
counted.apply(undefined, getters);
say(watched.length);
const arrayLike = {
  get length() {
    watched.push("length");
    return 100;
  },
  get 0() {
    watched.push("zero");
    return 1;
  },
};
Reflect.apply(nothing, undefined, arrayLike);
counted.apply(undefined, arrayLike);
say(watched.length);
for (const list of [
  new Uint8Array(100),
  "text",
  { length: 3 },
  new Array(100),
  [1.5, , 2.5],
  [, , ,],
  Object.freeze([1, 2, 3]),
  (function () {
    return arguments;
  })(1, 2, 3),
])
  say(
    of(
      (() => {
        try {
          return String(Reflect.apply(counted, undefined, list));
        } catch (e) {
          return e;
        }
      })(),
    ),
    of(
      (() => {
        try {
          return String(counted.apply(undefined, list));
        } catch (e) {
          return e;
        }
      })(),
    ),
  );
for (const list of [undefined, null, 1, true, Symbol.iterator]) {
  try {
    say(Reflect.apply(counted, undefined, list));
  } catch (e) {
    say(e.name);
  }
  try {
    say(counted.apply(undefined, list));
  } catch (e) {
    say(e.name);
  }
}
for (const callee of [undefined, null, 1, {}, class {}])
  try {
    say(Reflect.apply(callee, undefined, proxy));
  } catch (e) {
    say(e.name, watched.length);
  }

// A list too long for any stack.
const tooLong = new Array(3_000_000).fill(0);
for (const call of [
  () => Reflect.apply(nothing, undefined, tooLong),
  () => nothing.apply(undefined, tooLong),
  () => nothing(...tooLong),
  () => Reflect.apply(counted, undefined, tooLong),
  () => Reflect.apply(steps, undefined, tooLong),
  () => Reflect.apply(later, undefined, tooLong),
])
  try {
    say("no error", String(call()));
  } catch (e) {
    say(of(e), /\n\s+at /.test(e.stack));
  }

// Callees that nobody knows at the call, with long lists. A parameter with a default does not count to a function's length.
const calls1 = function (callee = () => "default") {
  return callee();
};
const calls2 = function (callee = () => "default", other = () => "other") {
  return callee() + other();
};
const holds = held => () => held;
class Made {
  constructor() {
    this.made = new.target === Made;
  }
  static none() {
    return this === Made;
  }
  #hidden = 7;
  hidden() {
    return this.#hidden;
  }
  get none() {
    return "getter";
  }
}
const numberOnly = function () {
  return arguments.length;
};
const numberInLoop = function () {
  let sum = 0;
  for (let at = 0; at < arguments.length; at += 7) sum += arguments.length;
  return sum;
};
const given = new Array(100).fill(() => "given");
const unknown = [
  numberOnly,
  numberInLoop,
  function () {
    return nothing.length + arguments.length;
  },
  calls1,
  calls2,
  holds("held"),
  nothing,
  whoIsThis,
  steps,
  later,
  countsArguments,
  rest,
  first,
  evaluates,
  Made.none,
  Math.max,
  calls1.bind(null),
  calls1.bind(null, () => "bound"),
  new Proxy(nothing, { apply: (target, self, list) => list.length }),
  (...all) => all.length,
  ({ length }) => length,
  function () {
    return (() => arguments.length)();
  },
  async (a = 1) => typeof a,
  function* (a) {
    yield typeof a;
  },
  Object.assign(() => "with properties", { a: 1 }),
];
const from = JSON.parse("[" + "0,".repeat(99) + "0]");
for (const callee of unknown) {
  const answers = [];
  for (const list of [given, from, [, ...from], from.map(x => x + 0.5), new Array(100)])
    for (const call of [
      () => Reflect.apply(callee, undefined, list),
      () => callee.apply(undefined, list),
      () => callee(...list),
    ]) {
      try {
        let answer = await call();
        if (answer && typeof answer === "object" && typeof answer.next === "function") answer = [...answer].join("+");
        answers.push(typeof answer === "function" ? "function" : String(answer));
      } catch (e) {
        answers.push(e.name);
      }
    }
  say(answers.join());
}
try {
  Reflect.apply(Made, undefined, from);
} catch (e) {
  say(e.name);
}
const made = new Made();
say(Reflect.construct(Made, from).made, Reflect.apply(made.hidden, made, from), Reflect.apply(Made.none, Made, from));
console.log(lines.join("\n"));
