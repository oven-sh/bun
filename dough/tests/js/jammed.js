// Loops in loops, of which several rows are done at a time unless they get in each other's way. The profile is only of the first part.
const out = [];
const digest = a => { let h = 0; if (!process.env.DOUGH_PROFILE) for (let i = 0; i < a.length; i++) h = (h * 31 + (a[i] === undefined ? -7 : Math.round(a[i] * 4096) % 1000003)) % 1000000007; return h + "/" + a.length; };
const late = n => n > 60;
let seed = 1;

function relax(x, y, row, w, h, up, down) {
  for (let j = 1; j <= h; j++) {
    let a = (j - 1) * row + up, at = j * row, b = (j + 1) * row + down, last = x[at];
    ++at;
    for (let i = 1; i <= w; i++) last = x[at] = (y[at] + 0.5 * (last + x[++at] + x[++a] + x[++b])) / 3;
  }
}
function filter(to, from, t, f, row, w, h) { for (let j = 0; j < h; j++) { const p = t + j * row, q = f + j * row; let s = 1; for (let i = 0; i < w; i++) to[p + i] = s = s * 0.5 + from[q + i]; } }
function back(to, from, t, f, row, w, h) { for (let j = 0; j < h; j++) { const p = t + j * row, q = f + j * row; let s = 1; for (let i = w - 1; i >= 0; i--) to[p + i] = s = s * 0.5 + from[q + i]; } }
function upwards(to, from, t, f, row, w, h) { for (let j = h - 1; j >= 0; j--) { const p = t + j * row, q = f + j * row; let s = 1; for (let i = 0; i < w; i++) to[p + i] = s = s * 0.5 + from[q + i]; } }
function pairs(to, from, t, f, row, w, h) { for (let j = 0; j < h; j++) { let p = t + j * row, q = f + j * row, s = 1; for (let i = 0; i < w; i++, p += 2, q += 2) { s = s * 0.25 + from[q] - from[q + 1]; to[p + 1] = s; } } }
function uneven(to, from, t, f, row, w, h) { for (let j = 0; j < h; j++) { let p = t + j * row, q = f + j * row, s = 1; for (let i = 0; i < w; i++, p++, q += 2) to[p] = s = s * 0.5 + from[q]; } }
function times(to, m, v, t, row, w, h) { for (let j = 0; j < h; j++) { let s = 0; const r = j * row; for (let i = 0; i < w; i++) s += m[r + i] * v[i]; to[t + j] = s / 64; } }
function scaled(to, m, k, row, w, h) { for (let j = 0; j < h; j++) { let s = 0; const r = j * row; for (let i = 0; i < w; i++) to[r + i] = s = s * 0.5 + m[k]; } }
function rows(m, w, h, d) { for (let j = 1; j < h; j++) { const r = m[j], p = m[j - 1]; let s = r[0]; for (let i = 1; i < w; i++) r[i] = s = (s + p[i + d] + r[i + 1]) / 3; } }
function columns(m, w, h) { for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) m[i][j] = s = s * 0.5 + m[i][j + 1]; } }
function product(to, v, m, w, h, d) { for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s += v[i] * m[i][j]; to[j + d] = s / 64; } }
function products(c, a, b, w, h) { for (let r = 0; r < 3; r++) for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s += a[r][i] * b[i][j]; c[r][j] = s / 64; } }
function until(to, v, w, h, most) { for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) { s = s * 0.5 + v[i + j]; if (s > most) break; } to[j] = s; } }
function looksUp(to, from, row, w, h) { for (let j = 0; j < h; j++) { const r = j * row; let s = 0; for (let i = 0; i < w; i++) to[r + i] = s = s * 0.5 + from[(i * 5 + j) & 63]; } }
function ends(m, row, w, h, d) { for (let j = 0; j < h; j++) { const r = j * row; let s = m[r]; for (let i = 1; i < w; i++) s = s * 0.5 + m[r + i]; m[r + d] = s; } }
function total(m, row, w, h) { let t = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s = s * 0.5 + m[j * row + i]; t = t * 0.5 + s; } return t; }
function carried(m, row, w, h) { let s = 0; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) m[j * row + i] = s = s * 0.5 + m[j * row + i]; return s; }
function running(m, w, h) { let p = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) { s = s * 0.5 + m[p]; m[p++] = s; } } return p; }
function triangle(m, row, w, h) { for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w + j; i++) m[j * row + i] = s = s * 0.5 + m[j * row + i]; } }
function leaves(m, row, w, h, stop) { var s, i, j; for (j = 0; j < h; j++) { if (j === stop) break; s = j; for (i = 0; i < w; i++) m[j * row + i] = s = s * 0.5 + m[j * row + i]; if (j === stop + 3) break; } return j + " " + i + " " + s; }
function omits(m, row, w, h, mask) { for (let j = 0; j < h; j++) { if ((j & mask) === 1) continue; const r = j * row + (j & 1 ? 1 : 0); let s = 0; for (let i = 0; i < w; i++) m[r + i] = s = s * 0.5 + m[r + i]; } }
function counts(m, row, w, h, log) { for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) m[j * row + i] = s = s * 0.5 + m[j * row + i]; log.n++; } return log.n; }
function moves(m, row, w, h) { let at = 0, t = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s = s * 0.5 + m[j * row + i]; t += s; m[at] = t; at += 3; } return t + " " + at; }
function steers(m, row, w, h) { let at = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s = s * 0.5 + m[at + i]; at = (at + s) & 255; } return at; }
function asks(m, row, w, h) { let n = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s = s * 0.5 + m[j * row + i]; if (s > 9) n++; } return n; }
function sorts(m, row, w, h) { let n = 0; for (let j = 0; j < h; j++) { let s = 0; for (let i = 0; i < w; i++) s = s * 0.5 + m[j * row + i]; switch (j & 7) { case 0: n += 1; break; case 1: n += 3; break; case 2: n ^= 5; break; case 3: n += 7; break; case 4: n -= 2; break; case 5: n += 11; break; default: n += s > 9 ? 1 : 0; } } return n; }
function twice(a, b, row, w, h) { for (let j = 1; j < h; j++) { let p = j * row, q = p - row, r = p + row, s = a[p], t = b[p]; ++p; for (let i = 1; i < w; i++) { s = a[p] = (s + a[p] + a[q] + a[r]) / 4; t = b[p] = (t + b[++p] + b[++q] + b[++r]) / 4; } } }

