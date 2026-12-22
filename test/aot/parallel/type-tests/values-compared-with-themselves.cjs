// Every value is compared with itself and with every other by ===, !==, == and !=: where it is written, out of lists, through joins, loops, switches, fields and parameters.
var f64 = new Float64Array(4),
  bits = new BigUint64Array(f64.buffer);
bits[0] = 0xfff8000000000001n;
bits[1] = 0x7ff8000000000000n;
f64[2] = 1;
f64[3] = -0;
var two = process.argv.length > 0 ? "b" : "c",
  one = process.argv.length > 0 ? 1 : 2,
  O = { p: 1 },
  P = { p: 1 },
  F = function () {
    return 1;
  },
  S = Symbol("s"),
  T = Symbol.for("t"),
  L = [1, NaN],
  parsed = JSON.parse("[1, 0.5, 70000, -0]");
function rope(a) {
  return "a" + a;
}
function pass(x) {
  return x;
}
var unknown = globalThis.nothing || pass;
function told(v) {
  return v === undefined
    ? "u"
    : v === null
      ? "n"
      : typeof v === "symbol"
        ? "sym"
        : typeof v === "object" || typeof v === "function"
          ? typeof v
          : Object.is(v, -0)
            ? "-0"
            : typeof v + String(v);
}
var out = [];
function say(v) {
  out.push(v === true ? "T" : v === false ? "F" : told(v));
}
var c = process.argv.length > 0,
  captured,
  h1 = { v: 0 };
