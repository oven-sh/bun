// Every group of a match is read, measured and compared. What is printed is what plain Bun prints.
const unseen = (x: any): any => [x][JSON.parse("0")];
const alphabet: string[] = unseen(["a", "b", "c", "=", "A", "1", "\n", "\u4e2d"]);
function textsUpTo(length: number): string[] {
  let last = [""];
  const all = [""];
  for (let i = 0; i < length; i++) {
    const next: string[] = [];
    for (const text of last) for (const unit of alphabet) next.push(text + unit);
    all.push(...next);
    last = next;
  }
  return all;
}
function told(text: string): string {
  const m =
    /(a)(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(c)/.exec(
      text,
    );
  if (!m) return "-";
  return (
    String(m[0]) +
    "," +
    String(m[1]) +
    "," +
    String(m[2]) +
    "," +
    String(m[3]) +
    "," +
    String(m[4]) +
    "," +
    String(m[5]) +
    "," +
    String(m[6]) +
    "," +
    String(m[7]) +
    "," +
    String(m[8]) +
    "," +
    String(m[9]) +
    "," +
    String(m[10]) +
    "," +
    String(m[11]) +
    "," +
    String(m[12]) +
    "," +
    String(m[13]) +
    "," +
    String(m[14]) +
    "," +
    String(m[15]) +
    "," +
    String(m[16]) +
    "," +
    String(m[17]) +
    "," +
    String(m[18]) +
    "," +
    String(m[19]) +
    "," +
    String(m[20]) +
    "," +
    String(m[21]) +
    "," +
    String(m[22]) +
    "," +
    String(m[23]) +
    "," +
    String(m[24]) +
    "," +
    String(m[25]) +
    "," +
    String(m[26]) +
    "," +
    String(m[27]) +
    "," +
    String(m[28]) +
    "," +
    String(m[29]) +
    "," +
    String(m[30]) +
    "," +
    String(m[31]) +
    "," +
    String(m[32]) +
    "," +
    String(m[33]) +
    "," +
    String(m[34]) +
    "," +
    String(m[35]) +
    "," +
    String(m[36]) +
    "," +
    String(m[37]) +
    "," +
    String(m[38]) +
    "," +
    String(m[39]) +
    "," +
    String(m[40]) +
    "," +
    String(m[41]) +
    "," +
    String(m[42]) +
    "," +
    String(m[43]) +
    "," +
    String(m[44]) +
    "," +
    String(m[45]) +
    "," +
    String(m[46]) +
    "," +
    String(m[47]) +
    "," +
    String(m[48]) +
    "," +
    String(m[49]) +
    "," +
    String(m[50]) +
    "," +
    String(m[51]) +
    "," +
    String(m[52]) +
    "," +
    String(m[53]) +
    "," +
    String(m[54]) +
    "," +
    String(m[55]) +
    "," +
    String(m[56]) +
    "," +
    String(m[57]) +
    "," +
    String(m[58]) +
    "," +
    String(m[59]) +
    "," +
    String(m[60]) +
    "," +
    String(m[61]) +
    "," +
    String(m[62])
  );
}
function measured(text: string): number {
  const m =
    /(a)(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(c)/.exec(
      text,
    );
  if (m === null) return -2;
  return (
    (m[0] === undefined ? -1 : m[0]!.length) +
    (m[1] === undefined ? -1 : m[1]!.length) +
    (m[2] === undefined ? -1 : m[2]!.length) +
    (m[3] === undefined ? -1 : m[3]!.length) +
    (m[4] === undefined ? -1 : m[4]!.length) +
    (m[5] === undefined ? -1 : m[5]!.length) +
    (m[6] === undefined ? -1 : m[6]!.length) +
    (m[7] === undefined ? -1 : m[7]!.length) +
    (m[8] === undefined ? -1 : m[8]!.length) +
    (m[9] === undefined ? -1 : m[9]!.length) +
    (m[10] === undefined ? -1 : m[10]!.length) +
    (m[11] === undefined ? -1 : m[11]!.length) +
    (m[12] === undefined ? -1 : m[12]!.length) +
    (m[13] === undefined ? -1 : m[13]!.length) +
    (m[14] === undefined ? -1 : m[14]!.length) +
    (m[15] === undefined ? -1 : m[15]!.length) +
    (m[16] === undefined ? -1 : m[16]!.length) +
    (m[17] === undefined ? -1 : m[17]!.length) +
    (m[18] === undefined ? -1 : m[18]!.length) +
    (m[19] === undefined ? -1 : m[19]!.length) +
    (m[20] === undefined ? -1 : m[20]!.length) +
    (m[21] === undefined ? -1 : m[21]!.length) +
    (m[22] === undefined ? -1 : m[22]!.length) +
    (m[23] === undefined ? -1 : m[23]!.length) +
    (m[24] === undefined ? -1 : m[24]!.length) +
    (m[25] === undefined ? -1 : m[25]!.length) +
    (m[26] === undefined ? -1 : m[26]!.length) +
    (m[27] === undefined ? -1 : m[27]!.length) +
    (m[28] === undefined ? -1 : m[28]!.length) +
    (m[29] === undefined ? -1 : m[29]!.length) +
    (m[30] === undefined ? -1 : m[30]!.length) +
    (m[31] === undefined ? -1 : m[31]!.length) +
    (m[32] === undefined ? -1 : m[32]!.length) +
    (m[33] === undefined ? -1 : m[33]!.length) +
    (m[34] === undefined ? -1 : m[34]!.length) +
    (m[35] === undefined ? -1 : m[35]!.length) +
    (m[36] === undefined ? -1 : m[36]!.length) +
    (m[37] === undefined ? -1 : m[37]!.length) +
    (m[38] === undefined ? -1 : m[38]!.length) +
    (m[39] === undefined ? -1 : m[39]!.length) +
    (m[40] === undefined ? -1 : m[40]!.length) +
    (m[41] === undefined ? -1 : m[41]!.length) +
    (m[42] === undefined ? -1 : m[42]!.length) +
    (m[43] === undefined ? -1 : m[43]!.length) +
    (m[44] === undefined ? -1 : m[44]!.length) +
    (m[45] === undefined ? -1 : m[45]!.length) +
    (m[46] === undefined ? -1 : m[46]!.length) +
    (m[47] === undefined ? -1 : m[47]!.length) +
    (m[48] === undefined ? -1 : m[48]!.length) +
    (m[49] === undefined ? -1 : m[49]!.length) +
    (m[50] === undefined ? -1 : m[50]!.length) +
    (m[51] === undefined ? -1 : m[51]!.length) +
    (m[52] === undefined ? -1 : m[52]!.length) +
    (m[53] === undefined ? -1 : m[53]!.length) +
    (m[54] === undefined ? -1 : m[54]!.length) +
    (m[55] === undefined ? -1 : m[55]!.length) +
    (m[56] === undefined ? -1 : m[56]!.length) +
    (m[57] === undefined ? -1 : m[57]!.length) +
    (m[58] === undefined ? -1 : m[58]!.length) +
    (m[59] === undefined ? -1 : m[59]!.length) +
    (m[60] === undefined ? -1 : m[60]!.length) +
    (m[61] === undefined ? -1 : m[61]!.length) +
    (m[62] === undefined ? -1 : m[62]!.length)
  );
}
function compared(text: string): number {
  const m = text.match(
    /(a)(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(b)?(c)/,
  );
  return m
    ? (m[0] === "a" ? 1 : 0) +
        (m[1] === "a" ? 2 : 0) +
        (m[2] === "a" ? 3 : 0) +
        (m[3] === "a" ? 4 : 0) +
        (m[4] === "a" ? 5 : 0) +
        (m[5] === "a" ? 6 : 0) +
        (m[6] === "a" ? 7 : 0) +
        (m[7] === "a" ? 8 : 0) +
        (m[8] === "a" ? 9 : 0) +
        (m[9] === "a" ? 10 : 0) +
        (m[10] === "a" ? 11 : 0) +
        (m[11] === "a" ? 12 : 0) +
        (m[12] === "a" ? 13 : 0) +
        (m[13] === "a" ? 14 : 0) +
        (m[14] === "a" ? 15 : 0) +
        (m[15] === "a" ? 16 : 0) +
        (m[16] === "a" ? 17 : 0) +
        (m[17] === "a" ? 18 : 0) +
        (m[18] === "a" ? 19 : 0) +
        (m[19] === "a" ? 20 : 0) +
        (m[20] === "a" ? 21 : 0) +
        (m[21] === "a" ? 22 : 0) +
        (m[22] === "a" ? 23 : 0) +
        (m[23] === "a" ? 24 : 0) +
        (m[24] === "a" ? 25 : 0) +
        (m[25] === "a" ? 26 : 0) +
        (m[26] === "a" ? 27 : 0) +
        (m[27] === "a" ? 28 : 0) +
        (m[28] === "a" ? 29 : 0) +
        (m[29] === "a" ? 30 : 0) +
        (m[30] === "a" ? 31 : 0) +
        (m[31] === "a" ? 32 : 0) +
        (m[32] === "a" ? 33 : 0) +
        (m[33] === "a" ? 34 : 0) +
        (m[34] === "a" ? 35 : 0) +
        (m[35] === "a" ? 36 : 0) +
        (m[36] === "a" ? 37 : 0) +
        (m[37] === "a" ? 38 : 0) +
        (m[38] === "a" ? 39 : 0) +
        (m[39] === "a" ? 40 : 0) +
        (m[40] === "a" ? 41 : 0) +
        (m[41] === "a" ? 42 : 0) +
        (m[42] === "a" ? 43 : 0) +
        (m[43] === "a" ? 44 : 0) +
        (m[44] === "a" ? 45 : 0) +
        (m[45] === "a" ? 46 : 0) +
        (m[46] === "a" ? 47 : 0) +
        (m[47] === "a" ? 48 : 0) +
        (m[48] === "a" ? 49 : 0) +
        (m[49] === "a" ? 50 : 0) +
        (m[50] === "a" ? 51 : 0) +
        (m[51] === "a" ? 52 : 0) +
        (m[52] === "a" ? 53 : 0) +
        (m[53] === "a" ? 54 : 0) +
        (m[54] === "a" ? 55 : 0) +
        (m[55] === "a" ? 56 : 0) +
        (m[56] === "a" ? 57 : 0) +
        (m[57] === "a" ? 58 : 0) +
        (m[58] === "a" ? 59 : 0) +
        (m[59] === "a" ? 60 : 0) +
        (m[60] === "a" ? 61 : 0) +
        (m[61] === "a" ? 62 : 0) +
        (m[62] === "a" ? 63 : 0) +
        m.index! * 1000 +
        m.length * 100000
    : -3;
}
let lengths = 0,
  sames = 0,
  hash = 0;
const seen = new Set<string>();
for (const text of textsUpTo(3)) {
  const groups = told(text);
  seen.add(groups);
  for (let i = 0; i < groups.length; i++) hash = (hash * 31 + groups.charCodeAt(i)) | 0;
  lengths += measured(text);
  sames = (sames * 7 + compared(text)) | 0;
}
console.log(
  [...seen]
    .sort()
    .slice(0, 40)
    .map(groups => JSON.stringify(groups))
    .join("\n"),
);
console.log(seen.size, hash, lengths, sames);
