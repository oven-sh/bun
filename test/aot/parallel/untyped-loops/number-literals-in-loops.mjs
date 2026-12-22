// Literals of numbers that a loop makes and inner loops sort, reverse, sum and store into: whole numbers, fractions, masks; holes, texts and undefined stored behind them; a prototype with elements.
// STATISTIC: ArrayLiteralsAllocatedForLoops >= 2
function show(l) {
  let t = "[";
  for (let i = 0; i < l.length; i++)
    t +=
      (i ? "," : "") +
      (Object.hasOwn(l, i) ? (Object.is(l[i], -0) ? "-0" : typeof l[i] === "string" ? "'" + l[i] : String(l[i])) : "_");
  return t + "]";
}
function insertion(turns) {
  let n = 0,
    all = "";
  for (let k = 0; k < turns; k++) {
    const l = [5, 3, 9, 1, 7, 2, 8, k & 7];
    for (let i = 1; i < l.length; i++) {
      const x = l[i];
      let j = i - 1;
      while (j >= 0 && l[j] > x) {
        l[j + 1] = l[j];
        j--;
      }
      l[j + 1] = x;
    }
    n += l[0];
    if (k < 3) all += show(l);
  }
  return all + n;
}
function bubble(turns) {
  let n = 0,
    all = "";
  for (let k = 0; k < turns; k++) {
    const l = [5, 3, 9, 1, 7, 2, 8, k & 7];
    for (let i = 0; i < l.length; i++)
      for (let j = 0; j + 1 < l.length - i; j++)
        if (l[j] > l[j + 1]) {
          const t = l[j];
          l[j] = l[j + 1];
          l[j + 1] = t;
        }
    n += l[0] + l[7];
    if (k < 3) all += show(l);
  }
  return all + n;
}
function reverse(turns) {
  let n = 0,
    all = "";
  for (let k = 0; k < turns; k++) {
    const l = [k & 3, 4, k & 15, 2147483647, -2147483648];
    for (let i = 0, j = l.length - 1; i < j; i++, j--) {
      const t = l[i];
      l[i] = l[j];
      l[j] = t;
    }
    n += l[4];
    if (k < 3) all += show(l);
  }
  return all + n;
}
function changed(turns) {
  let all = "";
  for (let k = 0; k < turns; k++) {
    const l = [3, 1, 2, k & 7];
    if (k === 2) l[1] = 0.5;
    if (k === 3) l[2] = "t";
    if (k === 4) delete l[0];
    if (k === 5) l.length = 7;
    if (k === 6) l[9] = undefined;
    if (k === 7) {
      delete l[2];
      Object.setPrototypeOf(l, special);
    }
    for (let i = 1; i < l.length; i++) {
      const x = l[i];
      let j = i - 1;
      while (j >= 0 && l[j] > x) {
        l[j + 1] = l[j];
        j--;
      }
      l[j + 1] = x;
    }
    all += show(l);
  }
  return all;
}
function moved(turns) {
  let all = "";
  for (let k = 0; k < turns; k++) {
    const l = [1, 2, 3, 4];
    for (let i = 0; i < l.length && i < 9; i++) {
      l[i + 1] = l[i];
      if (i > k) break;
    }
    all += show(l);
  }
  return all;
}
function fractions(turns) {
  let n = 0;
  for (let k = 0; k < turns; k++) {
    const v = [0.5, 1.5, k / 4, 2];
    for (let i = 0; i < v.length; i++) v[i] = v[i] * 0.5;
    for (let i = 0; i < v.length; i++) n += v[i];
  }
  return n;
}
function counts(turns) {
  let all = "";
  for (let k = 0; k < turns; k++) {
    const c = [0, 0, 0, 0];
    for (let i = 0; i < 12; i++) c[(i * k) & 3] += k === 4 ? 0.25 : 1;
    for (let i = 0; i < 4; i++) all += c[i] + " ";
  }
  return all;
}
const special = Object.create(Array.prototype, { 2: { value: 6, writable: true } });
const kept = [];
function keeps(turns) {
  for (let k = 0; k < turns; k++) {
    const l = [4, 2, k & 7];
    for (let i = 0; i < l.length; i++) if (l[i] > 3) l[i] = 3;
    kept.push(l);
  }
  kept[1][0] = 1.5;
  kept[2][0] = "z";
  kept[0].push(8);
  return kept.map(show).join();
}
for (const f of [insertion, bubble, reverse, changed, moved, fractions, counts, keeps])
  console.log(f.name, f(9), f(1), f(0));
