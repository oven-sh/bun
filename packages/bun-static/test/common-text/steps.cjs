// Both tiers make strings out of each other's. What they have kept must stay as it was.
function side() {
  const [kept, keys] = [[], {}];
  return {
    steps: [
      (text, piece) => text + piece,
      (text, piece) => text + piece + piece + "," + piece,
      (text, piece) => piece + text,
      (text, piece) => "<" + text + piece,
      (text, piece) => text.slice(3) + piece,
      (text, piece) => text.slice(0, -1) + piece,
      (text, piece, other) => other.second(text + piece, text + "!"),
      (text, piece, other) => other.second((text += piece) + "?", text),
      text => text + text.slice(-700),
      text => (text + text).slice(0, 50_000),
      text => text.slice(40),
      text => ((keys[text] = 1), delete keys[text], text),
      text => (kept.push(text, text.slice(-30)), text),
    ],
    second: (first, second) => (kept.push(first), second),
    take: () =>
      Bun.hash(
        kept
          .splice(0)
          .map(text => Bun.hash(text))
          .join(),
      ),
  };
}
// The comment leaves the text to the engine.
const sides = [side(), require("node:vm").runInThisContext(`/* bun:jsc */ (${side})()`)];

let state = 1;
const pick = list => list[((state = Math.imul(state, 1103515245) + 12345) >>> 16) % list.length];
const texts = [];
for (let n = 0; n < +process.argv[2]; n++) {
  if (n % 200 === 0) {
    Bun.gc(true);
    console.log(...sides.map(side => side.take()), ...texts.splice(0).map(text => Bun.hash(text)));
    texts.push("".padEnd(32_700, n), "".padEnd(70_000, n), "".padEnd(16_350, n + "\u3042"));
  }
  const [at, tier] = [pick([0, 1, 2]), pick([0, 1])];
  const piece = n % 200 === 150 ? "\u3042" : pick(["a", "bc", "\xe9", "d".repeat(300)]);
  texts[at] = pick(sides[tier].steps)(texts[at], piece, sides[1 - tier]);
}
