import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files: [string, string, Record<string, string>][] = [
  [
    "a count in a loop",
    'function marks(list) {\n  class Tally { constructor() { this.count = 0; } }\n  function back(tally, word, place) { tally.count++; const earlier = place - 1; if (earlier < 0 || word[earlier] === "q") return earlier; return back(tally, word, earlier); }\n  let level = 0; const out = [];\n  for (let i = 0; list[i] !== undefined; i++) { if ((list[i] | 0) & 1) level--; else level++; const tally = new Tally(); back(tally, "uvwxyz", level); out.push(tally.count); }\n  return out.join();\n}\nconst table = [marks];\nfor (const word of ["[0,1,1]", "[0,0,1,1,1]", "[1]", "[0]"]) console.log(table[JSON.parse("0")](JSON.parse(word)));\n',
    {},
  ],
  [
    "a count in a loop, a record",
    'function marks(list) {\n  function back(tally, word, place) { tally.count += 2; const earlier = place - 1; if (earlier < 0 || word[earlier] === "q") return earlier; return back(tally, word, earlier); }\n  let level = 0; const out = [];\n  for (let i = 0; list[i] !== undefined; i++) { if ((list[i] | 0) & 1) level--; else level++; const tally = { count: 0 }; back(tally, "uvwxyz", level); out.push(tally.count); }\n  return out.join();\n}\nconst table = [marks];\nfor (const word of ["[0,1,1]", "[0,0,1,1,1]", "[1]", "[0]"]) console.log(table[JSON.parse("0")](JSON.parse(word)));\n',
    {},
  ],
  [
    "a count in a loop, while",
    'function marks(list) {\n  class Tally { constructor() { this.count = 0; this.last = ""; } }\n  function back(tally, word, place) { tally.count++; tally.last += place; const earlier = place - 1; if (earlier < 0 || word[earlier] === "q") return earlier; return back(tally, word, earlier); }\n  let level = 0, i = 0; const out = [];\n  while (list[i] !== undefined) { if ((list[i] | 0) & 1) level--; else level++; const tally = new Tally(); back(tally, "uvqxyz", level); out.push(tally.count + tally.last); i++; }\n  return out.join();\n}\nconst table = [marks];\nfor (const word of ["[0,1,1]", "[0,0,1,1,1]", "[0,0,0,0,1]", "[0]"]) console.log(table[JSON.parse("0")](JSON.parse(word)));\n',
    {},
  ],
  [
    "a count in a loop, an array beside",
    'function marks(list) {\n  function back(tally, word, place) { tally[0]++; const earlier = place - 1; if (earlier < 0 || word[earlier] === "q") return earlier; return back(tally, word, earlier); }\n  let level = 0; const out = [];\n  for (let i = 0; list[i] !== undefined; i++) { if ((list[i] | 0) & 1) level--; else level++; const tally = [0]; back(tally, "uvwxyz", level); out.push(tally[0]); }\n  return out.join();\n}\nconst table = [marks];\nfor (const word of ["[0,1,1]", "[0,0,1,1,1]", "[1]", "[0]"]) console.log(table[JSON.parse("0")](JSON.parse(word)));\n',
    {},
  ],
  [
    "steps, no loop",
    'function mark(level) {\n  class Tally { constructor() { this.count = 0; } }\n  function back(tally, word, place) { tally.count++; const earlier = place - 1; if (earlier < 0 || word[earlier] === "q") return earlier; return back(tally, word, earlier); }\n  const tally = new Tally(); back(tally, "uvwxyz", level); return tally.count;\n}\nconst table = [mark];\nfor (const level of JSON.parse("[0,1,3,-1,9,1.5]")) console.log(table[0](level));\n',
    {},
  ],
  [
    "a difference, rest",
    'function value(s, x) { return 1 / ((s + 0) - (x | 0) % 3); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'"-"\'), JSON.parse("-3")));\n',
    {},
  ],
  [
    "a difference, rest, two terms",
    'function value(s, x) { return 1 / ((s + 0 + 0) - (x | 0) % 3); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'"-"\'), JSON.parse("-6")));\n',
    {},
  ],
  [
    "a difference, product",
    'function value(s, x) { return 1 / ((s + 1) - (x & 1) * (x >> 31)); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'"-0e"\'), JSON.parse("-4")));\n',
    {},
  ],
  [
    "a difference, rest of a counter",
    'function value(s, x) { return 1 / ((s + (x & 1)) - (x | 0) % 2); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'"-"\'), JSON.parse("-4")));\n',
    {},
  ],
  [
    "a difference, list",
    'function value(s, x) { return 1 / ((s + 0) - (x | 0) % 3); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'["-"]\'), JSON.parse("-3")));\n',
    {},
  ],
  [
    "a difference, sum of text and shift",
    'function value(s, x) { return 1 / ((s + (x >> 31 & 0)) - (x | 0) % 3); }\nconst table = [value];\nconsole.log(table[JSON.parse("0")](JSON.parse(\'"-"\'), JSON.parse("-3")));\n',
    {},
  ],
  [
    "a difference in a loop",
    'function value(list, x) { let out = ""; for (const s of list) { const t = s + 0; out += 1 / (t - (x | 0) % 3) + " "; } return out; }\nconsole.log(value(JSON.parse(\'["-","1","-","0"]\'), JSON.parse("-3")));\n',
    {},
  ],
  [
    "a difference assigned",
    'function value(s, x) { let t = s + 0; t -= (x | 0) % 3; return 1 / t; }\nconsole.log(value(JSON.parse(\'"-"\'), JSON.parse("-3")), Object.is(JSON.parse(\'"-"\') + 0 - (JSON.parse("-3") | 0) % 3, 0));\n',
    {},
  ],
  [
    "a differences crossed",
    "function f0(s, x, y) { return 1 / ((s + 0) - (x | 0) % 3); }\nfunction g0(s, x, y) { const t = s + 0; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f1(s, x, y) { return 1 / ((s + 0) - (x & 1) * (x >> 31)); }\nfunction g1(s, x, y) { const t = s + 0; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f2(s, x, y) { return 1 / ((s + 0) - -(x & 4)); }\nfunction g2(s, x, y) { const t = s + 0; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f3(s, x, y) { return 1 / ((s + 0) - (x | 0) * 0); }\nfunction g3(s, x, y) { const t = s + 0; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f4(s, x, y) { return 1 / ((s + 1) - (x | 0) % 3); }\nfunction g4(s, x, y) { const t = s + 1; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f5(s, x, y) { return 1 / ((s + 1) - (x & 1) * (x >> 31)); }\nfunction g5(s, x, y) { const t = s + 1; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f6(s, x, y) { return 1 / ((s + 1) - -(x & 4)); }\nfunction g6(s, x, y) { const t = s + 1; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f7(s, x, y) { return 1 / ((s + 1) - (x | 0) * 0); }\nfunction g7(s, x, y) { const t = s + 1; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f8(s, x, y) { return 1 / ((0 + s) - (x | 0) % 3); }\nfunction g8(s, x, y) { const t = 0 + s; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f9(s, x, y) { return 1 / ((0 + s) - (x & 1) * (x >> 31)); }\nfunction g9(s, x, y) { const t = 0 + s; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f10(s, x, y) { return 1 / ((0 + s) - -(x & 4)); }\nfunction g10(s, x, y) { const t = 0 + s; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f11(s, x, y) { return 1 / ((0 + s) - (x | 0) * 0); }\nfunction g11(s, x, y) { const t = 0 + s; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f12(s, x, y) { return 1 / ((s + (x & 1)) - (x | 0) % 3); }\nfunction g12(s, x, y) { const t = s + (x & 1); let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f13(s, x, y) { return 1 / ((s + (x & 1)) - (x & 1) * (x >> 31)); }\nfunction g13(s, x, y) { const t = s + (x & 1); let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f14(s, x, y) { return 1 / ((s + (x & 1)) - -(x & 4)); }\nfunction g14(s, x, y) { const t = s + (x & 1); let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f15(s, x, y) { return 1 / ((s + (x & 1)) - (x | 0) * 0); }\nfunction g15(s, x, y) { const t = s + (x & 1); let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f16(s, x, y) { return 1 / (((s + 0) + 0) - (x | 0) % 3); }\nfunction g16(s, x, y) { const t = (s + 0) + 0; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f17(s, x, y) { return 1 / (((s + 0) + 0) - (x & 1) * (x >> 31)); }\nfunction g17(s, x, y) { const t = (s + 0) + 0; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f18(s, x, y) { return 1 / (((s + 0) + 0) - -(x & 4)); }\nfunction g18(s, x, y) { const t = (s + 0) + 0; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f19(s, x, y) { return 1 / (((s + 0) + 0) - (x | 0) * 0); }\nfunction g19(s, x, y) { const t = (s + 0) + 0; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f20(s, x, y) { return 1 / (((x & 1) + s + 0) - (x | 0) % 3); }\nfunction g20(s, x, y) { const t = (x & 1) + s + 0; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f21(s, x, y) { return 1 / (((x & 1) + s + 0) - (x & 1) * (x >> 31)); }\nfunction g21(s, x, y) { const t = (x & 1) + s + 0; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f22(s, x, y) { return 1 / (((x & 1) + s + 0) - -(x & 4)); }\nfunction g22(s, x, y) { const t = (x & 1) + s + 0; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f23(s, x, y) { return 1 / (((x & 1) + s + 0) - (x | 0) * 0); }\nfunction g23(s, x, y) { const t = (x & 1) + s + 0; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f24(s, x, y) { return 1 / (((x | 0) + s) - (x | 0) % 3); }\nfunction g24(s, x, y) { const t = (x | 0) + s; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f25(s, x, y) { return 1 / (((x | 0) + s) - (x & 1) * (x >> 31)); }\nfunction g25(s, x, y) { const t = (x | 0) + s; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f26(s, x, y) { return 1 / (((x | 0) + s) - -(x & 4)); }\nfunction g26(s, x, y) { const t = (x | 0) + s; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f27(s, x, y) { return 1 / (((x | 0) + s) - (x | 0) * 0); }\nfunction g27(s, x, y) { const t = (x | 0) + s; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f28(s, x, y) { return 1 / ((s + (x >>> 0)) - (x | 0) % 3); }\nfunction g28(s, x, y) { const t = s + (x >>> 0); let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f29(s, x, y) { return 1 / ((s + (x >>> 0)) - (x & 1) * (x >> 31)); }\nfunction g29(s, x, y) { const t = s + (x >>> 0); let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f30(s, x, y) { return 1 / ((s + (x >>> 0)) - -(x & 4)); }\nfunction g30(s, x, y) { const t = s + (x >>> 0); let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f31(s, x, y) { return 1 / ((s + (x >>> 0)) - (x | 0) * 0); }\nfunction g31(s, x, y) { const t = s + (x >>> 0); let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f32(s, x, y) { return 1 / ((s + y) - (x | 0) % 3); }\nfunction g32(s, x, y) { const t = s + y; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f33(s, x, y) { return 1 / ((s + y) - (x & 1) * (x >> 31)); }\nfunction g33(s, x, y) { const t = s + y; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f34(s, x, y) { return 1 / ((s + y) - -(x & 4)); }\nfunction g34(s, x, y) { const t = s + y; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f35(s, x, y) { return 1 / ((s + y) - (x | 0) * 0); }\nfunction g35(s, x, y) { const t = s + y; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f36(s, x, y) { return 1 / (((s + 0) * 1) - (x | 0) % 3); }\nfunction g36(s, x, y) { const t = (s + 0) * 1; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f37(s, x, y) { return 1 / (((s + 0) * 1) - (x & 1) * (x >> 31)); }\nfunction g37(s, x, y) { const t = (s + 0) * 1; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f38(s, x, y) { return 1 / (((s + 0) * 1) - -(x & 4)); }\nfunction g38(s, x, y) { const t = (s + 0) * 1; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f39(s, x, y) { return 1 / (((s + 0) * 1) - (x | 0) * 0); }\nfunction g39(s, x, y) { const t = (s + 0) * 1; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f40(s, x, y) { return 1 / ((+s + 0) - (x | 0) % 3); }\nfunction g40(s, x, y) { const t = +s + 0; let u = t; u -= (x | 0) % 3; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f41(s, x, y) { return 1 / ((+s + 0) - (x & 1) * (x >> 31)); }\nfunction g41(s, x, y) { const t = +s + 0; let u = t; u -= (x & 1) * (x >> 31); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f42(s, x, y) { return 1 / ((+s + 0) - -(x & 4)); }\nfunction g42(s, x, y) { const t = +s + 0; let u = t; u -= -(x & 4); return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nfunction f43(s, x, y) { return 1 / ((+s + 0) - (x | 0) * 0); }\nfunction g43(s, x, y) { const t = +s + 0; let u = t; u -= (x | 0) * 0; return Object.is(u, 0) + ' ' + Object.is(u, -0); }\nconst table = [f0, g0, f1, g1, f2, g2, f3, g3, f4, g4, f5, g5, f6, g6, f7, g7, f8, g8, f9, g9, f10, g10, f11, g11, f12, g12, f13, g13, f14, g14, f15, g15, f16, g16, f17, g17, f18, g18, f19, g19, f20, g20, f21, g21, f22, g22, f23, g23, f24, g24, f25, g25, f26, g26, f27, g27, f28, g28, f29, g29, f30, g30, f31, g31, f32, g32, f33, g33, f34, g34, f35, g35, f36, g36, f37, g37, f38, g38, f39, g39, f40, g40, f41, g41, f42, g42, f43, g43];\nconst values = JSON.parse('[\"-\", \"-0e\", \"-0.\", \"0\", \"\", 0, -0, 1.5, null, [], [\"-0\"]]'), numbers = JSON.parse(\"[-3,-4,0,3,4,-6]\");\nfor (let k = 0; k < table.length; k++) { let line = k + \":\"; for (const s of values) for (const x of numbers) line += \" \" + table[k](s, x, values[k % values.length]); console.log(line); }\n",
    {},
  ],
  [
    "a difference of numbers alone",
    'function value(a, x) { return 1 / (((a | 0) + 0) - (x | 0) % 3); }\nfunction other(a, b, x) { return 1 / ((a + (b | 0)) - (x | 0) % 3); }\nconsole.log(value(JSON.parse("0"), JSON.parse("-3")), other(JSON.parse("-0"), JSON.parse("0"), JSON.parse("-3")), other(JSON.parse("1.5"), 3, 4));\n',
    {},
  ],
  [
    "a method replaced on a class, value, 41",
    'var kept;\nfunction clean(n, a, b, c, d, e) { return n ? clean(n - 1, b, c, d, e, a) + a + b + c + d + e : 0; }\nfunction make(text) { function Link(v) { this.v = v; this.text = text; this.next = null; } const made = new Link(1); Link.prototype.first = [text]; Link.prototype.second = [text, text]; if (text.length > 9) made.next = new Link(2); return made; }\nvar top1 = make("xy" + process.argv.length);\nfunction walk(i) { let out = ""; for (;;) { const item = top1; if (!item) break; top1 = item.next; const a = item.first; const list = [a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a]; const b = item.second; kept = list; out += typeof b + (b && b.length); } return out; }\nsetTimeout(() => { Bun.gc(true); clean(99, 1, 2, 3, 4, 5); console.log([walk][process.argv.length - 2](1)); }, 1);\n',
    {
      "BUN_JSC_slowPathAllocsBetweenGCs": "1",
    },
  ],
  [
    "a method replaced on a class, record, 41",
    'var kept;\nfunction clean(n, a, b, c, d, e) { return n ? clean(n - 1, b, c, d, e, a) + a + b + c + d + e : 0; }\nfunction make(text) { function Link(v) { this.v = v; this.text = text; this.next = null; } const made = new Link(1); Link.prototype.first = { text }; Link.prototype.second = { text, more: 1 }; if (text.length > 9) made.next = new Link(2); return made; }\nvar top1 = make("xy" + process.argv.length);\nfunction walk(i) { let out = ""; for (;;) { const item = top1; if (!item) break; top1 = item.next; const a = item.first; const list = [a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a]; const b = item.second; kept = list; out += typeof b + (b && b.more); } return out; }\nsetTimeout(() => { Bun.gc(true); clean(99, 1, 2, 3, 4, 5); console.log([walk][process.argv.length - 2](1)); }, 1);\n',
    {
      "BUN_JSC_slowPathAllocsBetweenGCs": "1",
    },
  ],
  [
    "a method replaced on a class, text, 41",
    "var kept;\nfunction clean(n, a, b, c, d, e) { return n ? clean(n - 1, b, c, d, e, a) + a + b + c + d + e : 0; }\nfunction make(text) { function Link(v) { this.v = v; this.text = text; this.next = null; } const made = new Link(1); Link.prototype.first = text + '!'; Link.prototype.second = text + '?' + text; if (text.length > 9) made.next = new Link(2); return made; }\nvar top1 = make(\"xy\" + process.argv.length);\nfunction walk(i) { let out = \"\"; for (;;) { const item = top1; if (!item) break; top1 = item.next; const a = item.first; const list = [a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a]; const b = item.second; kept = list; out += typeof b + b; } return out; }\nsetTimeout(() => { Bun.gc(true); clean(99, 1, 2, 3, 4, 5); console.log([walk][process.argv.length - 2](1)); }, 1);\n",
    {
      "BUN_JSC_slowPathAllocsBetweenGCs": "1",
    },
  ],
  [
    "a method replaced on a class, method, 41",
    'var kept;\nfunction clean(n, a, b, c, d, e) { return n ? clean(n - 1, b, c, d, e, a) + a + b + c + d + e : 0; }\nfunction make(text) { function Link(v) { this.v = v; this.text = text; this.next = null; } const made = new Link(1); Link.prototype.first = function () { return text; }; Link.prototype.second = function () { return text + 1; }; if (text.length > 9) made.next = new Link(2); return made; }\nvar top1 = make("xy" + process.argv.length);\nfunction walk(i) { let out = ""; for (;;) { const item = top1; if (!item) break; top1 = item.next; const a = item.first; const list = [a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a, a]; const b = item.second; kept = list; out += typeof b; } return out; }\nsetTimeout(() => { Bun.gc(true); clean(99, 1, 2, 3, 4, 5); console.log([walk][process.argv.length - 2](1)); }, 1);\n',
    {
      "BUN_JSC_slowPathAllocsBetweenGCs": "1",
    },
  ],
  [
    "twelve parameters of a generator 41",
    "async function walk(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, list) { for await (const item of list) { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; item.missing(); } catch { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, [1, 2]));\n",
    {},
  ],
  [
    "twelve parameters of a generator 42",
    "async function walk(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, list) { for await (const item of list) { try { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; await null; item.missing(); } finally { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } catch {} } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, [1, 2]));\n",
    {},
  ],
  [
    "twelve parameters of a generator 43",
    "async function walk(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11, list) { for (const item of list) { try { await using held = { async [Symbol.asyncDispose]() {} }; n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; item.missing(); } catch { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, [1, 2]));\n",
    {},
  ],
  [
    "twelve locals of a generator 44",
    "async function walk(list) { let n0 = 0, n1 = 1, n2 = 2, n3 = 3, n4 = 4, n5 = 5, n6 = 6, n7 = 7, n8 = 8, n9 = 9, n10 = 10, n11 = 11; for await (const item of list) { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; item.missing(); } catch { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk([1, 2]));\n",
    {},
  ],
  [
    "twelve locals of a generator 45",
    "async function walk(list) { let n0 = 0, n1 = 1, n2 = 2, n3 = 3, n4 = 4, n5 = 5, n6 = 6, n7 = 7, n8 = 8, n9 = 9, n10 = 10, n11 = 11; for await (const item of list) { try { try { n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; await null; item.missing(); } finally { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } catch {} } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk([1, 2]));\n",
    {},
  ],
  [
    "twelve locals of a generator 46",
    "async function walk(list) { let n0 = 0, n1 = 1, n2 = 2, n3 = 3, n4 = 4, n5 = 5, n6 = 6, n7 = 7, n8 = 8, n9 = 9, n10 = 10, n11 = 11; for (const item of list) { try { await using held = { async [Symbol.asyncDispose]() {} }; n0++; n1++; n2++; n3++; n4++; n5++; n6++; n7++; n8++; n9++; n10++; n11++; item.missing(); } catch { console.log(n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11); } } return [n0, n1, n2, n3, n4, n5, n6, n7, n8, n9, n10, n11].join(); }\nconsole.log(await walk([1, 2]));\n",
    {},
  ],
  [
    "a list and a step, object, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, t++",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; t++; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object of a class, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nclass Given { valueOf() { calls++; return 1; } }\nconst given = new Given();\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object of a class, t++",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nclass Given { valueOf() { calls++; return 1; } }\nconst given = new Given();\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; t++; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, text, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { toString() { calls++; return \'4\'; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, text, t++",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { toString() { calls++; return \'4\'; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; t++; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, step after the list",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; out[i] = new Array(width); ++t; } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, while",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; let i = 0; while (i < n) { let t = p; ++t; out[i] = new Array(width); i++; } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, object, two steps",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p, u = p; ++t; ++u; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, a parameter that is the module's",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { step(out, width, n, given); }\nfunction step(out, width, n, p) { for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, size 64",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; return 1; } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {
      "SIZE": "64",
    },
  ],
  [
    "a list and a step, object that throws, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = { valueOf() { calls++; throw new RangeError(\'x\'); } };\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, bigint, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = 5n;\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, number, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = 7;\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
  [
    "a list and a step, symbol, ++t",
    'const size = +(process.env.SIZE || 12), held = new Map();\nconst call = (work, ...rest) => { held.set(0, work); try { return held.get(0)(...rest); } catch (e) { return e.name; } };\nlet calls = 0, ends = "";\nconst given = Symbol(\'s\');\nfunction fill(out, width, n) { const p = given; for (let i = 0; i < n; i++) { let t = p; ++t; out[i] = new Array(width); } }\nfor (let h = 0; h < 40; h++) { const made = new Array(size).fill(null); const end = call(fill, made, 3, size); if (end) ends = end; ends += made.length + (made[size - 1] ? made[size - 1].length : "none"); }\nconsole.log(calls, ends.slice(0, 60));\n',
    {},
  ],
];

test.concurrent.each(files)("steps and lists: %s", async (_, program, environment) => {
  using dir = tempDir("aot-values-of-loops", { "program.js": program });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1", ...environment };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", "program.js", "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), "program.js"], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
