// Between the uses of a pattern, its source may move or be compressed, and its compiled form may be dropped.
const unused = process.argv[9] ?? "~";
const never = (n, wide = "") => "|[" + wide + unused.repeat(n) + "]";
async function pause() {
  for (let n = 0; n < 3; n++) (Bun.gc(true), await new Promise(resolve => setTimeout(resolve, 1)));
}

const sources = [
  n => "a" + n + "$" + never(200),
  n => "a" + n + "$" + never(1000, "\u4e00"),
  n => "(?<name>a)" + n + "$" + never(4500) + never(4500),
  n => ("\u4e00".repeat(3000) + "a" + n + "$" + never(800) + "(").slice(3000, -1),
  n => "a" + n + "$|\\p{Emoji_Presentation}" + never(300).replaceAll(unused, "z"),
];
const all = Array.from({ length: 1200 }, (_, n) => new RegExp(sources[n % 5](n), ["", "u", "d", "y", "v"][n % 5]));
const counts = [];
for (let round = 0; round < 3; round++) {
  counts.push(
    all.filter(
      (pattern, n) =>
        pattern.test("a" + n) && !pattern.test("\udc00a" + n + "b") && ("ba" + n).split(pattern)[0] === "b",
    ).length,
  );
  await pause();
}
console.log(counts.join(" "));

// These take more frames or turns than the first program of a pattern allows.
for (const [source, text] of [
  ["^(?:(a)|(b)|(c)|(d))*e", "ab".repeat(1_000_000) + "e"],
  ["^(?:a|ab|c)*?(a)\\1$", "ab".repeat(700_000) + "aa"],
  ["^(?:(a+)+\\1b|a+c)", "a".repeat(18) + "c"],
  ["^(?:(a|a)+\\1b|a+c)", "a".repeat(17) + "c"],
  ["^(?:(a+)(a+)(a+)(?:x|y)+\\1\\2\\3b|a+c)", "a".repeat(300) + "c"],
  ["^(?:(?:(a+)(a+)(a+)x)+\\1\\2\\3b|a+c)", "a".repeat(300) + "c"],
]) {
  const pattern = new RegExp(source + never(1000));
  pattern.test("");
  await pause();
  console.log(pattern.exec(text)?.[0].length);
}