function isnan(v) {
  return v !== v;
}
function same(a, b) {
  return a === b || (a !== a && b !== b);
}
function w0(i) {
  var x = NaN,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w1(i) {
  var x = 0 / 0,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w2(i) {
  var x = f64[0],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w3(i) {
  var x = f64[1],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w4(i) {
  var x = Math.sqrt(-1),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w5(i) {
  var x = parseFloat("x"),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w6(i) {
  var x = Number(undefined),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w7(i) {
  var x = -0,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w8(i) {
  var x = 0,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w9(i) {
  var x = f64[3],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w10(i) {
  var x = parsed[3],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w11(i) {
  var x = 1,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w12(i) {
  var x = f64[2],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w13(i) {
  var x = parsed[0],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w14(i) {
  var x = 0.5 + 0.5,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w15(i) {
  var x = one,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w16(i) {
  var x = 0.5,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w17(i) {
  var x = parsed[1],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w18(i) {
  var x = 70000,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w19(i) {
  var x = parsed[2],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w20(i) {
  var x = 2147483647,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w21(i) {
  var x = 2147483648,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w22(i) {
  var x = 4294967296.5,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w23(i) {
  var x = Infinity,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w24(i) {
  var x = "ab",
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w25(i) {
  var x = rope(two),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w26(i) {
  var x = Object.keys({ ab: 1 })[0],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w27(i) {
  var x = "xab".slice(1),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w28(i) {
  var x = "",
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w29(i) {
  var x = "1",
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w30(i) {
  var x = "NaN",
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w31(i) {
  var x = 10n,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w32(i) {
  var x = BigInt(10),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w33(i) {
  var x = 5n + 5n,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w34(i) {
  var x = undefined,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w35(i) {
  var x = null,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w36(i) {
  var x = void 0,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w37(i) {
  var x = true,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w38(i) {
  var x = false,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w39(i) {
  var x = O,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w40(i) {
  var x = P,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w41(i) {
  var x = F,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w42(i) {
  var x = S,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w43(i) {
  var x = T,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w44(i) {
  var x = Symbol.for("t"),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w45(i) {
  var x = L,
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w46(i) {
  var x = new Number(NaN),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w47(i) {
  var x = unknown(NaN),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w48(i) {
  var x = unknown(1),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w49(i) {
  var x = unknown("ab"),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w50(i) {
  var x = unknown(undefined),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w51(i) {
  var x = unknown(0.5),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w52(i) {
  var x = pass(NaN),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w53(i) {
  var x = pass(1),
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w54(i) {
  var x = L[1],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
function w55(i) {
  var x = L[0],
    y = c ? x : 0,
    z = 0;
  say(x === x);
  say(x !== x);
  say(x == x);
  say(x != x);
  say(y === x);
  if (x === x) z++;
  while (x !== x && z < 3) z++;
  say(z);
  switch (x) {
    case x:
      say("x");
      break;
    default:
      say("d");
  }
  h1.v = x;
  captured = x;
  say(h1.v === h1.v);
  say(captured !== captured);
  say(isnan(x));
  say(same(x, y));
  say([x].includes(x));
  say([x].indexOf(y));
  say(typeof x === "number" && x !== x);
  try {
    say((x | 0) == x);
    say(+x === x);
  } catch (e) {
    say(e.constructor.name);
  }
}
var values = [
  NaN,
  0 / 0,
  f64[0],
  f64[1],
  Math.sqrt(-1),
  parseFloat("x"),
  Number(undefined),
  -0,
  0,
  f64[3],
  parsed[3],
  1,
  f64[2],
  parsed[0],
  0.5 + 0.5,
  one,
  0.5,
  parsed[1],
  70000,
  parsed[2],
  2147483647,
  2147483648,
  4294967296.5,
  Infinity,
  "ab",
  rope(two),
  Object.keys({ ab: 1 })[0],
  "xab".slice(1),
  "",
  "1",
  "NaN",
  10n,
  BigInt(10),
  5n + 5n,
  undefined,
  null,
  void 0,
  true,
  false,
  O,
  P,
  F,
  S,
  T,
  Symbol.for("t"),
  L,
  new Number(NaN),
  unknown(NaN),
  unknown(1),
  unknown("ab"),
  unknown(undefined),
  unknown(0.5),
  pass(NaN),
  pass(1),
  L[1],
  L[0],
];
function pairs() {
  for (var i = 0; i < values.length; i++) {
    var line = "";
    for (var j = 0; j < values.length; j++) {
      var x = values[i],
        y = values[j];
      line += (x === y ? 1 : 0) + (x !== y ? 2 : 0) + (x == y ? 4 : 0) + (x != y ? 8 : 0);
    }
    say(line);
  }
}
function itself() {
  for (var i = 0; i < values.length; i++) {
    var x = values[i];
    say(x === x);
    say(x != x);
  }
  for (const v of [1, NaN, "x", undefined]) {
    say(v === v);
    say(v !== v);
    say(v == v);
  }
  var s = 0;
  for (var n = 0; n < 5; n++) {
    s = n === 3 ? s / 0 - s / 0 : s + n;
    say(s === s);
  }
}
function classes() {
  class K {
    constructor(v) {
      this.v = v;
    }
    same() {
      return this.v === this.v;
    }
  }
  for (var v of [1, NaN, 0.5]) say(new K(v).same());
  for (var w of ["a", "b"]) say(new K(w).same());
}
for (var turn = 0; turn < 2; turn++) {
  w0(turn);
  w1(turn);
  w2(turn);
  w3(turn);
  w4(turn);
  w5(turn);
  w6(turn);
  w7(turn);
  w8(turn);
  w9(turn);
  w10(turn);
  w11(turn);
  w12(turn);
  w13(turn);
  w14(turn);
  w15(turn);
  w16(turn);
  w17(turn);
  w18(turn);
  w19(turn);
  w20(turn);
  w21(turn);
  w22(turn);
  w23(turn);
  w24(turn);
  w25(turn);
  w26(turn);
  w27(turn);
  w28(turn);
  w29(turn);
  w30(turn);
  w31(turn);
  w32(turn);
  w33(turn);
  w34(turn);
  w35(turn);
  w36(turn);
  w37(turn);
  w38(turn);
  w39(turn);
  w40(turn);
  w41(turn);
  w42(turn);
  w43(turn);
  w44(turn);
  w45(turn);
  w46(turn);
  w47(turn);
  w48(turn);
  w49(turn);
  w50(turn);
  w51(turn);
  w52(turn);
  w53(turn);
  w54(turn);
  w55(turn);
  pairs();
  itself();
  classes();
  console.log(out.join(" "));
  out.length = 0;
}
