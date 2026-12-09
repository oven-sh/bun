// Numbers that nothing depends on. The profile is only of the first part.
const out = [];
const late = n => n > 200;
const log = [];
const spy = (name, value) => ({ valueOf: () => (log.push(name), value) });

function checksum(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    sum += i * data[i];
    sum = sum % 1000;
  }
  return data.length;
}
function sometimes(data, tells) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum = (sum + data[i] * 3) | 0;
  return tells ? sum : -1;
}
function whenThrown(data) {
  let sum = 1;
  try {
    for (let i = 0; i < data.length; i++) sum = sum * 3 + data[i].x;
  } catch {
    return sum;
  }
  return "fine";
}
function finallyTold(data) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    try {
      sum ^= data[i].x;
    } finally {
      if (data[i] === null) log.push(sum);
    }
  }
}
function pair(data) {
  let a = 1, b = 2, c = 0;
  for (let i = 0; i < data.length; i++) {
    const t = a;
    a = b - data[i];
    b = (-t) ** 1 / 3 << 1;
    c += data[i];
  }
  return c;
}
function counts(data) {
  let unused = 0, used = 0;
  for (const x of data) unused++, (used = unused + x);
  return used;
}
function captured(data) {
  let sum = 0;
  const tell = () => sum;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return tell();
}
function* resumed(data) {
  let idle = 0, sum = 0;
  for (let i = 0; i < data.length; i++) {
    idle = idle * 2 + data[i];
    sum += data[i];
    yield i;
  }
  return sum;
}
function viaArguments(a, data) {
  for (let i = 0; i < data.length; i++) a += data[i];
  return arguments[0];
}
function evaluates(data, text) {
  let sum = 0;
  for (let i = 0; i < data.length; i++) sum += data[i];
  return eval(text);
}
function branches(data) {
  let sum = 0, n = 0;
  for (let i = 0; i < data.length; i++) {
    sum += data[i];
    if (sum > 40) n++;
  }
  return n;
}
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name;
  }
};
for (let round = 0; round < (process.env.DOUGH_PROFILE ? 200 : 500); round++) {
  const odd = [0.5, "7", spy("spy" + round, 3), 1n, undefined, 2 ** 40, -0, Symbol.iterator, spy("big", 1n), NaN][round % 10];
  const data = Array.from({ length: 12 + (round % 5) }, (_, i) => (late(round) && i === round % 13 ? odd : i + (round & 7)));
  const records = data.map((x, i) => (late(round) && i === round % 17 ? null : { x }));
  out.push(
    attempt(() => checksum(data)), checksum(new Uint8Array(round)), attempt(() => sometimes(data, late(round) && round % 3 === 0)), whenThrown(records),
    attempt(() => finallyTold(records)), attempt(() => pair(data)), attempt(() => counts(data)), attempt(() => captured(data)), attempt(() => [...resumed(data)].length),
    attempt(() => viaArguments(round, data)), attempt(() => evaluates(data, late(round) ? "sum" : "0")), attempt(() => branches(data)), log.splice(0).join(),
  );
}
console.log(out.map(String).join("\n"));
