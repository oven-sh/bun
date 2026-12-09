import { measure } from "./harness.ts";

const rows: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 20000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  rows.push([String(i), "city" + ((x >>> 20) & 63), String((x >>> 8) & 4095) + "." + (x & 7) + "5", (x & 256) === 0 ? "yes" : "no", " note " + (x >>> 24) + " "].join(","));
}
const text = rows.join("\n");

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 10; round++) {
    const totals = new Map<string, number>();
    for (const line of text.split("\n")) {
      const [id, city, amount, isPaid, note] = line.split(",");
      if (isPaid === "yes") totals.set(city, (totals.get(city) ?? 0) + Number(amount));
      sum += id.length + note.trim().length;
    }
    for (const total of totals.values()) sum += Math.floor(total);
  }
  return sum;
});
