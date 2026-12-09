// The first object of a function is made by a copy that does not know the function yet.
function Large(n) {
  let sum = 0;
  for (const word of String(n).split("")) sum += word.charCodeAt(0) % 7;
  for (const [key, value] of Object.entries({ a: n, b: sum })) sum += key.length + (value & 3);
  try { sum += JSON.parse("[" + n + "]")[0] & 1; } catch { sum = -1; }
  switch (sum & 3) { case 0: sum += 3; break; case 1: sum -= 2; break; default: sum ^= 5; }
  this.n = sum;
}
Large.prototype.get = function () { return this.n; };
const kinds = { usual: Large };
function make(n) { return new kinds.usual(n); }
function use(n) { return make(n).get(); }
let total = 0;
for (let i = 0; i < 20000; i++) total += use(i);
console.log(total);
function Stranger(n) { this.n = n; }
Stranger.prototype.get = function () { return "stranger " + this.n; };
kinds.usual = Stranger;
console.log(Object.getPrototypeOf(make(1)) === Stranger.prototype, use(2));
const { createHash } = require("crypto");
function tag(text) { return createHash("sha1").update(text).digest("hex"); }
let last = "";
for (let i = 0; i < 5000; i++) last = tag(last);
console.log(last);
