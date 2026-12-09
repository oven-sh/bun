// Variables of a module that no function and no other module sees.
import { sep } from "path";
const out = [];
try { early; } catch (e) { out.push(e.name); }
try { early = 1; } catch (e) { out.push(e.message); }
out.push(typeof hoisted, String(hoisted));
let early = 1, sum = 0, text = "", unset;
var hoisted = 2, again = 1, again = again + 1;
const { a, b: [c = 3] = [], ...rest } = { a: 1, x: 2, y: 3 }, shown = { n: 0 }, seen = { n: 0 };
for (var i = 0; i < 300000; i++) sum += i;
for (let k = 0; k < 3000; k++) text = (text + k).slice(-9), shown.n++;
const look = () => seen.n++;
for (const x of [1, 2, 3]) look(), (early += x);
out.push(early, sum, i, text, unset, hoisted, again, a, c, JSON.stringify(rest), shown.n, seen.n, sep);
let waited = 0;
for (let k = 0; k < 500; k++) waited += await k;
try { await Promise.reject(new Error("no")); } catch (e) { waited += e.message; }
for await (const x of (async function* () { yield 1; yield 2; })()) waited += x;
label: { let early = "inner"; if (early) break label; }
switch (early) { case 7: var inCase = 1; break; default: inCase = 2; }
class K { static v = sum > 0; [text] = 1; }
export { shown as default, early };
export let counted = 0;
for (let k = 0; k < 3000; k++) counted++, early++;
out.push(waited, early, inCase, K.v, Object.keys(new K()).join(), counted);
console.log(out.join("|"));
