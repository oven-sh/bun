// Texts of every length up to a few portions. The output is that of Bun.

const pieces = [..."aZ09fFu%%%+ *-._@/~&=?\0\n\x7f\x80\xe9\xff\u0100\u07ff\u0800\u3042\ufeff\uffff\u{1f600}\u{10ffff}"];
pieces.push(
  "\ud800",
  "\udc00",
  ..."%41 %u0041 %u3042 %uD83D %u00 %U0041 %4 %25 %C3 %a9 %EF%BB%BF %F0%9F %ff".split(" "),
);
let seed = process.argv.length;
const random = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) % (n << 8)) >>> 8;
const digests = [0, 0, 0, 0, 0, 0];
function note(which, text) {
  for (let i = 0; i <= text.length; i++)
    digests[which] = (Math.imul(digests[which], 31) + (text.charCodeAt(i) | 0)) | 0;
}
function encode(text, room) {
  const bytes = new Uint8Array(room);
  const { read, written } = new TextEncoder().encodeInto(text, bytes);
  note(5, read + " " + written + " " + bytes.subarray(-40).join());
}
for (let round = 0; round < 3000; round++) {
  let text = "";
  for (let n = random(round % 20 ? 12 : 1500); n > 0; n--) text += pieces[random(round % 3 ? pieces.length : 28)];
  // Inside of another text that is being put together.
  note(0, ["\u3042", { toString: () => escape(text) }].join() + escape(text.slice(1)));
  note(1, "a-b".replace(/-/g, () => unescape(text)) + unescape(text.slice(0, -1)));
  const query = new URLSearchParams(text);
  query.forEach((value, name) => note(2, name + "=" + value));
  query.append(text, text.slice(1));
  note(3, query.toString());
  note(4, RegExp.escape(text));
  encode(text, random(3 * text.length + 2));
}
for (const end of ["\u{1f600}", "\ud800\u{1f600}", "\ud800", "\xe9\xe9"])
  for (const short of [0, 1, 2])
    for (const more of [-1, 0, 1, 2, 3, 9]) encode("a".repeat(2 ** 20 - short) + end + "z", 2 ** 20 + more);
console.log(digests.join("\n"));
