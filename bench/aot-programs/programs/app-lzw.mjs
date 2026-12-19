import { file, start, done } from "../harness.mjs";
const text = file("data/code.js");
function compress(s) {
  const dict = new Map(),
    out = [];
  let w = "";
  for (const c of s) {
    const wc = w + c;
    if (wc.length === 1 || dict.has(wc)) w = wc;
    else {
      out.push(w.length > 1 ? dict.get(w) : w.charCodeAt(0));
      dict.set(wc, 65536 + dict.size);
      w = c;
    }
  }
  return out;
}
function huffman(codes) {
  const freq = new Map();
  for (const c of codes) freq.set(c & 255, (freq.get(c & 255) ?? 0) + 1);
  let nodes = [...freq].map(([symbol, weight]) => ({ symbol, weight }));
  while (nodes.length > 1) {
    nodes.sort((a, b) => b.weight - a.weight);
    const left = nodes.pop(),
      right = nodes.pop();
    nodes.push({ left, right, weight: left.weight + right.weight });
  }
  const table = [];
  (function walk(n, bits) {
    if (n.left) {
      walk(n.left, bits + "0");
      walk(n.right, bits + "1");
    } else table[n.symbol] = bits;
  })(nodes[0], "");
  let bits = "";
  for (const c of codes) bits += table[c & 255];
  let n = nodes[0],
    sum = 0;
  for (let i = 0; i < bits.length; i++) {
    n = bits[i] === "0" ? n.left : n.right;
    if (!n.left) {
      sum += n.symbol;
      n = nodes[0];
    }
  }
  return sum;
}
start();
let sum = 0;
for (let i = 0; i < 30; i++) sum += huffman(compress(text));
done(sum);
