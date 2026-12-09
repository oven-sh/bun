import { measure } from "./harness.ts";

measure(8, () => {
  let x: i32 = 1, length = 0, same = 0;
  for (let i = 0; i < 300000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const value = i % 3 === 0 ? (x >>> 8) / 100 : i % 3 === 1 ? (x >>> 1) / 977 : 1 / ((x >>> 20) + 3), text = String(value);
    length += text.length;
    if (Number(text) === value) same++;
  }
  return length + same;
});
