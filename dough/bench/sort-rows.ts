import { measure } from "./harness.ts";

type Row = { readonly group: u8; readonly score: i32; readonly name: string };

const rows: Row[] = [];
let x: i32 = 1;
for (let i = 0; i < 200000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  rows.push({ group: (x >>> 20) & 63, score: x >> 8, name: "pkg-" + String(x >>> 7) });
}
measure(6, () => {
  const byScore = rows.slice().sort((a, b) => b.score - a.score);
  const byBoth = rows.slice().sort((a, b) => a.group - b.group || a.score - b.score);
  const byName = rows.slice().sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return byScore[1000].score + byBoth[1000].score + byName[1000].score;
});
