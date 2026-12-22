// Map.get(), Map.has() and Set.has() in loops by elements of lists of numbers, which are undefined past the end: also whole numbers held as doubles, NaN, -0 and infinities.
function wholes(n) {
  const r = [];
  for (let i = 0; i < n; i++) r.push(i * 3);
  return r;
}
function halves(n) {
  const r = [];
  for (let i = 0; i < n; i++) r.push(i * 1.5);
  return r;
}
function quotients(n) {
  const r = [];
  for (let i = 0; i < n; i++) r.push((i * 6) / 2);
  return r;
}
function odd() {
  const r = [];
  r.push(NaN, -0, 0, Infinity, -Infinity, 2147483648, -2147483648, 2147483647, 4294967296, 1e300, 0.1 + 0.2, 5e-324);
  return r;
}
function table(size, extra) {
  const map = new Map();
  for (let i = 0; i < size; i++) map.set(i * 1.5, i);
  if (extra & 1) map.set(undefined, 1001);
  if (extra & 2) map.set(NaN, 1002);
  if (extra & 4) map.set(-0, 1003);
  if (extra & 8) map.set(Infinity, 1004);
  if (extra & 16) map.set(null, 1005);
  if (extra & 32) map.set(2147483648, 1006);
  return map;
}
function elements(size, extra) {
  const set = new Set();
  for (const key of table(size, extra).keys()) set.add(key);
  return set;
}
function integers(size, extra) {
  const map = new Map();
  for (let i = 0; i < size; i++) map.set(i, i + 1);
  if (extra & 1) map.set(undefined, 1001);
  return map;
}
function wholesGet(size, extra, turns) {
  const keys = wholes(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function wholesIntegers(size, extra, turns) {
  const keys = wholes(40),
    map = integers(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function wholesHas(size, extra, turns) {
  const keys = wholes(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (map.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function wholesInSet(size, extra, turns) {
  const keys = wholes(40),
    set = elements(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (set.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function wholesHasThenGet(size, extra, turns) {
  const keys = wholes(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    if (map.has(key)) sum = (sum * 17 + map.get(key)) | 0;
  }
  return sum;
}
function wholesChanging(size, extra, turns) {
  const keys = wholes(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
    map.set(keys[(i * 7) % 41], i);
    if (i % 5 === 4) map.delete(key);
  }
  return sum * 1000 + map.size;
}
function halvesGet(size, extra, turns) {
  const keys = halves(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function halvesIntegers(size, extra, turns) {
  const keys = halves(40),
    map = integers(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function halvesHas(size, extra, turns) {
  const keys = halves(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (map.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function halvesInSet(size, extra, turns) {
  const keys = halves(40),
    set = elements(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (set.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function halvesHasThenGet(size, extra, turns) {
  const keys = halves(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    if (map.has(key)) sum = (sum * 17 + map.get(key)) | 0;
  }
  return sum;
}
function halvesChanging(size, extra, turns) {
  const keys = halves(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
    map.set(keys[(i * 7) % 41], i);
    if (i % 5 === 4) map.delete(key);
  }
  return sum * 1000 + map.size;
}
function quotientsGet(size, extra, turns) {
  const keys = quotients(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function quotientsIntegers(size, extra, turns) {
  const keys = quotients(40),
    map = integers(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function quotientsHas(size, extra, turns) {
  const keys = quotients(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (map.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function quotientsInSet(size, extra, turns) {
  const keys = quotients(40),
    set = elements(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (set.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function quotientsHasThenGet(size, extra, turns) {
  const keys = quotients(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    if (map.has(key)) sum = (sum * 17 + map.get(key)) | 0;
  }
  return sum;
}
function quotientsChanging(size, extra, turns) {
  const keys = quotients(40),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
    map.set(keys[(i * 7) % 41], i);
    if (i % 5 === 4) map.delete(key);
  }
  return sum * 1000 + map.size;
}
function oddGet(size, extra, turns) {
  const keys = odd(),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function oddIntegers(size, extra, turns) {
  const keys = odd(),
    map = integers(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
  }
  return sum;
}
function oddHas(size, extra, turns) {
  const keys = odd(),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (map.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function oddInSet(size, extra, turns) {
  const keys = odd(),
    set = elements(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 3 + (set.has(key) ? 1 : 2)) | 0;
  }
  return sum;
}
function oddHasThenGet(size, extra, turns) {
  const keys = odd(),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    if (map.has(key)) sum = (sum * 17 + map.get(key)) | 0;
  }
  return sum;
}
function oddChanging(size, extra, turns) {
  const keys = odd(),
    map = table(size, extra);
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    const key = keys[i % 45];
    sum = (sum * 31 + (map.get(key) | 0)) | 0;
    map.set(keys[(i * 7) % 41], i);
    if (i % 5 === 4) map.delete(key);
  }
  return sum * 1000 + map.size;
}
const all = {
  wholesGet,
  wholesIntegers,
  wholesHas,
  wholesInSet,
  wholesHasThenGet,
  wholesChanging,
  halvesGet,
  halvesIntegers,
  halvesHas,
  halvesInSet,
  halvesHasThenGet,
  halvesChanging,
  quotientsGet,
  quotientsIntegers,
  quotientsHas,
  quotientsInSet,
  quotientsHasThenGet,
  quotientsChanging,
  oddGet,
  oddIntegers,
  oddHas,
  oddInSet,
  oddHasThenGet,
  oddChanging,
};
for (const name in all)
  for (const size of [0, 1, 3, 8, 9, 40, 300])
    console.log(name, size, [0, 1, 2, 4, 8, 16, 32, 63].map(extra => all[name](size, extra, 100)).join());
