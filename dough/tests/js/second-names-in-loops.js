// An object that gets another name at the end of a round is still one object.
function tally(name, run) {
  const seen = new Map();
  for (let i = 0; i < 4000; i++) {
    const line = String(run(i));
    seen.set(line, (seen.get(line) ?? 0) + 1);
  }
  console.log(name, [...seen].join(" "));
}

function variable(n) {
  const box = { a: 1 };
  let prev = null, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    if (prev !== null) s += prev.a;
    prev = box;
  }
  return s;
}
tally("variable", () => variable(5));

function insteadOfAnother(n) {
  const box = { a: 1 };
  let prev = { a: 7 }, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    s += prev.a;
    prev = box;
  }
  return s;
}
tally("instead of another", () => insteadOfAnother(5));

function same(n) {
  const box = { a: 1 };
  let prev, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    if (prev === box) s++;
    prev = box;
  }
  return s;
}
tally("same", () => same(5));

function held(n) {
  const box = { a: 1 };
  let h = { p: null }, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    if (h.p !== null) s += h.p.a;
    h = { p: box };
  }
  return s;
}
tally("held", () => held(5));

function heldByANewOne(n, given) {
  const box = { a: 1 };
  let prev = given, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    s += prev.a;
    prev = { a: i, q: box };
  }
  return s + prev.q.a + box.a++ + prev.q.a;
}
tally("held by a new one", () => heldByANewOne(6, { a: 3, q: null }));

function list(n) {
  const row = [1, 2];
  let prev = null, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    row[0]++;
    if (prev !== null) s += prev[0];
    prev = row;
  }
  return s;
}
tally("list", () => list(5));

function scope(n) {
  let seen = 1, prev = null, s = 0;
  const get = () => seen;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    seen++;
    if (prev !== null) s += prev() + (prev === get ? 100 : 0);
    prev = get;
  }
  return s;
}
tally("scope", () => scope(5));

function ofTheCaller(box, n) {
  let prev = null, s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    if (prev !== null) s += prev.a;
    prev = box;
  }
  return s;
}
tally("of the caller", () => { const box = { a: 1 }; return ofTheCaller(box, 4) + box.a; });

function text(n) {
  let grown = "", prev = "", s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    s += prev.length;
    grown += "ab" + i;
    prev = grown;
  }
  return s + grown + prev;
}
tally("text", () => text(5));

function replaced(n) {
  let box = { f: x => x + 1 }, s = box.f(1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    s += box.f(i);
    box = { f: x => x * 3 };
  }
  return s;
}
tally("replaced", () => replaced(6));

const far = { a: 50 };

function firstInAPart(n) {
  const box = { a: 1 }, h = { p: box };
  let s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    if (h.p === box) s += 100;
    h.p = far;
  }
  return s;
}
tally("first in a part", () => firstInAPart(4));

function writtenThroughAPart(n) {
  const box = { a: 1 }, h = { p: box }, other = far;
  let s = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    h.p.a = 50;
    h.p = other;
  }
  return s + box.a;
}
tally("written through a part", () => writtenThroughAPart(4));

function changesItself(n) {
  const box = { a: 1 }, row = [box, box];
  let seen = box, s = 0;
  const get = () => seen;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    box.a++;
    s += row[0].a + get().a + (row[0] === row[1] ? 7 : 0);
    row[0] = seen = far;
  }
  return s;
}
tally("changes itself", () => changesItself(4));

function otherOrder(n) {
  let box = { a: 1, b: 2 }, s = 0;
  const get = () => box;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) s += j;
    s += get().a;
    box = { b: 30, a: 400 };
  }
  return s;
}
tally("other order", () => otherOrder(4));
