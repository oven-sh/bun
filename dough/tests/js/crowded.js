// Sums that are keys, factors that are nothing but a sign, and loops with more numbers than registers
let serial = 0;
const hash = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h; };
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const make = (names, body) => new Function(`/* ${++serial} */ return (${names}) => { ${body} };`)();

const far = [0, 1, 7, 8, 2147483639, 2147483640, 2147483646, 2147483647, -1, -8, -9, -2147483648, -2147483647, 238609294, 238609295, 0.5];
for (const list of ["new Float64Array(40).fill(1.5)", "new Uint8Array(40).fill(3)", "Array(40).fill(2)", "'abcdefghijklmnopqrstuvwxyzabcdefghijklmn'"]) {
  for (const from of ["c[i]", "c[i] * 9", "c[i] | 0", "(c[i] + 1) | 0", "c[i] >>> 1", "c[i] & 0x7fffffff"]) {
    for (const use of ["l[o + 1] + '' + (o + 5)", "l[o - 1] + '' + (o - 8) + l[o + 8]", "l[(o + 8) | 0] + '' + (o + 8)", "l[(o - 8) | 0] + '' + (o - 8)", "l[o + 5] + '' + l[o] + l[o + 5] + (o + 5)", "l[o + 0] + '' + (o - 0)", "(l[o + 3] = o, o + 3) + '' + l[o + 3]"]) {
      const run = make("l, c", `let s = ""; for (let i = 0; i < c.length; i++) { const o = ${from}; s = (s + (${use})).slice(-60); } return s;`), all = [];
      for (let r = 0; r < 40; r++) all.push(run(eval(list), r < 24 ? [1, 2, 3, 2, 1, 3] : [1, 2, far[r - 24], 3]));
      console.log(list.slice(0, 16), from, use, hash(all.join()));
    }
  }
}

const odd = [NaN, 0, -0, Infinity, -Infinity, 5e-324, -1.5, 1, "2", undefined, 2 ** 53];
for (const body of ["-1 * x", "x * -1", "T[k] * x", "x * T[k] + T[8 - k]", "0 * x + T[k] * x", "(x * -1) * -1", "1 / (x * -1)"]) {
  for (const list of [Float64Array, Array]) {
    const run = new Function("show", `/* ${++serial} */ const T = [0, 1, 0, -1, 0, 1, -1, -1, 1]; return l => { let s = ""; for (const x of l) for (let k = 0; k < 9; k++) s += show(${body}); return s; };`)(show), all = [];
    for (let r = 0; r < 60; r++) all.push(run(list.from(r < 40 ? [0.5, 1.5, r + 0.25] : [0.5, odd[r % odd.length], 1.5])));
    console.log(body, list.name, hash(all.join()));
  }
}

const sum = "a * 1.5 + b * 2.5 - (3.5 - c * x) + d / 4.5 + (5.5 / (e + 6.5)) + f * x * 1.5 - g * 7.5 + h";
for (const loop of [
  `for (const x of l) s += ${sum};`, `for (let i = 0; i < l.length; i++) { const x = l[i]; for (let j = 0; j < n; j++) s += ${sum}; s *= 0.5; }`, `for (const x of l) { s += ${sum}; if (x > 2) s += far(s) * 1.5; }`,
  `for (const x of l) { try { s += ${sum}; if (x > 2) throw 1.5; } catch (y) { s -= y * 2.5; } }`, `for (const x of l) s += ${sum}; for (const x of l) s -= 1.5 * (${sum});`,
  `for (const x of l) { if (x > n) { s += ${sum}; continue; } s -= ${sum}; if (s > 1e3) break; }`, `function* each() { for (const x of l) yield ${sum}; } for (const y of each()) s += y * 1.5;`,
]) {
  const run = make("l, n, far, a, b, c, d, e, f, g, h", `let s = 0; ${loop} return s;`), all = [];
  for (let r = 0; r < 80; r++) all.push(run(Float64Array.from({ length: r % 9 }, (_, i) => i * 0.75), r % 4, v => JSON.parse("1", () => v / 3), 0.1, 0.2, 0.3, r < 60 ? 0.4 : odd[r % odd.length], 0.5, 0.6, 0.7, 0.8));
  console.log(loop.slice(0, 50), hash(all.join()));
}

for (const change of ["", "T[4] = 9", "T.push(1)", "T.length = 8", "T.reverse()", "T[8] = 'x'", "delete T[3]"]) {
  const run = new Function(`/* ${++serial} */ const T = [1, 2, 1, 2, 4, 2, 1, 2, 1], D = [-9, -8, -7, -1, 0, 1, 7, 8, 9];
    return (l, now) => { let s = 0; for (let i = 9; i < l.length - 9; i++) { if (now && i === 20) { ${change}; } for (let k = 0; k < 9; k++) { const v = l[i + D[k]]; if (v > 3) s += T[k] * v; else s -= T[k]; } } return s; };`)(), all = [];
  for (let r = 0; r < 40; r++) all.push(run(Uint8Array.from({ length: 64 }, (_, i) => (i * r) & 7), r === 30));
  console.log(change, hash(all.join()));
}