const value = i => ((i * 37) % 101) / 8 + 0.0625;
const values = new Array(720), typed = Float64Array.from({ length: 720 }, (_, i) => value(i));
for (let i = 0; i < 720; i++) values[i] = value(i);
const plain = n => values.slice(0, n);
const fill = a => (a.set(typed.subarray(0, a.length)), a);
function kinds(T) {
  const size = T.BYTES_PER_ELEMENT;
  return [
    n => [fill(new T(n)), fill(new T(n))],
    n => { const a = fill(new T(n)); return [a, a]; },
    n => { const a = fill(new T(n)); return [a, new T(a.buffer)]; },
    (n, k) => { const a = fill(new T(n + 64)); return [new T(a.buffer, size * (k % 5), n), new T(a.buffer, size * (k % 41), n)]; },
    n => { const a = fill(new T(new SharedArrayBuffer(n * size))); return [a, new T(structuredClone(a.buffer))]; },
    n => { const a = fill(new T(n)); return [a, new (size === 8 ? Float32Array : Uint8Array)(a.buffer)]; },
  ];
}
const plains = [n => [plain(n), plain(n)], n => { const a = plain(n); return [a, a]; }, (n, k) => { const a = plain(n); a[k] = "1"; return [a, plain(n)]; }, (n, k) => [plain(n), plain(n - k * 2)]];
const parts = T => [n => [fill(new T(new ArrayBuffer(n * 8 + 64), 8, n)), fill(new T(new ArrayBuffer(n * 8 + 64), 16, n))], ...kinds(T)];
const source = [relax, filter, back, upwards, pairs, uneven, times, scaled, rows, columns, product, products, until, looksUp, ends, total, carried, running, triangle, leaves, omits, counts, moves, steers, asks, sorts, twice];

