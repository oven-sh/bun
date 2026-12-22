const out = [];
const show = v =>
  Object.is(v, -0)
    ? "-0"
    : typeof v === "bigint"
      ? v + "n"
      : typeof v === "symbol"
        ? "symbol"
        : typeof v === "function"
          ? "function"
          : v instanceof Error
            ? v.name + ":" + v.message
            : typeof v === "object" && v !== null
              ? Array.isArray(v)
                ? "[" + v.map(show).join() + "]"
                : "{" +
                  Object.keys(v)
                    .map(k => k + ":" + show(v[k]))
                    .join() +
                  "}"
              : typeof v === "string"
                ? JSON.stringify(v)
                : String(v);
function log(...v) {
  if (out.length < 4000) out.push(v.map(show).join(" "));
}
let state = 0,
  saved = null;
const kept = [];
const list = JSON.parse("[3,1,4,1,5,9,2,6]"),
  mixed = JSON.parse('[1,"a",null,2.5,[7]]');
const map = new Map([
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["d", 4],
  ]),
  set = new Set([2, 3, 5, 7]);
function* range(a, b) {
  for (let k = a; k < b; k++) yield k;
  return "end";
}
function* talk(n) {
  let t = n;
  while (t < n + 5) {
    const got = yield t;
    t += got === undefined ? 1 : 2;
  }
  return t;
}
function* guarded(n) {
  try {
    yield n;
    yield n + 1;
    if (n === 2) throw new Error("gen " + n);
    yield n + 2;
  } finally {
    state++;
    log("finally", n);
  }
}
function* over(vs) {
  yield* vs;
}
const written = n => {
  let k = 0;
  return {
    next() {
      k++;
      return { value: n + k, done: k > 3 };
    },
  };
};
const watched = n => {
  let k = 0;
  return {
    next() {
      k++;
      const at = k;
      return {
        get done() {
          log("done", at);
          return at > 3;
        },
        get value() {
          log("value", at);
          return n + at;
        },
      };
    },
  };
};
const sharing = n => {
  let k = 0;
  const one = { value: n, done: false };
  return {
    next() {
      one.value = n + ++k;
      one.done = k > 4;
      saved = one;
      return one;
    },
  };
};
const passing = it => ({
  next(v) {
    const r = it.next(v);
    saved = r;
    return r;
  },
});
const handing = it => ({
  next(v) {
    return it.next(v);
  },
});
const odd = (n, answers) => {
  let k = 0;
  return {
    next() {
      return answers[Math.min(k++, answers.length - 1)];
    },
  };
};
const proxied = it =>
  new Proxy(it, {
    get(t, key) {
      log("get", String(key));
      const v = t[key];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });

function drain(it, most) {
  let s = "";
  for (let r = it.next(); !r.done && most-- > 0; r = it.next()) s += show(r.value);
  return s;
}
function zip(a, b) {
  const pairs = [];
  for (let n = 0; n < 6; n++) {
    const p = a.next(),
      q = b.next();
    if (p.done || q.done) break;
    pairs.push([p.value, q.value]);
  }
  return pairs;
}
function take(it, n) {
  const taken = [];
  let r = it.next();
  while (!r.done && taken.length < n) {
    taken.push(r.value);
    r = it.next();
  }
  return taken;
}
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(drain(mixed.values(), 5), total);
    let n = 0;
    const it = new Set([x, 1, 2]).values();
    let r = it.next();
    if (r.value === 2) state++;
    total += Number(r.value) || 1;
    if (typeof r === "object") total++;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    0,
    total,
    state,
    later.map(g => g()),
  );
}
function f1(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = "text"[Symbol.iterator](),
      other = range(x & 3, 4 + (x & 3));
    let n = 0;
    let r = it.next();
    while (n++ < 8) {
      try {
        r = it.next();
        if (n === 4) throw new Error("in");
      } catch (error) {
        log(error.message);
        r = other.next();
      } finally {
        total++;
      }
      if (n === 3) {
        state++;
      }
      total += (r ?? one).value === 3 ? 2 : 1;
      if (r.value === 2) state++;
      if (r.done) break;
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    1,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f1(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = proxied(written(1));
    let n = 0;
    let r;
    while (n++ < 9 && !(r = it.next(n)).done) {
      if (r.value === 2) state++;
      if (typeof r === "object") total++;
      total += Number(r.value) || 1;
    }
    log(r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    2,
    total,
    state,
    later.map(g => g()),
  );
}
function f3(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(zip(list.keys(), [x, 2, x + 1].values()));
    log(take(list.keys(), 3));
    let n = 0;
    const it = list.keys();
    let r = it.next();
    total += Number(r.value) || 1;
    total += (r ?? one).value === 3 ? 2 : 1;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    3,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f3(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = written(x & 3);
    let n = 0;
    for (;;) {
      const r = it.next();
      if (r.done || n++ > 8) break;
      log(Object.keys(r));
      log(r.value);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    4,
    total,
    state,
    later.map(g => g()),
  );
}
function f5(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = sharing(x & 3);
    let n = 0;
    let r = it.next();
    while (true) {
      if (r.done) {
        log("end", r.value);
        break;
      }
      if (n++ > 7) break;
      if (n === 2) {
        r = it.next();
        continue;
      }
      log(r.value);
      if (n === 2) {
        map.set("k" + state, state);
      }
      log(r.value);
      if (n > 5) break;
      r = it.next(state++);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    5,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f5(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = over(map.values());
    let n = 0;
    let r = null;
    for (let k = 0; k < 6; k++) {
      if (!r || k & 1) r = it.next(state++);
      total = (total + r.value.length) | 0;
      if (r) total++;
      log(r.value);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    6,
    total,
    state,
    later.map(g => g()),
  );
}
function f7(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = odd(0, [{ value: 1 }, null]);
    log(it.next().value, it.next(x).value, it.next().done);
    const r = it.next();
    let n = 0;
    switch (r.value) {
      case 1:
        total++;
        total++;
      case "a":
        total += 2;
        total++;
      default:
        state += 0;
    }
    log(Object.keys(r));
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    7,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f7(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(drain(list.values(), 5), total);
    let n = 0;
    const it = range(x & 3, 4 + (x & 3));
    let r = it.next();
    switch (r.value) {
      case 1:
        total++;
        total++;
      case "a":
        total += 2;
        total++;
      default:
        state += 0;
    }
    log(r.value);
    if (n > 5) total++;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    8,
    total,
    state,
    later.map(g => g()),
  );
}
function f9(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = over(map.values()),
      other = passing(set.values());
    let r = it.next();
    for (let n = 0; n < 7; n++) {
      if (n & 1) r = it.next();
      else if (n === 4) r = other.next();
      total = (total + r.value.length) | 0;
      if (r == null) log("none");
      log(r);
    }
    log(r.value, r.done);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    9,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f9(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = passing(set.values());
    let n = 0;
    let r = it.next(),
      q = it.next();
    while (!q.done && n++ < 9) {
      log(r.done, r.value);
      saved && (saved.value = 11);
      r = q;
      q = it.next(state++);
    }
    log(r.value, q.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    10,
    total,
    state,
    later.map(g => g()),
  );
}
function f11(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = proxied(written(1));
    let n = 0;
    let r;
    while (n++ < 9 && !(r = it.next(state++)).done) {
      if (r == null) log("none");
      Object.freeze(r);
    }
    log(r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    11,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f11(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = map.entries();
    let n = 0;
    let r;
    do {
      r = it.next(state++);
      total = (total + r.value.length) | 0;
      if (n > 2 && saved) saved.done = !saved.done;
      if (n > 5) break;
    } while (!r.done && n++ < 9);
    log(r?.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    12,
    total,
    state,
    later.map(g => g()),
  );
}
function f13(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = handing(list.values());
    let n = 0;
    let r = it.next();
    for (const v of list) {
      if (r.done) break;
      if (n++ > 6) break;
      if (n === 3) {
        state++;
      }
      if (typeof r === "object") total++;
      log(r.value);
      total = (total + r.value.length) | 0;
      if (v > 2) r = it.next();
    }
    log(r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    13,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f13(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = map.entries();
    let n = 0;
    let r = it.next();
    for (const v of list) {
      if (r.done) break;
      if (n++ > 6) break;
      log(r.done, r.value);
      if (n > 5) break;
      if (v > 2) r = it.next(state++);
    }
    log(r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    14,
    total,
    state,
    later.map(g => g()),
  );
}
function f15(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = over(list);
    let n = 0;
    let r = null;
    for (let k = 0; k < 6; k++) {
      if (!r || k & 1) r = it.next(n);
      total += (r ?? one).value === 3 ? 2 : 1;
      saved && (saved.value = 11);
      switch (r.value) {
        case 1:
          total++;
          break;
        case "a":
          total += 2;
          break;
        default:
          state += 0;
      }
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    15,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f15(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = sharing(x & 3);
    let n = 0;
    let r = x & 1 ? it.next() : { value: "made", done: false };
    while (!r.done && n++ < 6) {
      if (r.value === 2) state++;
      total += Number(r.value) || 1;
      log({ ...r });
      r = n === 3 ? { value: n, done: false } : it.next(n);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    16,
    total,
    state,
    later.map(g => g()),
  );
}
function f17(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = passing(set.values());
    let n = 0;
    let r = it.next(),
      q = it.next();
    while (!q.done && n++ < 9) {
      {
        const { value, done } = r;
        log(value, done);
      }
      r.value = 7;
      r = q;
      q = it.next(undefined);
    }
    log(r.value, q.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    17,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f17(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = map[Symbol.iterator]();
    let n = 0;
    let r;
    do {
      r = it.next(undefined);
      if (n === 3) {
        state++;
      }
      log(r);
      {
        const { value, done } = r;
        log(value, done);
      }
    } while (!r.done && n++ < 9);
    log(r?.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    18,
    total,
    state,
    later.map(g => g()),
  );
}
function f19(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = odd(0, [undefined]);
    let n = 0;
    for (let r = it.next(); !r.done && n++ < 9; r = it.next(state++)) {
      total += (r ?? one).value === 3 ? 2 : 1;
      if (r == null) log("none");
      Object.freeze(r);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    19,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f19(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = map.values(),
      other = passing(set.values());
    let r = it.next();
    for (let n = 0; n < 7; n++) {
      if (n & 1) r = it.next(x);
      else if (n === 4) r = other.next();
      log(r.value);
      log(r);
      log(r.value);
    }
    log(r.value, r.done);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    20,
    total,
    state,
    later.map(g => g()),
  );
}
function f21(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = guarded(x % 4);
    let n = 0;
    let before = null;
    for (let r = it.next(); !r.done && n++ < 9; r = it.next()) {
      if (before && before.value > r.value) log("down", before.value, r.value);
      {
        const { value, done } = r;
        log(value, done);
      }
      log({ ...r });
      before = r;
    }
    log(before?.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    21,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f21(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = odd(0, [{ value: 1 }, null]);
    let n = 0;
    for (let r = it.next(); !r.done && n++ < 9; r = it.next(state++)) {
      if (n === 3) {
        state++;
      }
      saved && (saved.value = 11);
      log(r.done, r.value);
      total += (r ?? one).value === 3 ? 2 : 1;
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    22,
    total,
    state,
    later.map(g => g()),
  );
}
function f23(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = list[Symbol.iterator]();
    let n = 0;
    let before = null;
    for (let r = it.next(); !r.done && n++ < 9; r = it.next(n)) {
      if (before && before.value > r.value) log("down", before.value, r.value);
      if (r == null) log("none");
      Object.setPrototypeOf(it, {
        next() {
          return { value: "proto", done: true };
        },
      });
      before = r;
    }
    log(before?.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    23,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f23(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = passing(range(0, 4));
    log(it.next().value, it.next(undefined).value, it.next().done);
    const r = it.next();
    let n = 0;
    if (r) total++;
    total = (total + r.value.length) | 0;
    if (n > 5) total++;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    24,
    total,
    state,
    later.map(g => g()),
  );
}
function f25(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = x & 1 ? range(0, 3) : map.values();
    let n = 0;
    let r = it.next();
    outer: while (!r.done && n++ < 9) {
      const first = r.value;
      let same = 0;
      while (!r.done && n++ < 30) {
        if (r.value !== first) continue outer;
        same++;
        switch (r.value) {
          case 1:
            total++;
            break;
          case "a":
            total += 2;
            break;
          default:
            state += 0;
        }
        if (r == null) log("none");
        delete r.value;
        r = it.next();
      }
      log(first, same);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    25,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f25(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = guarded(x % 4),
      other = map.values();
    let n = 0;
    let p = it.next(),
      r = other.next();
    while (!p.done && !r.done && n++ < 12) {
      if (p.value <= r.value) {
        log(p.value);
        p = it.next();
      } else {
        total += Number(r.value) || 1;
        saved && (saved.value = 11);
        r = other.next();
      }
    }
    while (!p.done && n++ < 20) {
      log("p", p.value);
      p = it.next();
    }
    while (!r.done && n++ < 30) {
      log("r", r.value);
      r = other.next();
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    26,
    total,
    state,
    later.map(g => g()),
  );
}
function f27(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = odd(0, [{ value: 1, done: false }, 5, true, "text"]),
      other = proxied(written(1));
    let n = 0;
    let p = it.next(),
      r = other.next();
    while (!p.done && !r.done && n++ < 12) {
      if (p.value <= r.value) {
        log(p.value);
        p = it.next();
      } else {
        r.value = 7;
        total += Number(r.value) || 1;
        log(r.done, r.value);
        if (n > 5) break;
        r = other.next(n);
      }
    }
    while (!p.done && n++ < 20) {
      log("p", p.value);
      p = it.next();
    }
    while (!r.done && n++ < 30) {
      log("r", r.value);
      r = other.next();
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    27,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f27(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = new Map([
      [x, x + 1],
      [x + 2, 3],
    ]).values();
    let n = 0;
    let r = it.next();
    outer: while (!r.done && n++ < 9) {
      const first = r.value;
      let same = 0;
      while (!r.done && n++ < 30) {
        if (r.value !== first) continue outer;
        same++;
        log(r.value);
        if (typeof r === "object") total++;
        total += (r ?? one).value === 3 ? 2 : 1;
        r = it.next();
      }
      log(first, same);
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    28,
    total,
    state,
    later.map(g => g()),
  );
}
function f29(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(zip(handing(range(1, 4)), odd(0, [{ value: 1 }, null])));
    log(take(handing(range(1, 4)), 3));
    let n = 0;
    const it = handing(range(1, 4));
    let r = it.next();
    if (typeof r === "object") total++;
    if (r == null) log("none");
    {
      const { value, done } = r;
      log(value, done);
    }
    if (n > 5) total++;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    29,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f29(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = x & 1 ? range(0, 3) : map.values();
    log(it.next().value, it.next(undefined).value, it.next().done);
    const r = it.next();
    let n = 0;
    map.delete("c");
    log(r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    30,
    total,
    state,
    later.map(g => g()),
  );
}
function f31(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(zip(proxied(written(1)), [x, 2, x + 1].values()));
    log(take(proxied(written(1)), 3));
    let n = 0;
    const it = proxied(written(1));
    let r = it.next();
    {
      const { value, done } = r;
      log(value, done);
    }
    later.push(() => r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    31,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f31(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = x & 1 ? range(0, 3) : map.values();
    log(it.next().value, it.next(n).value, it.next().done);
    const r = it.next();
    let n = 0;
    if (r == null) log("none");
    log(r.done, r.value);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    32,
    total,
    state,
    later.map(g => g()),
  );
}
function f33(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = passing(set.values());
    let n = 0;
    let r = x & 1 ? it.next() : { value: "made", done: false };
    while (!r.done && n++ < 6) {
      if (n === 3) {
        state++;
      }
      {
        const { value, done } = r;
        log(value, done);
      }
      r = n === 3 ? { value: n, done: false } : it.next();
    }
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    33,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f33(k % 5);
for (let x = 0; x < 9; x++) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    log(drain(handing(range(1, 4)), 5), total);
    let n = 0;
    const it = talk(x & 3);
    let r = it.next();
    if (n === 3) {
      state++;
    }
    total += Number(r.value) || 1;
    switch (r.value) {
      case 1:
        total++;
        total++;
      case "a":
        total += 2;
        total++;
      default:
        state += 0;
    }
    saved && (saved.value = 11);
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    34,
    total,
    state,
    later.map(g => g()),
  );
}
function f35(x) {
  const one = { value: 3, done: false };
  const later = [];
  let total = 0;
  try {
    const it = map.entries();
    log(it.next().value, it.next(n).value, it.next().done);
    const r = it.next();
    let n = 0;
    total += Number(r.value) || 1;
  } catch (error) {
    log(error.name, error.message);
  }
  log(
    35,
    total,
    state,
    later.map(g => g()),
  );
}
for (let k = 0; k < 12; k++) f35(k % 5);
for (const line of out) console.log(line);
console.log(state, show(kept.slice(0, 20)), show(saved));
