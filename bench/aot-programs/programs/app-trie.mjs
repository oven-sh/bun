import { pick, file, start, done } from "../harness.mjs";
const words = file("data/a.html")
  .toLowerCase()
  .match(/[a-z]+/g);
start();
let sum = 0;
for (let r = 0; r < 6; r++) {
  const root = { children: {}, count: 0 },
    follows = new Map(),
    anagrams = new Map();
  words.forEach((w, i) => {
    let n = root;
    for (const c of w) n = n.children[c] ??= { children: {}, count: 0 };
    n.count++;
    if (i > 1) {
      const k = words[i - 2] + " " + words[i - 1];
      if (!follows.has(k)) follows.set(k, []);
      follows.get(k).push(w);
    }
    if (i % 4 === 0) {
      const k = w.split("").sort().join("");
      anagrams.set(k, (anagrams.get(k) ?? new Set()).add(w));
    }
  });
  const collect = (n, prefix, out) => {
    if (n.count) out.push(prefix);
    for (const c in n.children) collect(n.children[c], prefix + c, out);
    return out;
  };
  for (let i = 0; i < 300; i++) {
    const c = pick(words)[0];
    sum += collect(root.children[c], c, []).length;
  }
  sum += follows.size + anagrams.size;
}
done(sum);