for (const makers of [plains, kinds(Float64Array), kinds(Float32Array), parts(Float64Array)]) {
  const f = new Function(source.join("\n") + `return { ${source.map(g => g.name)} } // ${out.length}`)();
  for (let round = 0; round < (process.env.DOUGH_PROFILE ? 60 : 300); round++) {
    const k = round - 61;
    const pick = (usual, list) => (late(round) ? list[((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % list.length] : usual);
    const w = pick(20 + (round & 3), [20, 20, 18, 17, 16, 3, 0, 24]), h = pick(9 + (round & 1), [8, 9, 3, 4, 5, 11, 0]), row = pick(26, [w + 2, w + 2, w + 1, w, w - 1, 1, 0, 26, 2 * w, 2 * w + 2, -w]);
    const d = pick(0, [0, 1, -1, 2, -2, w, -w, 400, ...[1, -1, 2, -2, -3].flatMap(n => [n * row, n * row + 1, n * row - 1, n * row - 3])]), e = pick(0, [0, 60, 60, 60, 1, -1]);
    const line = [];
    const run = g => { const [a, b] = pick(makers[0], makers)(640, k); let r; try { r = g(a, b); } catch (x) { r = x.name; } line.push(r, digest(a), digest(b)); };
    run((a, b) => f.relax(a, b, row, w, h, d, e));
    run((a, b) => f.relax(a, b, row, w, h, e, d));
    for (const g of [f.filter, f.back, f.upwards, f.pairs, f.uneven]) run((a, b) => g(a, b, 30 + e, 30 + e + d, row, w, h));
    run((a, b) => f.times(a, b, late(round) && k & 8 ? a : b, d, row, w, h));
    run((a, b) => f.scaled(a, b, 40 + d, row, w, h));
    run((a, b) => { const m = []; for (let j = 0; j < 12; j++) m.push(late(round) && j % 5 === k % 7 ? (k & 1 ? a : b) : makers[0](30, 0)[0]); f.rows(m, w, h, d); return m.map(digest).join(); });
    run((a, b) => { const m = []; for (let j = 0; j < 24; j++) m.push(late(round) && j % 5 === k % 7 ? a : makers[0](12, 0)[0]); f.columns(m, w, h); f.looksUp(a, b, row, w, h); return m.map(digest).join(); });
    run((a, b) => {
      const m = [];
      for (let j = 0; j < 24; j++) m.push(!late(round) || j !== k % 29 ? makers[0](30, 0)[0] : [a, b, makers[0](k % 9, 0)[0], [1, "2", 3], null][k % 5]);
      f.product(a, b, m, w, h, late(round) ? k % 3 : 0);
      f.products(late(round) && k & 4 ? m : [a, makers[0](30, 0)[0], makers[0](30, 0)[0]], late(round) && k & 8 ? [b, a, b] : m, m, w, h);
      f.until(a, b, w, h, pick(1e9, [1e9, 1, 3, 20]));
      return m.map(digest).join();
    });
    run(a => f.ends(a, row, w, h, d));
    run(a => f.total(a, row, w, h) + " " + f.total(a, row, w, h) + " " + f.asks(a, row, w, h) + " " + f.carried(a, row, w, h) + " " + f.running(a, w, h) + " " + f.triangle(a, row, w, h));
    run(a => f.leaves(a, row, w, h, pick(round % 14, [0, 1, 2, 5, -2, -3])) + " " + f.omits(a, row, w, h, pick(round & 7, [0, 1, 3])) + " " + f.counts(a, row, w, h, { n: 0 }) + " " + f.asks(a, row, w, h) + " " + f.sorts(a, row, w, h));
    run((a, b) => f.twice(a, b, row, w, h));
    run(a => f.moves(a, row, w, h) + " " + f.steers(a, row, w, h));
    out.push(line.join(" "));
  }
}
console.log(out.join("\n"));
