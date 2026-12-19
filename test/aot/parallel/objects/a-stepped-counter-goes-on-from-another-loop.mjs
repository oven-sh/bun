// A loop whose counter goes on where another loop's counter ended, stepping by two, three or four, stores past the counter up to the list's end.
const out = [];
const lists = {
  full: n => new Array(n).fill(0),
  empty: n => new Array(n),
  short: n => new Array(n - 1).fill(0),
  long: n => new Array(n + 3).fill(0),
  doubles: n => new Array(n).fill(0.5),
  texts: n => new Array(n).fill("t"),
  view: n => new Int32Array(n),
};
function byTwo(w, n) {
  let i = 0;
  for (; i < 8; i += 2) {
    w[i] = i;
    w[i + 1] = -i;
  }
  for (; i < 40; i += 2) {
    w[i] = (w[i - 2] + n) | 0;
    w[i + 1] = (w[i - 1] - w[i - 8]) | 0;
  }
  return i;
}
function byTwoFromOne(w, n) {
  let i = 1;
  for (; i < 8; i += 2) w[i] = n;
  for (; i < 40; i += 2) {
    w[i] = (w[i - 1] + n) | 0;
    w[i + 1] = (w[i - 2] ^ n) | 0;
  }
  return i;
}
function byThree(w, n) {
  let i = 0;
  for (; i < 7; i += 3) w[i] = n;
  for (; i < 14; i += 6) w[i + 1] = n;
  for (; i <= 37; i += 3) {
    w[i] = n + 1;
    w[i + 2] = w[i - 1];
  }
  return i;
}
function unlike(w, n) {
  let i = 0;
  for (; i < n % 7; i += 1) w[i] = i;
  for (; i < 39; i += 2) {
    w[i] = n;
    w[i + 1] = i;
  }
  return i;
}
function leaves(w, n) {
  let i = 2;
  for (; i < 12; i += 4) {
    if (w[i] === n) break;
    w[i + 3] = n;
  }
  for (; i < 38; i += 4) {
    w[i] = i;
    w[i + 3] = n;
  }
  return i;
}
for (const [name, make] of Object.entries(lists)) {
  for (const run of [byTwo, byTwoFromOne, byThree, unlike, leaves]) {
    for (let n = 1; n < 30; n++) {
      const w = make(40);
      const i = run(w, n);
      if (n === 3 || n === 29) out.push(name + " " + run.name + " " + i + " " + w.length + " " + Array.from(w).join());
    }
  }
}
console.log(out.join("\n"));
