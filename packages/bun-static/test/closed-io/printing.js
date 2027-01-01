// Prints random data from the handler of a server, between other ways to write.
let seed = Number(process.argv[2]);
const below = n => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) && (seed >>> 8) % n;
const pick = list => list[below(list.length)];
const WORDS = [
  "",
  "a",
  "id",
  "two words",
  "café",
  "日本語",
  "😀",
  'a "quote"',
  "line\nbreak",
  "7",
  "-1",
  "x".repeat(30),
];
const ODD = ["%s", "%d%%", "\x01", "\ud800", "\u2028", "constructor", "$$typeof", "length", "size", "toJSON"];
const word = () => pick(below(40) ? WORDS : ODD);
const NUMBERS = [0, -0, 1, -7, 0.1, 1e21, 1e-7, 2 ** 31, 2 ** 53, NaN, -Infinity, 123456.789];
class Point {
  x = below(10);
}
function primitive() {
  return pick([word(), word() + word(), pick(NUMBERS), below(1000), true, false, null, undefined]);
}
function some(depth) {
  return Array.from({ length: pick([0, 1, 2, 3, 5, depth ? 2 : 12, depth ? 1 : 101]) }, () => value(depth + 1));
}
function value(depth) {
  switch (depth > 4 ? -1 : below(10 + 4 * depth)) {
    case 0:
    case 1:
    case 2:
      return some(depth);
    case 3:
    case 4:
      return Object.fromEntries(some(depth).map(x => [word(), x]));
    case 5:
      return { id: below(100), name: word(), inner: value(depth + 1) };
    case 6:
      return new Map(some(depth).map(x => [primitive(), x]));
    case 7:
      return new Set(some(depth));
    case 8:
      return below(9) ? new Date(below(1e6) * 1e6) : new Point();
    default:
      return primitive();
  }
}
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const body = await request.json();
    console.log({ method: request.method, body });
    for (let n = 0; n < 10; n++) {
      console.log(value(0));
      process.stdout.write("between\n");
      console.info(word(), value(0), word(), value(0));
      console.debug(value(0), word());
      if (!below(5)) await Bun.write(Bun.stdout, "later\n");
      if (!below(5)) console.log(new URLSearchParams("a=1"));
    }
    return new Response("");
  },
});
for (let n = Number(process.argv[3]) / 10; n > 0; n--)
  await fetch(server.url, { method: "POST", body: JSON.stringify([word(), { n }, word(), word()]) });
server.stop(true);
