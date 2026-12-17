// count ms kind [stop seconds]: real CPU work, calibrated first
const [count, ms, kind, stop] = process.argv.slice(2).map(x => (isNaN(x) ? x : +x));
const spin = n => { let x = 0; for (let i = 0; i < n; i++) x = (x * 31 + i) | 0; return x; };
let per = 0; for (let i = 0; i < 5; i++) { const t = performance.now(); spin(1e6); per = Math.max(per, 1e6 / (performance.now() - t)); }
const s = { live: 0, peak: 0, done: 0 }, n = (per * ms) | 0, data = kind === "gzip" && crypto.getRandomValues(new Uint8Array(2e6));
const K = { buf() { const b = new Uint8Array(2 << 20).fill(1); return spin(n) + b[9]; }, arr() { const b = new Array(262144).fill(1); return spin(n) + b[9]; },
 obj() { const b = Array.from({ length: 50000 }, (_, i) => ({ i })); return spin(n) + b[9].i; }, str() { const b = "x".repeat(2 << 20); b.indexOf("y"); return spin(n) + b.length; }, none: () => spin(n),
 late() { spin(n / 2); const b = new Uint8Array(2 << 20).fill(1); return spin(n / 2) + b[9]; }, gzip: () => Bun.gzipSync(data).length, argon: () => Bun.password.hashSync("a"),
 sync() { const b = require("fs").readFileSync("./2m"); return spin(n) + b[9]; }, async read() { const b = await Bun.file("./2m").bytes(); return spin(n) + b[9]; },
 bar() { while (Atomics.load(s, "peak") < count); }, hbar() { const b = new Uint8Array(2 << 20).fill(1); while (Atomics.load(s, "peak") < count); return b[9]; } }[kind];
const end = () => void (Atomics.sub(s, "live", 1), Atomics.add(s, "done", 1)), t = performance.now();
const report = () => { const st = require("fs").readFileSync("/proc/self/status", "latin1"); console.log(`${parseInt(st.split("VmHWM:")[1]) >> 10}MB peak ${s.peak} done ${s.done} ${((performance.now() - t) / 1e3).toFixed(2)}s thr ${parseInt(st.split("Threads:")[1])}`); process.exit(); };
if (stop) setTimeout(report, stop * 1000);
await Promise.all(Array.from({ length: count }, () => new Thread(() => { const l = Atomics.add(s, "live", 1) + 1; for (let p; (p = s.peak) < l; ) Atomics.compareExchange(s, "peak", p, l); const r = K(); return r?.then ? r.then(end) : end(); }).asyncJoin()));
report();
