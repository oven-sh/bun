import { measure } from "./harness.ts";

const pieces: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 100000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  pieces.push(((x >>> 8) & (x >>> 19) & 4095).toString(36) + ((x & 0x70) === 0 ? ".\n" : " "));
}
const text = pieces.join("");

function isLetter(c: u16): boolean {
  return (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 20; round++) {
    const counts = new Map<string, int>();
    for (let i = 0; i < text.length; ) {
      while (i < text.length && !isLetter(text.charCodeAt(i))) i++;
      const start = i;
      while (i < text.length && isLetter(text.charCodeAt(i))) i++;
      const word = text.slice(start, i);
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    const most = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
    for (const [word, n] of most) sum += n + word.length;
  }
  return sum;
});
