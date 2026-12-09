// What stands before the head of a loop has large operands
const reads = Array.from({ length: 500 }, (_, i) => `s += o.p${i} ?? 1;`).join("");
let all = 0;
for (const before of ["o.last = s;", "s = o.last; let u = null;", "s = o.f(s);", "let u = [], w = null;"]) {
  for (const loop of ["do { s++; } while (--n > 0);", "for (;;) { s++; if (--n <= 0) break; }", "while (n-- > 0) s++;"]) {
    const f = new Function("o", "n", `let s = 0; ${reads} ${before} ${loop} return s;`);
    for (let i = 0; i < 40; i++) all += f({ last: 3, f: x => x | 0 }, 300);
  }
}
console.log(all);
