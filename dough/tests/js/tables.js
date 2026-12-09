// Short lists that have stayed as they were, until they do not
const show = v => (Object.is(v, -0) ? "-0" : String(v));
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const tables = ["[1, 2, 3]", "[1.5, -0.5, 2]", "[0, -0, NaN]", "[3e9, -1, 7]", "[[1, 0], [0, 1], [-1, 5]]", "[[1], [2, 3, 4], []]", "[{ x: 1 }, { x: 2 }]", "['a', 1, true]", "[x => x + 1, x => x * 2]", "[1, , 3]", "[null, undefined]",
  "new Float64Array([0.5, 2, 4])", "new Uint8Array(new ArrayBuffer(4, { maxByteLength: 8 }))", "Object.freeze([4, 5])", "[1, 2, 3, 4, 5, 6, 7, 8, 9]"];
const loops = ["for (let k = 0; k < T.length; k++) s += ':' + T[k];", "for (let k = T.length - 1; k >= 0; k--) s = (s | 0) * 3 + (T[k] | 0);", "for (const v of T) s += i % (+v || 1);", "for (const [a, b] of T) s += ':' + a + b;",
  "for (const v of T) s += v.x;", "for (const f of T) s += f(i);", "for (let k = 0; k < T.length; k++) s += T[k][0] + T[k].length;", "s += T[0] + ':' + T[1] + T.length;", "T.forEach(v => { s += ':' + v; });",
  "for (let k = 0; k < 3; k++) { const v = T[k], w = T[2 - k]; if (v === w) continue; if (typeof v === 'number' && v > i) s += v * 2 - i; else if (typeof w === 'number') s += w + k; else s += ':' + typeof v + typeof w; if (i === at && k === 1) change(T); }",
  "for (const [a, b] of T) { const x = i + a, y = i - b; if (x < 0 || y < -3 || x >= 3 || y >= 3) continue; const k = y * 4 + x; if (k === 5 || k === at) continue; s += k * 3 + (x ^ y) + Math.abs(x - y); }",
  "for (const v of T) { s += ':' + v; if (i === at) change(T); }", "for (let k = 0; k < T.length && k < 12; k++) { if (i === at) change(T); s += ':' + T[k]; }", "for (const [a, b] of T) { s += ':' + a + b; if (i === at && s.length < 200) change(T); }"];
const changes = ["", "t[0] = 9;", "t[1] = 'z';", "if (t.length < 11) t.push(6);", "t.pop();", "t.length = 1;", "t.reverse();", "delete t[0];", "t[0][0] = 8;", "t[0].x = 7;", "t[0][Symbol.iterator] = function* () { yield 5; };",
  "t[Symbol.iterator] = function* () { yield [3, 4]; };", "t.buffer.resize(2);", "Object.defineProperty(t, 0, { get: () => 2 });", "t[0] = 2.0 + 0.5 - 0.5;", "t.shift();"];
let serial = 0;
for (const table of tables) {
  const all = [];
  for (const loop of loops) {
    for (const change of changes) {
      const [run, alter] = new Function(`/* ${++serial} */ const T = ${table}; const change = t => { try { ${change} } catch {} };
        return [(n, at) => { let s = 0; for (let i = 0; i < n; i++) { ${loop} } return s; }, () => change(T)];`)();
      for (let r = 0; r < 14; r++) {
        if (r === 12) alter();
        try { all.push(show(run(4, r === 10 ? 2 : -1))); } catch (e) { all.push(e.name); }
      }
    }
  }
  console.log(table, hash(all.join()));
}

const writes = ["o[0] = i + 9;", "o[1] = 'w';", "o[0] = true;", "o[0] = 0.5 + i;", "if (o.length < 9) o.push(i);", "o.pop();", "o.shift();", "o.length = 1;", "o.length = 0;", "o[o.length] = i;", "o.reverse();", "o.splice(0, 1);", "o.fill(3);", "o.unshift(i);",
  "delete o[0];", "[o[0], o[1]] = [o[1], o[0]];", "rows[i & 1][0] = i;", "{ const t = o; o = p; p = t; o[0] = i; }", "box.list[0] = i;", "o[0]++;"];
const reads = ["for (const [a, b] of T) { s += ':' + a + b; W }", "for (let k = 0; k < T.length && k < 9; k++) { W s += ':' + T[k][0] + T[k].length; }", "W for (const v of T) s += ':' + v;", "s += ':' + T[0][0] + T.length; W s += T[0][0] + ':' + T[1];"];
for (const write of writes) {
  const all = [];
  for (const read of reads) {
    for (const which of ["T", "T[0]", "T[1]"]) {
      const [run, alias] = new Function(`/* ${++serial} */ const T = [[1, 0], [0, 1], [-1, 5]];
        return [(n, o, p, rows, box) => { let s = ""; for (let i = 0; i < n; i++) { ${read.replaceAll("W", `if (s.length < 150) { ${write} }`)} } return s; }, () => ${which}];`)();
      for (let r = 0; r < 16; r++) {
        const o = r === 12 ? alias() : [7, 8];
        try { all.push(run(3, o, r === 14 ? alias() : [5, 6], [[1], o], { list: o })); } catch (e) { all.push(e.name); }
      }
    }
  }
  console.log(write, hash(all.join()));
}

