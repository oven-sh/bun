// A loop that carries an object is entered twice in a turn of the loop around, and at one of the entries something else names the object.
const lists = JSON.parse("[[10,2,3],[1.5,2],[]]"),
  first = JSON.parse("0");
// The first turn of the loop around skips that entry.
function named(k, a) {
  let p = { x: 1, y: 2 };
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    p = { x: p.x + 1, y: p.y + j };
  }
  return q ? q.x * 1000 : p.x;
}
function namedInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += named(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(namedInTurns(3, [() => a, () => 0][first]));
function compared(k, a) {
  let p = { x: 1, y: 2 },
    n = 0;
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    if (q === p) n += 1000;
    p = { x: p.x + a[j], y: j };
  }
  return n + p.x;
}
function comparedInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += compared(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(comparedInTurns(3, [() => a, () => 0][first]));
function twice(k, a) {
  let p = { x: 1, y: 2 },
    q = k === 0 ? p : { x: 1, y: 2 };
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    p = { x: p.x, y: q.x };
    q = { x: q.x + 1, y: 0 };
  }
  return p.y * 1000 + q.x;
}
function twiceInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += twice(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(twiceInTurns(3, [() => a, () => 0][first]));
function held(k, a) {
  let p = { x: 1, y: 2 };
  const b = { o: k === 0 ? p : null };
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    p = { x: p.x + 1, y: j };
  }
  return b.o ? b.o.x * 1000 : p.x;
}
function heldInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += held(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(heldInTurns(3, [() => a, () => 0][first]));
function list(k, a) {
  let p = [1, 2];
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    p[0] += a[j];
    p = [p[0] + 1, j];
  }
  return q ? q[0] * 1000 : p[0];
}
function listInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += list(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(listInTurns(3, [() => a, () => 0][first]));
class V {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
}
function instance(k, a) {
  let p = new V(1, 2);
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    p = new V(p.x + 1, j);
  }
  return q ? q.x * 1000 : p.x;
}
function instanceInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += instance(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(instanceInTurns(3, [() => a, () => 0][first]));
function passed(k, a, o) {
  let p = k === 0 ? o : { x: 1, y: 2 };
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    p = { x: p.x + 1, y: j };
  }
  return p.x;
}
function passedInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++)
      if (k === 1 || last !== null) {
        const o = { x: 1, y: 2 };
        t += passed(k, a, o) + o.x * 1000;
      }
    last = a;
  }
  return t;
}
for (const a of lists) console.log(passedInTurns(3, [() => a, () => 0][first]));
function read(k, a) {
  let p = { x: 1, y: 2 },
    n = 0;
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    p.x += a[j];
    if (q) n += q.x;
    p = { x: p.x + 1, y: j };
  }
  return n * 1000 + p.x;
}
function readInTurns(n, source) {
  let last = null,
    t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 0; k < 2; k++) if (k === 1 || last !== null) t += read(k, a);
    last = a;
  }
  return t;
}
for (const a of lists) console.log(readInTurns(3, [() => a, () => 0][first]));
// That entry is the last.
function namedLast(k, a) {
  let p = { x: 1, y: 2 };
  const q = k === 0 ? p : null;
  for (let j = 0; j < a.length; j++) {
    p.y += a[j];
    p = { x: p.x + 1, y: j };
  }
  return p.x + p.y + (q ? q.y * 100 : 0);
}
function namedLastInTurns(n, source) {
  let t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 1; k >= 0; k--) {
      t += namedLast(k, a);
    }
  }
  return t;
}
for (const a of lists) console.log(namedLastInTurns(3, [() => a, () => 0][first]));
function passedLast(k, a, o) {
  let p = k === 0 ? o : { x: 1, y: 2 };
  let j = a.length;
  while (j-- > 0) {
    p.y = a[j] | 0;
    if (a[j] === 7) break;
    p = { x: a[j] | 0, y: p.x };
  }
  return p.x + p.y;
}
function passedLastInTurns(n, source) {
  let t = 0;
  for (let i = 0; i < n; i++) {
    const a = source(i);
    for (let k = 1; k >= 0; k--) {
      const o = { x: 1, y: 3 };
      t += passedLast(k, a, o);
      t += o.y * 100;
    }
  }
  return t;
}
for (const a of lists) console.log(passedLastInTurns(3, [() => a, () => 0][first]));
