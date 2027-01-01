import { pick, file, start, done } from "../harness.mjs";
import MiniSearch from "minisearch";
const docs = file("data/doc.md")
  .split("\n\n")
  .map((text, id) => ({ id, text }));
start();
let n = 0;
for (let r = 0; r < 6; r++) {
  const s = new MiniSearch({ fields: ["text"] });
  s.addAll(docs);
  for (let i = 0; i < 40; i++) n += s.search(pick(docs).text.slice(0, 24), { fuzzy: 0.2, prefix: true }).length;
}
done(n);
