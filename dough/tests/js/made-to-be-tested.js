// Truth values that are only made to be tested
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const tests = ["a === null || (a.x !== b && a.y !== b)", "a !== null && a.x < b", "!(a === null || a.x > b)", "a === null ? true : a.x <= b ? false : a.y === b", "typeof b === 'number'", "(a && a.x) > 1 || b === 2", "a !== null && (a.x === b || a.y === b) && b !== 3",
  "a === null ? null : a.x > b", "a === null ? undefined : a", "a !== null && a.x / 2 < b / 3", "!(a !== null && a.x / 2 <= b / 0)", "a === null || a.x === 1 || a.x === 2 || b === 4", "b > 2 ? 1 : 0", "b > 2 ? 0 : b", "2 < b && a !== null", "b !== b || a === null"];
const uses = ["if (is(a, b)) s += 'y'; else s += 'n';", "if (!is(a, b)) continue; s += i;", "if (is(a, b)) break; s += i;", "s += is(a, b) ? i : -i;", "const t = is(a, b); if (t) s += 'y'; s += t === true;", "while (!is(a, b) && ++c < 9) b++; s += b;", "do b--; while (is(a, b) && ++c < 9); s += b;",
  "if (is(a, b) && is(a, i)) s += 'b';", "if (is(a, b) || is(a, i)) s += 'e';", "if (is(a, b) === is(a, i)) s += 's';", "if (o.is) s += 'g'; else s += 'h';", "if (is(a, b)) return s + 'r'; s += i;", "try { if (is(a, b)) throw i; s += 'k'; } catch (e) { s += e; }", "if (is(a, b)) s += odd.p; else s += odd.q;"];
let serial = 0;
for (const test of tests) {
  const all = [];
  for (const use of uses) {
    const run = new Function("list", "odd", `/* ${++serial} */ const is = (a, b) => ${test}; let s = "", c = 0;
      for (let i = 0; i < list.length; i++) { const a = list[i].a; let b = list[i].b; const o = { get is() { return ${test}; } }; ${use} } return s;`);
    const list = r => Array.from({ length: 7 }, (_, i) => ({ a: (i + r) % 3 === 0 ? null : { x: (i * r) % 5, y: (i + r) % 4 }, b: (i * 3 + r) % 5 }));
    for (let r = 0; r < 24; r++) all.push(run(list(r), r < 20 ? { p: 1, q: 2 } : { q: 3, p: 4 }));
    for (const b of [0.5, NaN, "2", undefined, null, -0]) all.push(run([{ a: { x: 1, y: 2 }, b }, { a: null, b }, { a: { y: 1, x: b }, b }], { p: 5 }));
  }
  console.log(test, hash(all.join()));
}
