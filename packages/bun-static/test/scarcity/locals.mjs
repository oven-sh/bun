// Long lists that only a frame has, while collections run.
import { peak } from "./peak.mjs";

const [count, step] = [+process.argv[2], +process.argv[3]];
const long = "abcdefghijklmnopqrstuvwxyz".repeat(3 * process.argv.length);
// Only a slice or a sum keeps what it is made of.
function text(i) {
  if (i % step) return i.toString(36);
  const whole = (long + i).toUpperCase();
  return i % 2 ? whole.slice(i % 50) : whole + whole.toLowerCase();
}
function work() {
  const texts = [];
  for (let i = 0; i < count; i++) texts.push(text(i));
  const backwards = [];
  for (let i = count - 1; i >= 0; i--) backwards.push(texts[i]);
  (Bun.gc(true), Bun.gc(true));
  let wrong = 0;
  for (let i = 0; i < count; i++) if (texts[i] !== text(i) || backwards[count - 1 - i] !== texts[i]) wrong++;
  return wrong;
}
console.log(work(), peak());
