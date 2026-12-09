// What is put between a prototype and its own gets elements afterwards
const read = (o, i) => o[i], has = (o, i) => i in o, write = (o, i, v) => void (o[i] = v);
for (const isFull of [false, true]) {
  const proto = {}, between = isFull ? { 45: "early" } : {};
  const make = () => { const o = Object.create(proto); for (let i = 0; i < 40; i++) write(o, i, i); return o; };
  const all = Array.from({ length: 300 }, make);
  const sum = at => { let n = 0; for (let round = 0; round < 40; round++) for (const o of all) n += (read(o, at) === undefined ? 0 : 1) + (has(o, at) ? 2 : 0) + read(o, round); return n; };
  console.log(sum(45), sum(50));
  Object.setPrototypeOf(proto, between);
  console.log(sum(45), sum(50));
  between[50] = 7;
  let heard = 0;
  Object.defineProperty(between, 40, { set() { heard++; } });
  console.log(sum(45), sum(50));
  for (const o of all) write(o, 40, 1);
  console.log(heard, Object.keys(all[0]).length, Object.keys(make()).length);
}
