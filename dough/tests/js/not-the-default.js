// A default value is not what has been passed
globalThis.context = { id() { return 1; }, a: 1, b: 2 };
const uses = ["(o = context) => o.id", "({ id } = context) => id", "(o = Math) => o.abs", "o => { if (o === undefined) o = context; return o.id; }", "(f = Math.abs) => f(-1)", "(o = context) => o.id()"];
const passed = ["(i * 3) & 1023", "i / 3", "i > 5", "i >>> 0", "i * 1e6", "{ other: i }", "[i]", "() => i", "'' + i", "new Number(i)", "/a/", "[i][Symbol.iterator]()", "i & 1 ? undefined : i"];
let serial = 0;
for (const use of uses) {
  const all = [];
  for (const made of passed) {
    for (const between of ["", "s += JSON.stringify(i).length;"]) {
      const f = new Function(`/* ${++serial} */ return ${use}`)();
      for (let r = 0; r < 300; r++) f();
      const run = new Function("f", `return (n, k) => { let s = 0; for (let i = 0; i < n; i++) { const j = ${made}; ${between} if (i === k) try { s += f(j) === undefined ? 1 : 2; } catch { s += 3; } } return s; }`)(f);
      all.push(run(4000, 3000) + run(4000, 3001));
    }
  }
  console.log(use, all.join());
}
