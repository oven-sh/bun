// A long literal of data has to mean what it means when it is short.
const show = (v, seen = new Set()) => {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "string") return JSON.stringify(v).replace(/[^ -~]/g, c => "\\u" + c.charCodeAt(0).toString(16));
  if (typeof v === "bigint") return v + "n";
  if (typeof v === "function") return "function";
  if (v === null || typeof v !== "object") return String(v);
  if (v instanceof RegExp) return String(v);
  if (seen.has(v)) return "again";
  seen.add(v);
  const proto = Object.getPrototypeOf(v);
  const head = proto === Object.prototype ? "" : proto === Array.prototype ? "array " + v.length : proto === null ? "bare" : "heir of " + show(proto, seen);
  return head + "{" + Reflect.ownKeys(v).filter(k => k !== "length" || !Array.isArray(v)).map(k => show(String(k)) + ":" + show(v[k], seen)).join() + "}";
};
const attempt = text => {
  try {
    return show((0, eval)(text));
  } catch (e) {
    return e.name;
  }
};
const filler = '{a:1,"b":[2,"three"]},'.repeat(100) + `"${"x".repeat(33000)}",`;
const x = 5;
globalThis.x = x;
const pieces = String.raw`0|-0|1|-1|00|07|08|0.5|.5|-.5|5.|5.e3|5.e|1e3|1E+3|1e-7|1e400|-1e400|1_000|1n|-1n|0x10|-0x10|0X1f|0x|-0x0|0xffffffffffff|0xfffffffffffff|0b11|0o17|- 1|--1|+1|1.5.toFixed|12345678901234567890
true|false|null|!0|!1|!2|!01|!0.5|trueish|undefined|void 0|NaN|Infinity|x|nul|"a"|'a'|${"`a`"}|'"'|"'"|"\'"|'\"'|"\\"|"\/"|"\b\f\n\r\t\v"|"\0"|"\00"|"\01"|"\08"|"\8"|"\a"|"\x41"|"\x4"|"\xff"|"\u0041"|"\u004"|"\u{41}"|"\ud800"|"\ud83d\ude00"
"é"|"ÿ"|"€"|"😀"|"a${"\u2028"}b"|"a${"\t"}b"|"a${"\0"}b"|"a${"\x7f"}b"|"$"|"\$"|${"`${x}`"}|${"`\\${x}`"}|${"`$`"}|${"`\\``"}|${'`"`'}|"a" + "b"|"a".length|"a" "b"|/a/|() => 1|[]|{}|[,]|[1,]|[1,,]|[,1]|[1 2]|[...[1]]|[[[[]]]]
{a:1,}|{a:1,,}|{,}|{a}|{x}|{a:1,a:2}|{a:1,b:2,a:3}|{2:1,1:2,a:3}|{01:1}|{0:1}|{1.5:1}|{1e3:1}|{0x10:1}|{1n:1}|{4294967295:1,4294967294:2}|{1234567890123456789:1}|{"":1}|{'a b':1}|{"é":1}|{é:1}|{$:1,_:2}|{if:1,class:2,get:3,async:4}
{__proto__:null}|{"__proto__":null}|{'__proto__':[1]}|{"__pr\u006fto__":null}|{__proto__:1}|{__proto__:null,__proto__:null}|{["__proto__"]:1}|{__proto__x:1}|{"a\n":1}|{${"`a`"}:1}|{get a(){return 1}}|{a(){}}|{...{a:1}}|{a=1}|{length:1}|{toString:1,constructor:2}
1/*c*/|/*c*/1|1//c${"\r"}|/*@c*/1|/*#c*/1|/**/1|/***/1|/*€*/1|1//€${"\u2028"}|1//€${"\u2028"},2${"\r"}|/*/1|1/2|1${"\v"}|1${"\f"}|1${"\xa0"}|1${"\ufeff"}|1<!--c${"\r"}|${"\r"}-->c${"\r"}1|"a${"\r"}b"|${"`a\rb`"}|"a\${"\r"}b"`.split(/[|\n]/);
pieces.push("`a\nb`", '"a\nb"', '"a\\\nb"', "1//c\n", "[".repeat(60) + 1 + "]".repeat(60), "[".repeat(47) + 1 + "]".repeat(47));
let wrong = 0;
for (const piece of pieces) {
  for (const strict of ["", '"use strict";']) {
    const short = attempt(strict + "[" + piece + "][0]");
    for (const long of [`[${filler}${piece}][101]`, `[${piece},${filler}][0]`, `({k:[${filler}],v:${piece}}).v`, `(function(){return [${filler}${piece}]})()[101]`, `(()=>{const f=()=>[${filler}${piece}];f();return f()[101]})()`]) {
      const got = attempt(strict + long);
      if (got !== short && wrong++ < 20) console.log(JSON.stringify(piece), short, got, long.slice(0, 12));
    }
  }
  console.log(attempt("[" + filler + piece + "][101]"));
}
console.log(pieces.length, "pieces,", wrong, "wrong");

for (const text of [`[${"[],".repeat(20000)}] = Array(20000).fill([])`, `[${filler}] = []`, `for ([${filler}] of []);`, `([${filler}]) => 1`, `[${filler}]\n++x`, `[${filler}].length`, `({a:[${filler}]}).a[3].b[1]`, `[${filler}`, `x = [${filler}] /2/ 1`, `typeof [${filler}]`, `[${filler}]\`\``])
  console.log(attempt(text).slice(0, 40));

const module = (0, eval)(`(function (module) { return [${filler}]; })`);
const [one, two] = [module(), module()];
one[0].a = 9;
one.push(1);
console.log(one === two, one[0] === two[0], two[0].a, two.length, module()[0].a, Object.isFrozen(two), module.toString().length);
const looped = (0, eval)(`{ const all = []; for (let i = 0; i < 3; i++) all.push([${filler}]); all }`);
console.log(looped[0] === looped[1], looped[2].length);
Object.defineProperty(Object.prototype, "a", { set() { console.log("setter"); }, configurable: true });
Object.defineProperty(Array.prototype, "0", { set() { console.log("setter"); }, configurable: true });
const parse = JSON.parse;
JSON.parse = () => console.log("replaced");
console.log((0, eval)(`[${filler}]`)[0].a);
JSON.parse = parse;
delete Object.prototype.a;
delete Array.prototype[0];
console.log(show((0, eval)(`[${"1.5,".repeat(10000)}]`).slice(-2)), show((0, eval)(`[${"'x',".repeat(10000)}]`).slice(-2)), show((0, eval)(`[${"[1,2],".repeat(10000)}]`).slice(-1)));
try {
  (0, eval)(`\n\n[${filler}\n].x.y`);
} catch (e) {
  console.log(e.name, e.line);
}
