// Long texts that are cut and joined again before anything has read them
let seed = 3, sum = 0;
const random = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0, (seed >>> 8) % n);
const mix = s => { for (let i = 0; i < s.length; i += 1 + (s.length >> 9)) sum = (Math.imul(sum, 31) + s.charCodeAt(i)) | 0; sum = (sum + s.length) | 0; };
const filler = (n, wide) => Array.from({ length: n }, (_, i) => String.fromCharCode(wide && i % 97 === 5 ? 0x4e00 + i % 50 : 97 + (i * 7 + n) % 26)).join("");
for (const wide of [false, true]) {
  let text = filler(30000, wide), model = [...text];
  for (let at = 0; at < 29000; at += random(400)) {
    const end = at + random(60);
    text = text.slice(0, at) + text.slice(at, end).replace(/[^\n]/g, " ") + text.slice(end);
    model.fill(" ", at, end);
  }
  console.log(text === model.join(""), text.length);
}
const pool = [filler(5000, false), filler(9000, true), filler(130, false), filler(20, false), "é".repeat(4100)];
for (let i = 0; i < 20000; i++) {
  const a = pool[random(pool.length)], b = pool[random(pool.length)], from = random(a.length + 1), to = from + random(a.length - from + 1);
  let made;
  switch (random(6)) {
    case 0: made = a + b; break;
    case 1: made = a.slice(from, to); break;
    case 2: made = a.slice(0, to) + b; break;
    case 3: made = b + a.substring(from); break;
    case 4: made = a.slice(0, from) + b.slice(0, 30) + a.slice(to); break;
    default: made = a; made += b.slice(-40); made += "x";
  }
  if (random(5) === 0) mix(made);
  if (made.length > 40000) made = made.slice(7, 12000);
  if (made.length > 10) pool[random(8)] = made;
  for (let k = 0; k < 8; k++) pool[k] ??= a;
  if (i % 4000 === 0) pool[random(8)] = filler(6000, i % 8000 === 0), console.log(i, sum);
}
pool.forEach(mix);
console.log(sum);
