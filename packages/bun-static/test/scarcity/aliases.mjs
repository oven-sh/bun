// A few long texts of the engine, each of which the program gets many times.
import { peak } from "./peak.mjs";

const [name, count] = [process.argv[2], Math.ceil(4000 * process.argv[3])];
// They only differ where no sample is taken.
const textOf = letter => "x".repeat(99) + letter + "x".repeat(1e5);
function textsOf() {
  if (name === "anchors")
    return Bun.YAML.parse(`- &a ${textOf("a")}\n- &b ${textOf("b")}\n` + "- *a\n- *b\n".repeat(count >> 1));
  const source = `/* bun:jsc */ (texts => n => texts[n % 6])(${JSON.stringify([..."abcde€"].map(textOf))})`;
  const read = (0, eval)(source);
  return Array.from({ length: count }, (_, n) => read(n));
}
let hash = 0;
for (const text of textsOf()) hash = (hash * 31 + text.length + text.charCodeAt(99)) | 0;
console.log(hash, peak());
