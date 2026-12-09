// Tests of numbers that are a known way apart
const hash = text => { let sum = 0; for (const c of text) sum = (sum * 31 + c.charCodeAt(0)) | 0; return sum; };
const heads = ["let k = e * 4; k < e * 4 + 4; k++", "let k = e; k <= e + 2; k++", "let k = e + 3; k > e; k--", "let k = e + 1; k >= e - 1; k--", "let k = e - 2; k < e + 3; k += 2", "let k = e; k < e; k++", "let k = e; k <= e; k++", "let k = e + 1; k < e; k++",
  "let k = e | 0; k < ((e | 0) + 3 | 0) && c < 9; k++", "let k = (e + 1) | 0; k > (e | 0) && c < 9; k--", "let k = e; k < e + 3 && c < 9; k = (k + 1) | 0", "let k = e, end = k + 20; k < end; k++", "let k = e * e; k < e * e + 3; k++", "let k = -e; k < -e + 2; k++"];
const bodies = ["s += ':' + k;", "s += l[k] + ':';", "if (k & 1) continue; s += k;", "if (c === 1) break; s += k;", "if (c === 1) e++; s += k;", "if (c === 0) k++; s += k;", "s += k < e + 1 ? 'a' : k > e + 1 ? 'b' : 'c';"];
const starts = [0, 1, 2, 3, -1, 5, 2147483646, 2147483645, -2147483647, -2147483648, 536870911, 46341, 0.5, -0, "1", NaN, undefined];
let serial = 0;
for (const head of heads) {
  const all = [];
  for (const body of bodies) {
    const run = new Function("e", "l", `/* ${++serial} */ let s = "", c = -1; for (${head}) { if (++c > 24) break; ${body} } return s;`);
    for (let r = 0; r < 40; r++) all.push(run(r & 3, [1, 2, 3, 4, 5, 6, 7, 8]));
    for (const e of starts) all.push(run(e, [1, 2, 3]));
  }
  console.log(head, hash(all.join()));
}
