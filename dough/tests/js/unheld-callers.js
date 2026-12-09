// Functions that nothing refers to while they run
const names = () => new Error().stack.split("\n").slice(2, 7).map(line => /at (?:new |async )?([\w.<>]+) \(/.exec(line)?.[1] ?? "-").join(" ");
let sink = [];
function churn(n) {
  for (let i = 0; i < n; i++) sink = [i, { i }, "t" + i];
}
function look(i) {
  churn(i % 150 === 0 ? 40000 : 3);
  return names() + "";
}
const seen = new Map();
function note(what, text) {
  const key = what + ": " + text;
  seen.set(key, (seen.get(key) ?? 0) + 1);
}
const make = {
  plain: i => function inner() { return look(i) + ""; },
  nested: i => function outer() { return (function middle() { return (function inner() { return look(i) + ""; })() + ""; })() + ""; },
  arrow: i => { const named = () => look(i) + ""; named.at = i; return named; },
  method: i => ({ act() { return look(i) + ""; } }).act,
  getter: i => function reads() { return ({ get it() { return look(i) + ""; } }).it; },
  mapped: i => function maps() { return [i].map(function each(k) { return look(k) + ""; })[0]; },
  made: i => function makes() { return new (class Once { constructor() { this.text = look(i); } })().text; },
  yields: i => function pulls() { return (function* steps() { yield look(i); })().next().value; },
  caught: i => function catches() { try { (function throws() { churn(3); throw look(i); })(); } catch (e) { return e + " | " + look(i); } },
  loops: i => function rounds() { let text = ""; for (let k = 0; k < 40; k++) if (k === 39) text = look(i); return text; },
  bound: i => function target() { return look(i) + ""; }.bind(null),
  applied: i => function applies() { return Reflect.apply(function given() { return look(i) + ""; }, null, []) + ""; },
};
function drive(what, i) {
  return make[what](i)() + "";
}
for (let i = 1; i <= 600; i++) for (const what in make) note(what, drive(what, i));

Error.prepareStackTrace = (e, sites) => sites.slice(1, 4).map(s => s.getFunctionName()).join(" ");
for (let i = 0; i < 150; i++) note("sites", (function one() { return (function two() { churn(i % 50 ? 3 : 40000); return (function three() { return new Error().stack; })() + ""; })() + ""; })());
Error.prepareStackTrace = undefined;

(async function later() {
  for (let i = 1; i <= 300; i++) note("awaits", await (async function waits() { await null; return look(i).split(" ").slice(0, 2).join(" "); })());
  for (const [key, count] of seen) console.log(key, count);
})();
