// Numbers, slots, words of the frame and rows on both sides of what fits one byte, in code that is stitched together.
const out = [];
const EDGES = [-32769, -32768, -130, -129, -128, -127, -1, 0, 1, 15, 16, 17, 126, 127, 128, 129, 255, 256, 32767, 32768, 65535, 65536];
const often = (f, ...a) => { let r; for (let i = 0; i < 300; i++) r = f(...a); return r; };

for (const n of EDGES) {
  const sums = new Function("a", `let s = 0, t = 0, c = 0;
    for (let i = -140; i < a; i++) { s = (s + ${n}) | 0; t = ((t ^ ${n}) + (i & ${n}) - (i | ${n}) + Math.imul(i, ${n})) | 0; s = (s - ${n} * 2) | 0;
      if (i < ${n}) c++; if (i > ${n}) c += 3; if (i === ${n}) c += 1000; if (i >= ${n}) c += 7; if (i !== ${n}) c += 11; }
    return [s, t, c].join();`);
  out.push(`number ${n} ${often(sums, 140)}`);
}
for (const size of [1, 2, 11, 12, 13, 14, 15, 16, 17, 18, 40]) {
  const names = Array.from({ length: size }, (_, k) => "p" + k);
  const Made = new Function(names.map((p, k) => `this.${p} = ${k};`).join(""));
  const turn = new Function("o", `for (let i = 0; i < 20; i++) { ${names.map((p, k) => `o.${p} = (o.${p} + o.${names[(k + 1) % size]} + i) & 0xffff;`).join("")} } return o;`);
  const scoped = new Function(`let ${names.map((p, k) => `${p} = ${k}`).join()}; return () => { for (let i = 0; i < 20; i++) { ${names.map((p, k) => `${p} = (${p} + ${names[(k + 1) % size]}) & 0xffff;`).join("")} } return ${names.join("+")}; };`)();
  const many = new Function("a", `let ${names.map((p, k) => `${p} = a + ${k}, d${p} = a / ${k + 3}`).join()};
    for (let i = 0; i < 20; i++) { ${names.map((p, k) => `${p} = (${p} * 3 + ${names[(k + 1) % size]}) & 0xffff; d${p} = d${p} * 0.5 + d${names[(k + 1) % size]} * 0.25;`).join("")} }
    return [${names.join("+")}, ${names.map(p => "d" + p).join("+")}].join();`);
  out.push(`size ${size} ${Object.values(often(turn, new Made())).join()} ${often(scoped)} ${often(many, 5)}`);
}
for (const rows of [5, 126, 127, 128, 129, 130, 255, 256, 257, 300]) {
  const cases = Array.from({ length: rows }, (_, k) => `case ${k}: s = (s * 3 + ${k * 7}) | 0; break;`).join("");
  out.push(`rows ${rows} ${often(new Function(`let s = 0; for (let i = -3; i < 320; i++) switch (i) { ${cases} default: s ^= i; } return s;`))}`);
}
for (const Kind of [Array, Uint8Array, Int16Array, Int32Array, Float32Array, Float64Array]) {
  const a = Kind.from({ length: 300 }, (_, k) => k % 120);
  const at = [0, 1, 14, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 299];
  out.push(`${Kind.name} ${often(new Function("a", `let s = 0; for (let i = 0; i < 9; i++) { ${at.map(k => `s += a[${k}]; a[${k}] = (a[${k}] + 1) % 100;`).join("")} } return s;`), a)}`);
}

const u = n => (n < 128 ? [n] : [(n % 128) | 128, ...u(Math.floor(n / 128))]);
const s = n => (n >= -64 && n < 64 ? [n & 127] : [(n & 127) | 128, ...s(n >> 7)]);
const list = a => [...u(a.length), ...a.flat()];
const section = (id, a) => [id, ...list(list(a))];
function wasm(code, locals = 0) {
  const body = [...(locals ? [1, ...u(locals), 0x7f] : [0]), ...code, 0x0b];
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [[0x60, 1, 0x7f, 1, 0x7f]]), ...section(3, [[0]]), ...section(5, [[0, 1]]), ...section(7, [[1, 102, 0, 0]]), ...section(10, [list(body)])];
  return new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports.f;
}
const over = (f, from, to) => { let r = 0; for (let n = 0; n < 40; n++) for (let i = from; i < to; i++) { try { r = (r * 31 + f(i)) | 0; } catch (e) { r = (r + e.name.length) | 0; } } return r; };
for (const rows of [5, 126, 127, 128, 129, 130, 255, 256, 257, 300]) {
  const blocks = Array.from({ length: rows + 1 }, () => [0x02, 0x40]).flat();
  const ends = Array.from({ length: rows + 1 }, (_, k) => [0x0b, 0x41, ...s(k * 5 + 1), ...(k < rows ? [0x0f] : [])]).flat();
  out.push(`table ${rows} ${over(wasm([...blocks, 0x20, 0, 0x0e, ...list(Array.from({ length: rows }, (_, k) => u(k))), ...u(rows), ...ends]), -3, 320)}`);
}
for (const n of EDGES) {
  const with_ = op => [0x20, 0, 0x41, ...s(n), op];
  out.push(`wasm ${n} ${over(wasm([...with_(0x6a), ...with_(0x6b), 0x73, ...with_(0x71), 0x6a, ...with_(0x48), 0x6a, ...with_(0x49), 0x6a, ...with_(0x46), 0x6a, ...with_(0x6c), 0x73]), -140, 140)}`);
  if (n >= 0) out.push(`offset ${n} ${over(wasm([0x20, 0, 0x20, 0, 0x36, 0, ...u(n), 0x20, 0, 0x2d, 0, ...u(n + 1), 0x20, 0, 0x28, 0, ...u(n), 0x6a]), 32760, 32780)}`);
}
for (const locals of [3, 14, 15, 16, 17, 18, 40]) {
  const code = [0x20, 0, 0x21, 1];
  for (let k = 2; k <= locals; k++) code.push(0x20, k - 1, 0x41, k, 0x6c, 0x20, 0, 0x6a, 0x21, k);
  code.push(0x20, 0);
  for (let k = 1; k <= locals; k++) code.push(0x20, k, 0x73);
  out.push(`locals ${locals} ${over(wasm(code, locals), -20, 20)}`);
}
console.log(out.join("\n"));
