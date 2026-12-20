// encodeURI, encodeURIComponent, decodeURI and decodeURIComponent of texts that they change and of texts that they leave, held in 8 bits and in 16, whole, cut out of a longer text and joined.
const wide = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
const plain = [
  "",
  "a",
  "photos",
  "my-bucket-2026-10-16-cat.jpg",
  "!'()*-._~",
  "#$&+,/:;=?@",
  "abcdefghijklmnopqrstuvwxyz0123456789".repeat(9),
];
const changed = [
  "a b",
  "my file (1) \u00e9+copy&x=1.jpg",
  "%",
  "100%",
  "\u00ff",
  "\u07ff\u0800",
  "\u20ac",
  "a\u{1F600}b",
  "x".repeat(40) + " ",
  " " + "x".repeat(40),
];
const encoded = [
  "a%20b",
  "%41",
  "%E2%82%AC",
  "%F0%9F%98%80",
  "a%2Fb%3F",
  "x".repeat(40) + "%20",
  "%zz",
  "%u0041",
  "%E2%82",
  "%C3%28",
];
const unpaired = ["\uD800x", "\uDC00", "x\uD83D", "a b".repeat(20) + "\uD800"];

let digest = 0;
const add = (text: string) => {
  for (let i = 0; i < text.length; i++) digest = (Math.imul(digest, 31) + text.charCodeAt(i)) | 0;
  digest = (Math.imul(digest, 31) + text.length) | 0;
};
function code(text: string): void {
  try {
    add(encodeURIComponent(text));
  } catch (error) {
    add((error as Error).name);
  }
  try {
    add(encodeURI(text));
  } catch (error) {
    add((error as Error).name);
  }
  try {
    add(decodeURIComponent(text));
  } catch (error) {
    add((error as Error).name);
  }
  try {
    add(decodeURI(text));
  } catch (error) {
    add((error as Error).name);
  }
}
for (const text of [...plain, ...changed, ...encoded, ...unpaired]) {
  const around = "0123456789/" + text + "/0123456789";
  code(text);
  code(wide(text));
  code(around.slice(11, 11 + text.length));
  code(around.split("/")[1] ?? "");
  code(wide(around).substring(11, 11 + text.length));
  code(text.slice(0, text.length >> 1) + text.slice(text.length >> 1));
  console.log(JSON.stringify(text.slice(0, 12)), digest);
}

// What comes back for a text that is left as it is has the characters of the argument, whatever the argument is a part of.
const line = "GET /photos/my-bucket-2026-10-16-cat.jpg HTTP/1.1";
const path = line.slice(4, line.indexOf(" HTTP"));
const pieces = path.split("/");
console.log(
  encodeURI(path),
  decodeURI(path),
  pieces.map(piece => encodeURIComponent(piece)).join("|"),
  pieces.map(piece => decodeURIComponent(piece)).join("|"),
);
console.log(
  encodeURIComponent(wide("photos")) === "photos",
  decodeURIComponent(wide("photos")) === "photos",
  encodeURIComponent(path) === path,
);
