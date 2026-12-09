import { measure } from "./harness.ts";

function matches(pattern: string, p: int, path: string, s: int): boolean {
  for (; p < pattern.length; p++, s++) {
    const c = pattern[p];
    if (c === "*") {
      const deep = p + 1 < pattern.length && pattern[p + 1] === "*";
      for (let i = s; ; i++) {
        if (matches(pattern, p + (deep ? 2 : 1), path, i)) return true;
        if (i >= path.length || (!deep && path[i] === "/")) return false;
      }
    }
    if (s >= path.length || (c === "?" ? path[s] === "/" : c !== path[s])) return false;
  }
  return s === path.length;
}

const PARTS = "src lib test node_modules dist internal util core index main types helpers".split(" "), ENDS = [".ts", ".js", ".test.ts", ".d.ts", ".json"];
const patterns = ["**/*.test.ts", "src/**/index.?s", "**/node_modules/**", "*/*/types.d.ts", "**/util/*.js"], paths: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 5000; i++) {
  const parts: string[] = [];
  do {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    parts.push(PARTS[(x >>> 16) % 12]);
  } while (parts.length < 6 && (x & 0x3000) !== 0);
  paths.push(parts.join("/") + ENDS[(x >>> 8) % 5]);
}

measure(8, () => {
  let found = 0;
  for (let round = 0; round < 20; round++) for (const path of paths) for (const pattern of patterns) if (matches(pattern, 0, path, 0)) found++;
  return found;
});
