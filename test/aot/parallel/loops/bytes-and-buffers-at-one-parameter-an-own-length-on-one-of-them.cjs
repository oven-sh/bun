"use strict";
const said = [];
const attempt = f => {
  try {
    return f();
  } catch (error) {
    return error.constructor.name;
  }
};
const q = +(process.argv[2] ?? 3);
const b = Buffer.alloc(100, 7),
  u = new Uint8Array(100).fill(5);
const hidden = f => ({ f })[JSON.parse('"f"')];
const add = p => {
  let s = 0;
  for (let i = 0; i < p.length; i++) s = (s + p[i]) | 0;
  return s;
};
const own = Buffer.alloc(10, 1);
Object.defineProperty(own, "length", { value: q });
const own2 = new Uint8Array(10).fill(1);
Object.defineProperty(own2, "length", { value: q + 1 });
said.push(add(b), add(u), add(own), add(own2));
console.log(said.join(" | "));
