import { measure } from "./harness.ts";

const METHODS = ["GET", "POST", "PUT"];

measure(8, () => {
  let x: i32 = 1, sum = 0;
  for (let i = 0; i < 300000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const time = `${String((x >>> 8) % 24).padStart(2, "0")}:${String((x >>> 12) % 60).padStart(2, "0")}`;
    const line = `[${time}] ${METHODS[(x >>> 20) % 3]} /items/${x >>> 14} ${200 + ((x >>> 4) & 7)} id=${(x >>> 0).toString(16)}`;
    sum += line.length + line.charCodeAt(line.length - 1);
  }
  return sum;
});
