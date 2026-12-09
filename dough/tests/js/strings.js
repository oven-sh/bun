// Prints the same in every engine.
let seed = 1;
function rnd(n) { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; }
const atoms = ["a", "b", "ab", "abc", " ", "\n", "0", "é", "ÿ", "Ā", "中", "😀", "\ud800", "\udc00", '"', "\\", "%", "$", "&", "aaaaaaaa", "abababab", "\0", "\x7f", "\x80"];
function fresh() { let s = ""; for (let i = rnd(12); i > 0; i--) s += atoms[rnd(rnd(3) === 0 ? atoms.length : 7)]; return s; }
const pool = [];
for (let i = 0; i < 16; i++) pool.push(fresh());
const any = () => pool[rnd(pool.length)];
const index = s => [0, -1, s.length, s.length + 1, rnd(s.length + 1), -rnd(s.length + 1), rnd(s.length + 1) + 0.5, undefined, NaN, Infinity][rnd(10)];
const piece = s => { const i = rnd(s.length + 1); return s.slice(i, i + rnd(rnd(4) === 0 ? 200 : 12)); };
function hash(v) { const s = String(v); let h = s.length; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; return h; }
const makers = [
  s => s + any(), s => any() + s, s => s + s, s => s + fresh(), s => s + fresh(), s => s + "x", s => s.slice(index(s), index(s)), s => s.substring(index(s), index(s)),
  s => s.substr(index(s), index(s)), s => s.slice(1), s => s.slice(0, -1), s => s.repeat(rnd(4)), s => s.padStart(s.length + rnd(300), piece(any())),
  s => s.padEnd(s.length + rnd(300), piece(any())), s => s.trim(), s => s.trimStart(), s => s.trimEnd(), s => s.replace(piece(s), piece(any())),
  s => s.replaceAll(piece(s).slice(0, 3), piece(any()).slice(0, 4)), s => s.split(piece(s).slice(0, 2)).join(piece(any()).slice(0, 2)), s => s.toWellFormed(), s => fresh(),
  s => JSON.stringify(s), s => JSON.parse(JSON.stringify(s)), s => escape(s), s => unescape(s), s => encodeURIComponent(s.toWellFormed()), s => decodeURI(encodeURI(s.toWellFormed())),
  s => [...s].reverse().join(""), s => s.concat(any(), any()), s => `${s}|${any()}`, s => Object.keys({ [s]: 1 })[0], s => s.toUpperCase(), s => s.toLowerCase(),
];
const readers = [
  s => s.indexOf(piece(s), index(s)), s => s.indexOf(piece(any())), s => s.lastIndexOf(piece(s), index(s)), s => s.includes(piece(s), index(s)), s => s.startsWith(piece(s), index(s)),
  s => s.endsWith(piece(s), index(s)), s => s.charCodeAt(index(s)), s => s.codePointAt(index(s)), s => s.charAt(index(s)), s => s.at(index(s)), s => s[rnd(s.length + 1)],
  s => s < any(), s => s === any(), s => s === s.slice(0, 5) + s.slice(5), s => s.isWellFormed(), s => s.split(piece(s), index(s)).length, s => new Map([[s, 1]]).has(s.slice(0, 3) + s.slice(3)),
  s => Number(piece(s)), s => parseFloat(piece(s)), s => parseInt(piece(s).slice(0, 10), rnd(37)), s => s, s => s.length, s => s > s.slice(0, -1) + "b",
];
let sum = 0;
for (let round = 0; round < 60; round++) {
  for (let i = 0; i < 2000; i++) {
    const at = rnd(pool.length);
    const made = makers[rnd(makers.length)](pool[at]);
    pool[rnd(4) === 0 ? rnd(pool.length) : at] = made.length > 3000 ? made.slice(rnd(1000), 1000 + rnd(2000)) : made;
    if (rnd(3) > 0) sum = (Math.imul(sum, 33) + hash(readers[rnd(readers.length)](any()))) | 0;
  }
  console.log(round + " " + sum + " " + hash(pool.join()));
}
// Strings that share what they have been appended to.
let base = "x".repeat(300);
const kept = [];
for (let i = 0; i < 3000; i++) {
  base += String.fromCharCode(97 + (i % 26));
  if (i % 3 === 0) base.charCodeAt(i);
  if (i % 50 === 0) kept.push(base, base + "Y" + i, base + "ሴ");
  if (i % 70 === 0) kept[rnd(kept.length)].charCodeAt(0);
}
console.log(hash(kept.map(hash).join()));
console.log("ab".repeat(40000).repeat(3).length, "x".padStart(300000, "ab".repeat(40000)).length);
