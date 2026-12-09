// Prints the same in every engine.
const out = typeof print === "function" ? print : console.log;
let seed = 5;
const upTo = n => (seed = (seed * 48271) % 2147483647) % n;
const PARTS = ["\\", "\\\\", "\\\\\\", '"', '\\"', "\n", "\t", "\b\f\r", "\x01", "\x1f", "u", "n", "/", "é", "\xff", "\x7f", "\xdc", "\xa2", "ab", " ".repeat(31), "x".repeat(70)];
const WRITTEN = ["\\\\", '\\"', "\\n", "\\/", "\\b\\f\\r\\t", "\\u0041", "\\u20ac", "\\\\\\\\\\\\", "\\\\u", "a", "é", "n", "y".repeat(40), "\\\\".repeat(40)];
const WRONG = ["\\x", "\\", "\n", '"', "\\u12", "\\\xee", "\\\xa2", "\\\0", "\\U0041"];
const some = (all, n) => Array.from({ length: n }, () => all[upTo(all.length)]).join("");
const SHORT = { '"': '\\"', "\\": "\\\\", "\b": "\\b", "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t" };
const quoted = s => '"' + s.replace(/["\\\0-\x1f]/g, c => SHORT[c] ?? "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")) + '"';
const LONG = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
function unquoted(s) {
  if (!/^(?:[^"\\\0-\x1f]|\\["\\\/bfnrt]|\\u[0-9a-fA-F]{4})*$/.test(s)) return null;
  return s.replace(/\\(?:u(....)|(.))/g, (all, code, c) => (code ? String.fromCharCode(parseInt(code, 16)) : (LONG[c] ?? c)));
}
let wrong = 0, refused = 0;
for (let i = 0; i < 6000; i++) {
  const few = PARTS.filter(() => upTo(3) > 0), text = "z".repeat(upTo(70)) + some(few.length ? few : PARTS, upTo(i % 50 ? 90 : 3000));
  if (JSON.stringify(text) !== quoted(text) || JSON.parse(`{"key":${quoted(text)},"rest":"${"-".repeat(upTo(90))}"}`).key !== text) wrong++;
  const inner = "z".repeat(upTo(70)) + some(WRITTEN, upTo(80)) + (upTo(4) ? "" : some(WRONG, 1)) + some(WRITTEN, upTo(40));
  let got = null;
  try {
    got = JSON.parse(`[1234567,"${inner}"${" ".repeat(upTo(90))}]`)[1];
  } catch {
    refused++;
  }
  if (got !== unquoted(inner)) wrong++;
}
out(wrong, refused);
