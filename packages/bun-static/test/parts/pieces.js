// Each bit of a mode takes other blocks, which are long enough to be moved out of their function.
import { sep } from "node:path";

const out = [];
const say = (...words) => out.push(words.join(" "));
function fail(text) {
  for (let sep = 0; sep < 1; sep++) text += "!";
  throw new RangeError(text + sep);
}

function guarded(mode, a, b) {
  let [c, d] = [a + b, b + a];
  try {
    if (mode & 1) (say(a, b), (c += a), say(c, d), say(d, a, c), mode & 8 && fail(c), say(b, b));
    try {
      if (mode & 16) (say(b, a), (d += b), say(d, c), say(c, c, a), say(a, d), say(b, d), fail(d));
      if (mode & 2) (say(c, a), say(d, b), say(a, a, d), fail(a));
    } finally {
      if (mode & 4) (say(c, c), say(d, d), say(a, c, b), (c = d + c));
    }
  } catch (error) {
    (say(error.message, a), say(b, c), say(d, error.name), say(c, a, d));
    if (mode & 8) (say(a, a), say(b, b), say(c, c), say(d, d), say(a, b, c), say(d, c, b), fail(error.message));
  }
  return c + d;
}
function sums(mode) {
  let x = mode / 7;
  for (let n = 0; n < 400; n++) {
    x = -x * 0.37 + n / 1.9;
    if (mode & 2) x = Math.sqrt(x * x + 2.125) * 0.81 - Math.abs(x - 3.3) / 7.7 + Math.cbrt(-x * 1.01);
    if (mode & 8) x = Math.sqrt(x * x + 5.375) * 0.43 - Math.abs(x - 9.1) / 2.2 + Math.cbrt(-x * 4.04);
  }
  return x.toFixed(6);
}
async function* steps(mode) {
  try {
    yield await mode;
    if (mode & 1) (say(yield "a", await 1), say(yield "b", await 2), say(await 3, await 4));
    if (mode & 16) (say(yield "c", await 5), say(await 6, await 7), await Promise.reject(new Error("late")));
    if (mode & 4) for (const x of "xyz") say(yield x, await x);
  } catch (error) {
    (say(error.message, await 8), say(yield "d", await 9));
  }
}
function traced(mode) {
  const o = {};
  if (mode & 8) (say(1, o), say(2, o), say(3, o), say(4, o), Error.captureStackTrace(o, traced), say(5, o), say(6, o));
  else if (mode & 16) (say(7, o), say(8, o), say(9, o), say(10, o), Error.captureStackTrace(o), say(11, o), say(12, o));
  return o.stack?.match(/at (\w+)/)[1];
}
function all(mode) {
  const [a, b] = [`a${mode}`, `b${mode}`];
  try {
    say(guarded(mode, a, b));
  } catch (error) {
    say(error.message, a, b);
  }
  say(sums(mode), traced(mode));
}

for (const mode of process.argv.slice(2).map(Number)) {
  all(mode);
  const iterator = steps(mode);
  for await (const x of iterator) say(x);
  say((await iterator.next()).done);
}
console.log(out.join("\n"));
