// Generators that nobody sees, stepped by for-of and by next(), and changed while they are stepped.
import lib from "./lib.cjs";
function* count(n) {
  for (let i = 0; i < n; i++) yield i;
}
function* echo() {
  let t = 0;
  for (;;) t = yield t;
}
function* adds() {
  let t = 0;
  for (;;) t = (t + (yield t)) | 0;
}
function* few() {
  const a = yield "a";
  const b = yield "b" + a;
  return "c" + b;
}
function* objects(n) {
  for (let i = 0; i < n; i++) yield { valueOf: () => i };
}
function* leaf() {
  yield 1;
  yield 2;
  yield 3;
}
function* doubles(n) {
  for (let i = 0; i < n; i++) yield i + 0.5;
}
function* fails(n) {
  for (let i = 0; i < n; i++) yield i;
  throw new Error("failed");
}
function* closes(n) {
  try {
    for (let i = 0; i < n; i++) yield i;
  } finally {
    log.push("closed");
  }
}
function* delegates(n) {
  yield* count(n);
  yield* leaf();
}
function* itself() {
  yield 1;
  yield self.next().value;
}
function* collects(n) {
  for (let i = 0; i < n; i++) {
    if (i % 16 === 0) globalThis.Bun?.gc(true);
    yield [i].length + i;
  }
}
let self;
const log = [];
class Own {
  constructor(n) {
    this.n = n;
  }
  *[Symbol.iterator]() {
    for (let i = 0; i < this.n; i++) yield i;
  }
  next() {
    return { done: true, value: "own" };
  }
}
const makers = {
  count,
  echo,
  adds,
  few,
  objects,
  leaf,
  doubles,
  fails,
  closes,
  delegates,
  collects,
  own: n => new Own(n),
  list: n => Array.from({ length: n }, (_, i) => i),
  set: n => new Set([1, 2, n]),
  entries: n => new Map([[1, n]]).values(),
  method: n =>
    ({
      *m() {
        yield* leaf();
        yield n;
      },
    }).m(),
  none: () => ({}),
};
const attempt = run => {
  try {
    return run();
  } catch (e) {
    return e.constructor.name + (e.message === "failed" ? " failed" : "");
  }
};
const steps = {
  own: g => {
    g.next = () => ({ done: false, value: "own next" });
  },
  proto: g => {
    Object.setPrototypeOf(g, {
      next() {
        return { done: false, value: "proto" };
      },
    });
  },
  ended: g => {
    g.return("r");
  },
  stepped: g => {
    g.next(1);
  },
  named: g => {
    g.extra = 1;
  },
  thrown: g => {
    try {
      g.throw(new Error("x"));
    } catch {}
  },
  above: g => {
    const p = Object.getPrototypeOf(g);
    p.next = function () {
      return { done: false, value: "above" };
    };
    log.push(() => {
      delete p.next;
    });
  },
};
const tidy = () => {
  for (let i = log.length; i--;)
    if (typeof log[i] === "function") {
      log[i]();
      log.splice(i, 1);
    }
};
for (let round = 0; round < 40; round++) {
  const lines = [];
  for (const name in makers) {
    const make = makers[name],
      endless = name === "echo" || name === "adds";
    if (!endless)
      lines.push(
        name,
        attempt(() => lib.sum(make(9))),
        attempt(() => lib.byHand(make(9))),
        attempt(() => lib.until(make(9), 3)),
        attempt(() => lib.nested(make, 5)),
      );
    lines.push(
      name,
      attempt(() => lib.sends(make(9), 12)),
      attempt(() => lib.sendsAll([make(3), make(5)], 7)),
      attempt(() => lib.both(make(9), 4)),
      attempt(() => lib.throwing(make(3), 6)),
    );
    for (const how in steps) {
      if (how === "above" && name === "entries") continue;
      lines.push(
        how,
        attempt(() => lib.changes(make(9), 9, steps[how])),
      );
      tidy();
    }
  }
  self = itself();
  lines.push(
    attempt(() => lib.byHand(self)),
    attempt(() => lib.byHand((self = itself()))),
  );
  lines.push(log.length);
  log.length = 0;
  const text = lines.map(String).join(" ");
  if (round < 2 || round === 39) console.log(text);
  else {
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    console.log(h);
  }
}
