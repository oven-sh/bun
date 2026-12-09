// Who waits for a function is in its trace, also after it has gone on at once.
const names = e => e.stack.split("\n").slice(1, 5).map(line => line.trim().replace(/ \(.*/, "")).join(" < ");
async function fails() { await 1; throw new Error(); }
async function late(n) { await 1; if (n >= 0) throw new Error(); return 1; }
async function calls() { await 1; thrower(); }
function thrower() { throw new Error(); }
async function a(f, i) { await f(i); }
async function run(f, i) { try { await a(f, i); } catch (e) { return names(e); } }
for (const f of [fails, late, calls]) { let last = ""; for (let i = 0; i < 4000; i++) { const s = await run(f, i); if (s !== last) console.log((last = s)); } }
