// default, default check, open check
// An append may only write to a string that nothing else still sees. Each function is compared with one that joins an array.
const n = process.argv.length + 400;
const piece = k =>
  k % 97 === 96
    ? ""
    : k === 390 || k === 200
      ? "\u20ac"
      : "abcdefghijklmnopqrstuvwxyz0123456789".slice(k % 7, (k % 7) + 1 + (k % 3));
const upTo = end => Array.from({ length: end }, (_, k) => piece(k)).join("");
function expect(name, actual, expected) {
  if (actual !== expected) console.log(name, actual.length, expected.length);
}
function plain(end) {
  let s = "";
  for (let k = 0; k < end; k++) s += piece(k);
  return s;
}
function aliased(end, at) {
  let s = "",
    kept = "";
  for (let k = 0; k < end; k++) {
    if (k === at) kept = s;
    s += piece(k);
  }
  (expect("alias", kept, upTo(at)), expect("aliased", s, upTo(end)));
}
function stored(end, at) {
  let s = "";
  const all = [];
  for (let k = 0; k < end; k++) {
    if (k === at) all.push(s, s.slice(0), piece(96) + s, s + piece(96));
    s += piece(k);
  }
  for (const kept of all) expect("stored", kept, upTo(at));
}
function previous(end) {
  let s = "",
    sum = 0;
  for (let k = 0; k < end; k++) {
    const before = s;
    s += piece(k);
    sum += s.length - before.length;
  }
  if (sum !== s.length) console.log("previous");
}
function swapped(end) {
  let a = "",
    b = "";
  for (let k = 0; k < 2 * end; k++) {
    const longer = a + piece(k >> 1);
    ((a = b), (b = longer));
  }
  (expect("swapped", a, upTo(end)), expect("swapped", b, upTo(end)));
}
function forked(end) {
  let s = "";
  for (let k = 0; k < end; k++) s += piece(k);
  for (let k = 0; k < 3; k++) expect("forked", s + piece(k), [upTo(end), piece(k)].join(""));
}
function doubled(end) {
  let s = "";
  for (let k = 0; k < end; k++) s += piece(k);
  s = s + piece(1) + s;
  s += s;
  expect("doubled", s, [upTo(end), piece(1), upTo(end)].join("").repeat(2));
}
function caught(end, at) {
  let s = "";
  try {
    for (let k = 0; k < end; k++) {
      const next = s + piece(k);
      if (k === at) throw new Error();
      s = next;
    }
  } catch {
    expect("caught", s, upTo(at));
  }
}
function* steps(end) {
  let s = "";
  for (let k = 0; k < end; k += 2) ((s += piece(k)), (s += piece(k + 1)), yield s);
}
function hashed(end) {
  const known = new Set([upTo(end)]);
  let s = "";
  for (let k = 0; k < end; k++) if ((s += piece(k)) === "none" || (k % 5 === 0 && known.has(s) && !s)) break;
  if (!known.has(s)) console.log("hashed");
}
for (let end = 1; end < n; end += end < 40 ? 1 : 9) {
  expect("plain", plain(end), upTo(end));
  for (const at of [0, end >> 1, end - 1]) (aliased(end, at), stored(end, at), caught(end, at));
  (previous(end), swapped(end), forked(end), doubled(end), hashed(end));
}
[...steps(n)].forEach((s, k) => expect("yielded", s, upTo(2 * k + 2)));
console.log("done");
