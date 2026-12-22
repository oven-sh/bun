// Texts coded as URIs and back: every unit alone, escapes of one to four octets, texts of both widths, ropes and pieces, long ones, reserved characters, halves of pairs and escapes that say nothing, which throw. What is printed is what plain Bun prints.
const unseen = x => [x][JSON.parse("0")];
let hash = 0,
  thrown = 0;
const log = [];
const note = text => {
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
};
const ways = {
  e: t => encodeURIComponent(t),
  E: t => encodeURI(t),
  d: t => decodeURIComponent(t),
  D: t => decodeURI(t),
};
const ask = (name, text) => {
  let answer;
  try {
    answer = ways[name](text);
  } catch (error) {
    thrown++;
    answer = error.name + ": " + error.message;
  }
  note(name + String(answer) + "|" + String(answer).length);
  return answer;
};
const all = text => {
  for (const name of "eEdD") ask(name, text);
  const there = ask("e", text);
  if (ask("d", there) !== text && !String(there).startsWith("URIError")) log.push("lost " + escape(text));
};
for (let unit = 0; unit < 0x900; unit++) all(unseen(String.fromCharCode(unit)));
for (const unit of [0xfff, 0x1000, 0xd7ff, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000, 0xfffd, 0xffff])
  for (const front of ["", "a", "é", "\ud83d"])
    for (const behind of ["", "b", "%", "\ude00"]) all(unseen(front + String.fromCharCode(unit) + behind));
for (let octet = 0; octet < 256; octet++) {
  const hex = octet.toString(16).padStart(2, "0");
  for (const text of [
    "%" + hex,
    "%" + hex.toUpperCase() + "x",
    "a%" + hex + "%80",
    "%" + hex + "%bf%BF",
    "%" + hex + "%80%80%80",
    "%" + hex + "%a0%80",
    "%" + hex + "%",
    "%" + hex + "%8",
    "%" + hex + "é",
    "%" + hex + "世",
  ]) {
    ask("d", unseen(text));
    ask("D", unseen(text));
  }
}
for (const text of [
  "",
  "%",
  "%%",
  "%4",
  "%4g",
  "%g4",
  "%u0041",
  "a%20b",
  "%25",
  "%2525",
  "%23%24%26%2b%2C%2f%3A%3b%3D%3f%40",
  "%c3%a9",
  "%C3",
  "%e4%b8%96%E7%95%8C",
  "%f0%9f%98%80!",
  "%f4%90%80%80",
  "%ed%a0%80",
  "%c0%80",
  "plain",
  "a b&c=d/e?f#g",
  "héllo 世界",
  "日本語 text",
  "😀\ud83d",
  "~!@#$%^&*()_+`-={}|[]\\:\";'<>?,./",
]) {
  all(unseen(text));
  for (const name of "eEdD") if (text) log.push(name + " " + ask(name, text));
  for (const count of [2, 17, 85, 300, 5000]) {
    all(unseen(text.repeat(count)));
    all(unseen(text).repeat(count) + unseen("z"));
    all(unseen("<" + text.repeat(count) + ">").slice(1, -1));
    all(unseen("é世") + text.repeat(count));
  }
}
ask("e", unseen("%20".repeat(30000)));
ask("d", unseen("%20".repeat(30000)));
ask("d", unseen("%e4%b8%96".repeat(20000)));
for (const value of unseen([undefined, null, 12.5, true, ["a b", "c"], { toString: () => "x y" }, 10n]))
  for (const name of "eEdD") log.push(name + " " + ask(name, value));
for (const name of "eEdD") log.push(name + " " + ask(name, unseen(Symbol.iterator)));
console.log(log.length, thrown, hash);
console.log(log.join("\n"));
