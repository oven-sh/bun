// Loops that hold another row in each turn read no garbage while the rows are converted, moved, frozen and replaced.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
const n = 16;
const newRow = () => Array.from({ length: n + 1 }, () => 1.5);
const newMatrix = () => Array.from({ length: n }, newRow);
const a = newMatrix();
const b = newMatrix();

function multiply(a, b, c) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += a[i][k] * b[k][j];
      c[i][j] = sum;
    }
  }
}

const state = { isDone: false, products: 0 };
function countWrongSums() {
  const c = newMatrix();
  let wrong = 0;
  for (; !state.isDone; state.products++) {
    multiply(a, b, c);
    for (const row of c) for (let j = 0; j < n; j++) if (row[j] !== 2.25 * n) wrong++;
  }
  return wrong;
}

const threads = [0, 1, 2].map(() => new Thread(countWrongSums));
for (let round = 0; round < 600; round++) {
  // Long enough for the loops to stop fencing.
  for (const goal = state.products + 60; state.products < goal;);
  const rows = round % 5 ? b : a;
  for (const row of rows) {
    if (round % 4 === 0) row.shift();
    else if (round % 4 === 1) row.push(...row);
    row[n] = NaN;
  }
  if (round % 8 === 7) Object.freeze(rows[3]);
  for (let i = 0; i < n; i++) rows[i] = newRow();
}
state.isDone = true;
console.log(threads.map(thread => thread.join()));
