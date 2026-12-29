// Sums of any shape cross over the same few strings, while those grow. What both tiers have kept must stay as it was.
let state = +process.argv[3] || 1;
const below = limit => Math.floor((((state = Math.imul(state, 1103515245) + 12345) >>> 0) / 2 ** 32) * limit);

function side() {
  const [texts, kept, sent, keys] = [[], [], [], {}];
  const pieces = ["a", "bc", "\xe9", "d".repeat(300), "", "e".repeat(33_000), "\u3042", "\ud83d", "\ude00"];
  const times = (count, text, step) => {
    while (count--) text = step(text, count);
    return text;
  };
  const sums = [
    text => text,
    (text, piece) => text + piece,
    (text, piece) => text + piece,
    (text, piece) => piece + text,
    (text, piece, n) => n + text + piece,
    (text, piece, n) => times(n % 40, text, (text, k) => text + k),
    (text, piece, n) => times(n % 400, text, (text, k) => (k % 5 ? text + k : k + text)),
    (text, piece, n) => sent[n % sent.length] ?? text,
    (text, piece, n, second) => text + piece + second,
    (text, piece, n, second) => (text += piece) + "|" + (second + (text + n)),
    (text, piece, n) => (text = times(n % 40, text, (text, k) => text + k)) + piece + (text + n),
    (text, piece, n) => times(n % 300, "", (start, k) => start + k) + text,
    (text, piece, n) => text.slice(0, n % text.length) + piece + text.slice(n % text.length),
    (text, piece, n) => text.slice(n % 9000, (n % 9000) + 33_000) + piece,
    (text, piece, n) => text.slice(n % 9),
    (text, piece) => JSON.stringify([text]) + piece + text,
    text => text + text,
    (text, piece, n) => n + (text + piece).repeat(3),
    (text, piece, n) => "".padEnd(2 * text.length + (n % text.length), n + text),
    (text, piece, n) => text.padStart(text.length + 40_000, n + piece),
  ];
  const takes = [
    () => {},
    () => {},
    text => kept.push(text),
    text => kept.push(text.slice(-5), text.slice(0, 5)),
    (text, at) => (texts[at] = text),
    text => kept.push(text.indexOf("zz") + ""),
    text => ((keys[text] = 1), delete keys[text], kept.push(text)),
    // See widths.cjs.
    (text, at) => {
      const both = ["latin1", "utf16le"].map(name => Buffer.from(text.slice(-20_000 << at), name).toString(name));
      if (text.length & 1) both.reverse();
      texts[at] = both[1].slice(1);
      for (const key of both) keys[key] = 1;
      delete keys[both[0]];
    },
  ];
  return {
    step(other, [at, sum, piece, n, lasts, take]) {
      if (texts[at].length > 500_000) texts[at] = texts[at].slice(-100_000);
      const text = sums[sum % sums.length](texts[at], pieces[piece], n, texts[n % 3]);
      if (lasts) texts[at] = text;
      else if (n % 7 === 0) sent.push(text);
      other.take(text, at, take);
      if (n % 5 === 0) other.take(text, at, n % takes.length);
    },
    take: (text, at, take) => void takes[take](text, at),
    restart(n) {
      const all = [...kept.splice(0), ...sent.splice(0), ...texts.splice(0)];
      texts.push("".padEnd(32_700, n), "".padEnd(90_000, n + "-"), "".padEnd(40_000, n + (n % 3 ? "+" : "\u3042")));
      return Bun.hash(all.map(text => Bun.hash(text)).join());
    },
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];

for (let round = 0; round <= +process.argv[2]; round++) {
  console.log(...sides.map(side => side.restart(round)));
  // Each round only has some kinds of steps.
  const [sums, pieces, takes, tiers] = [1 + below(20), 1 + below(9), 2 + below(7), 1 + below(2)];
  for (let n = 0; n < 150; n++) {
    const tier = (round + below(tiers)) % 2;
    const lasts = below(2);
    const sum = below(lasts && below(8) ? Math.min(sums, 6) : sums);
    sides[tier].step(sides[1 - tier], [below(3), sum, below(pieces), below(1e6), lasts, below(takes)]);
    if (!below(100)) Bun.gc(true);
  }
}
