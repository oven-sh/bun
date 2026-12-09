// Sums that are cut to 32 bits in the end, where a later term is not what it has been.
const odd = [0.5, -0.25, "7", undefined, null, 2 ** 40, -(2 ** 33) - 0.5, NaN, { valueOf: () => 3 }, true, -0, 1n];
const ways = ["(h << 5) - h + l[i]", "h * 31 + l[i]", "h + c + l[i] + c", "(h >>> 0) + (c >>> 0) + l[i]", "h + l[i] + l[i ^ 1] + l[i ^ 2] + l[i ^ 3]", "h - c - l[i] - l[i ^ 1]", "(h + c) * 5 + l[i]", "h * 3 + c * 7 + l[i]",
  "h + 2147483647 + l[i]", "h + c + f(l[i])", "(t = h + c + c) + l[i] + (t > 4e9 ? 1 : 0)", "(t = h + c) + l[i] + (i === 190 ? String(t).length : 0)", "h + h + h + h + h + h + h + h + h + h + l[i]", "h + c + [h + c, l[i]][1]",
  "h + c + g(h + c, l, i)", "h + c + o.p + l[i]", "Math.imul(h, 31) + l[i]", "Math.imul(h, -77) - l[i]", "(h << 3) + l[i]", "(h << 33) - l[i]", "(h << 7) + h + l[i]", "((h >>>= 0), (h << 4) - h + l[i])"];
for (const way of ways) {
  const said = odd.map((it, k) => {
    const run = new Function("l", "f", "g", "o", `let h = 0x7ffffff0, t = 0; for (let i = 0; i < 200; i++) { const c = (i * 0x1234567) | 0x40000000; h = (${way}) | 0; } return h + "," + t; // ${k}`);
    const l = Array.from({ length: 200 }, (_, i) => (i * 0x3456789) | 0), f = v => v, g = (a, l, i) => (a + 1 + l[i]) | 0, o = { p: 0x7fffffff };
    for (let r = 0; r < 30; r++) run(l, f, g, o);
    l[150] = it;
    try { return run(l, f, g, o); } catch (e) { return e.name; }
  });
  console.log(way, said.join(" "));
}
function seen(l) { let h = 0x7fffffff, t = 0; try { for (let i = 0; ; i++) { t = h + h + i; h = (t + l[i].n) | 0; } } catch { return t; } }
for (let r = 0; r < 200; r++) if (seen([{ n: 0x7ffffffe }, { n: 5 }, { n: -7 }]) !== 4 && r === 199) console.log(seen([{ n: 1 }, { n: 0x7ffffff0 }]));
