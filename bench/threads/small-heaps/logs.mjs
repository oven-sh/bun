// Formats log lines, splits them and counts by path. Ropes, substrings and short-lived maps.
import { Random, hashOf, run } from "./common.mjs";

const methods = ["GET", "POST", "PUT"];
run(8000, job => {
  const random = new Random(job);
  const lines = [];
  for (let i = 0; i < 300; i++)
    lines.push(
      `10.0.${random.below(256)} ${methods[random.below(3)]} /Items/${random.below(40)} ${random.below(9000)}`,
    );
  const bytes = new Map();
  for (const line of lines.join("\n").split("\n")) {
    const fields = line.split(" ");
    const key = fields[1] + fields[2].toLowerCase();
    bytes.set(key, (bytes.get(key) ?? 0) + Number(fields[3]));
  }
  let sum = 0;
  for (const [key, total] of bytes) sum = (sum + (hashOf(key) ^ total)) | 0;
  return sum;
});
