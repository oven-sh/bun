import fs from "node:fs";
import path from "node:path";
import { parallelFor } from "./lib/parallel.mjs";
const root = "src/js/node",
  files = fs
    .readdirSync(root)
    .filter(f => f.endsWith(".ts"))
    .sort(),
  index = new Map(),
  lock = new Lock();
function tokenize(text) {
  const tokens = [];
  let line = 1;
  for (let i = 0; i < text.length;) {
    const start = i,
      isLetter = c => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
    while (isLetter(text.charCodeAt(i))) i++;
    if (i > start) tokens.push({ text: text.slice(start, i), line });
    else if (text[i++] === "\n") line++;
  }
  return tokens;
}
parallelFor(files.length * 3, i => {
  const file = files[i % files.length],
    lines = new Map();
  for (const token of tokenize(fs.readFileSync(path.join(root, file), "utf8"))) {
    const list = lines.get(token.text);
    if (list) list.push(token.line);
    else lines.set(token.text, [token.line]);
  }
  lock.hold(() => {
    for (const [word, list] of lines) index.set(word, (index.get(word) ?? 0) + list.length);
  });
});
console.log(index.size, index.get("return"));
