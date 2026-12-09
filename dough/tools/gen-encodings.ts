// Writes bun/text/legacy.txt from what Bun decodes: bun tools/gen-encodings.ts <bun>/src
// For each encoding four lines: its labels, the bytes from 128 on, pairs of bytes, and what takes two units.
import { readFileSync, writeFileSync } from "node:fs";

const source = readFileSync(process.argv[2] + "/runtime/webcore/EncodingLabel.rs", "utf8");
const names = new Map([...source.matchAll(/Self::(\w+) => b"(.+)",/g)].map(m => [m[1], m[2]]));
const labels = Map.groupBy([...source.matchAll(/b"(.+)" => EncodingLabel::(\w+),/g)], m => names.get(m[2])!);
const decoded = (name: string, ...bytes: number[]): string => new TextDecoder(name).decode(new Uint8Array(bytes));

/** U+FFFF stands for nothing, as often as the unit after it says, less 32. */
function pairs(name: string, long: string[], ...before: number[]): string {
  let all = "";
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x40; trail <= 0xff; trail++) {
      const text = decoded(name, ...before, lead, trail);
      const isPair = new TextDecoder(name).decode(new Uint8Array([...before, lead]), { stream: true }) === "" && text[0] !== "�";
      all += !isPair ? "￿" : text.length === 1 ? text : String.fromCharCode(0xe000 + long.push(text) - 1);
    }
  }
  return all.replace(/￿+/g, run => "￿" + String.fromCharCode(32 + run.length));
}

/** Where the code points of four bytes do not go on from the one before */
function ranges(): string {
  const all: number[] = [];
  for (let p = 0, last = -1; p < 39420; p++) {
    const c = decoded(
      "gb18030",
      0x81 + ((p / 12600) | 0),
      0x30 + (((p / 1260) | 0) % 10),
      0x81 + (((p / 10) | 0) % 126),
      0x30 + (p % 10),
    ).charCodeAt(0);
    if (c !== last + 1) all.push(p, c);
    last = c;
  }
  return all.join(" ");
}

const lines: string[] = [];
for (const [name, its] of labels) {
  if (/^(utf-|windows-1252|replacement)/.test(name)) continue;
  const singles = Array.from(
    { length: 128 },
    (_, b) => new TextDecoder(name).decode(new Uint8Array([128 + b]), { stream: true }) || "￿",
  ).join("");
  const long: string[] = [];
  const own = singles.includes("￿") && name !== "gbk" ? pairs(name, long) : "";
  lines.push([name, ...its.map(m => m[1]).filter(label => label !== name)].join(" "), singles, own, long.join(" "));
}
lines.push("after 0x8f", "", pairs("euc-jp", [], 0x8f), "", "of four", "", "", ranges());
writeFileSync(import.meta.dir + "/../bun/text/legacy.txt", lines.join("\n"));
