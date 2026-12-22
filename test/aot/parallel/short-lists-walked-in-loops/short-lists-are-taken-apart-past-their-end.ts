function apart(n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [1, 2] as number[];
    const [d = 7, e = 8, f = 9] = [i] as number[];
    const [g, ...h] = [1, 2, 3];
    const [, k] = [5, 6];
    const [m] = [] as number[];
    if (i === n - 1) s = [a, b, c, d, e, f, g, h.join("+"), k, m].join();
  }
  return s;
}
function kept(n: number): string {
  const l: number[] = [1, 2];
  let s = "";
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = l;
    if (i === n - 1) s = [a, b, c, d].join();
  }
  return s;
}
function long(n: number): string {
  let c = 0,
    s = 0;
  for (let i = 0; i < n; i++)
    for (const x of [
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31,
      32, 33, 34, 35, 36, 37, 38, 39, 40,
    ]) {
      c++;
      s += x;
    }
  return c + " " + s;
}
function early(n: number): string {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const it = [1, 2, 3][Symbol.iterator]();
    it.next();
    const second = it.next();
    it.next();
    const end = it.next(),
      past = it.next();
    s += (second.value as number) + (end.done ? 10 : 0) + (past.done ? 100 : 0) + (past.value === undefined ? 1000 : 0);
  }
  return "" + s;
}
console.log(apart(1), apart(50));
console.log(kept(1), kept(50));
console.log(long(0), long(1), long(50));
console.log(early(1), early(50));
