// Cells of many sizes die between others that stay, so their pages are given back and used again.
const kept = [];
let [seed, wrong, sum] = [process.argv.length, 0, 0];
const below = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
for (let round = 0; round < 6; round++) {
  const fresh = [];
  for (let n = 0; n < 3000; n++) {
    const bytes = new Uint8Array(1 + below(70001));
    for (let at = 0; at < bytes.length; at += 512) if (bytes[at]) wrong++;
    fresh.push({ bytes: bytes.fill(1 + (n % 255)), text: written(("n" + n).repeat(below(3001))), n });
  }
  for (const item of fresh) if (!below(7)) kept.push(item);
  fresh.length = 0;
  sum += new Uint8Array((20 + round) << 20).fill(round)[round];
  for (const { bytes, text, n } of kept) {
    for (let at = 0; at < bytes.length; at += 512) if (bytes[at] !== 1 + (n % 255)) wrong++;
    if (text.includes("\0")) wrong++;
    sum += text.length;
  }
}
console.log(kept.length, sum, wrong);
