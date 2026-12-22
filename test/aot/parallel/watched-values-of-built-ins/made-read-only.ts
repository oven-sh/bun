// made read only
const k: string = JSON.parse('"env"');
const p: any = process;
const seen: unknown[] = [];
const first = process.env;
function look() {
  seen.push(process.env === first, typeof process.env, (process.env as any)?.WATCHED);
}
for (let i = 0; i < 3; i++) look();
Object.defineProperty(p, k, { writable: false });
try {
  ("use strict");
  p[k] = { WATCHED: "no" };
} catch {}
for (let i = 0; i < 3; i++) look();
console.log(seen.join());