for (const [there, back] of [["T[1][0] = i + 9;", "T[1][0] = 0;"], ["T.push([3, i]);", "T.pop();"], ["T[0] = [i, i];", "T[0] = first;"], ["T.length = 2;", "T[2] = last;"], ["T[0].reverse();", "T[0].reverse();"], ["T[2][1]++;", "T[2][1]--;"], ["T.shift();", "T.unshift(first);"]]) {
  const all = [];
  for (const read of reads) {
    const run = new Function(`/* ${++serial} */ const T = [[1, 0], [0, 1], [-1, 5]], first = T[0], last = T[2];
      return n => { let s = ""; for (let i = 0; i < n; i++) { ${read.replaceAll("W", "")} ${there} ${read.replaceAll("W", "")} ${back} } return s; };`)();
    for (let r = 0; r < 16; r++) all.push(run(3));
  }
  console.log(there, hash(all.join()));
}

const lists = ["[[1, 0], [0, 1], [-1, 5]]", "[[1], [2, 3, 4], []]", "[[i, 1], [2, n]]", "[[1, , 2], [, 3]]", "[[1, 2], 'ab']", "[[1, 2], null]"];
const uses = ["for (const [a, b] of D) { L }", "for (let d = 0; d < D.length; d++) { const a = D[d][0], b = D[d][1]; L }", "for (let d = 0; d < 2; d++) { const a = D[d][0], b = D[1 - d][1]; L }", "for (const [a, b] of D) { if (i === 1) D[1][0] = 9; L }",
  "for (const [a, b] of D) { if (i === 1 && D.length < 5) D.push([4, 4]); L }", "for (let d = 0; d < 2; d++) { const a = D[d][0], b = D[d][1]; if (i === 2) keep.push(D); L }"];
const long = "const x = i + a, y = i - b; if (x < 0 || y < -3 || x >= 4 || y >= 4) continue; const k = y * 4 + x; if (k === 5) continue; s += k * 3 + (x ^ y) + Math.abs(x - y) + ':';";
for (const list of lists) {
  const all = [];
  for (const use of uses) {
    for (const [ahead, within] of [[`let i = 0; const D = ${list};`, ""], ["let i = 0;", `const D = ${list};`]]) {
      const run = new Function("n", `/* ${++serial} */ const keep = []; let s = ""; ${ahead} for (; i < n; i++) { ${within} ${use.replace("L", long)} } return s + keep.join();`);
      for (let r = 0; r < 14; r++) try { all.push(run(r & 3)); } catch (e) { all.push(e.name); }
    }
  }
  console.log(list, hash(all.join()));
}

const homes = ["return (n, D) => { let s = ''; for (let i = 0; i < n; i++) { U } return s; };", "return (n, d) => { const o = { D: d }; keep.it = o; let s = ''; for (let i = 0; i < n; i++) { const D = o.D; U if (i === 1 && n === 3) o.D = [[9, 9], [8, 8]]; } return s; };",
  "class G { constructor(d) { this.D = d; } run(n) { let s = ''; for (let i = 0; i < n; i++) { const D = this.D; U } return s; } } return (n, d) => new G(d).run(n);", "const one = (i, D) => { let s = ''; U return s; }; return (n, D) => { let s = ''; for (let i = 0; i < n; i++) s += one(i, D); return s; };"];
for (const home of homes) {
  const all = [];
  for (const use of uses) {
    const run = new Function(`/* ${++serial} */ const keep = []; ${home.replace("U", use.replace("L", long))}`)(), usual = [[1, 0], [0, 1], [-1, 5]];
    for (let r = 0; r < 24; r++) try { all.push(run(r & 3, r === 14 ? [[1, 0], [0, 1], [-1, 5]] : r === 18 ? [[2, 2], [3, 3]] : r === 22 ? null : usual)); } catch (e) { all.push(e.name); }
  }
  console.log(home.slice(0, 40), hash(all.join()));
}

const counts = [0, 0, 0], scratch = [0, 0], state = [1, 2, 3, 4];
const count = n => { counts.fill(0); for (let i = 0; i < n; i++) counts[i % 3]++; return counts[0] * 100 + counts[1] * 10 + counts[2]; };
const put = (to, a, b) => { to[0] = a; to[1] = b; };
const viaOther = n => { let s = 0; for (let i = 0; i < n; i++) { put(scratch, i, n); s += scratch[0] + scratch[1]; } put(scratch, 0, 0); return s; };
const next = () => { const t = state[0] ^ (state[0] << 11); state[0] = state[1]; state[1] = state[2]; state[2] = state[3]; return (state[3] = state[3] ^ (state[3] >>> 19) ^ t ^ (t >>> 8)); };
let sum = 0;
for (let r = 0; r < 3000; r++) sum = (sum * 31 + count(r & 7) + viaOther(r & 7) + next()) | 0;
console.log(sum);
