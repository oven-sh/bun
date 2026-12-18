// More pairs of reads may be of one element than share their values. The elements only grow.
// Env: BUN_JSC_useJSThreads=1
// COUNTER: operationAOTPauseBurst >= 5
const word = new Int32Array(new SharedArrayBuffer(4 * 8192));
const list: number[] = [];
for (let i = 0; i < 64; i++) list.push(i + 0.5);

function stepsBack(x: number[], y: number[], count: number, at: number) {
  let sum = 0;
  for (let i = 0; i < count; i++) {
    sum += x[0] * y[at + 0] * word[i]; sum += x[1] * y[at + 1] * word[i]; sum += x[2] * y[at + 2] * word[i];
    sum += x[3] * y[at + 3] * word[i]; sum += x[4] * y[at + 4] * word[i]; sum += x[5] * y[at + 5] * word[i];
    sum += x[6] * y[at + 6] * word[i]; sum += x[7] * y[at + 7] * word[i]; sum += x[8] * y[at + 8] * word[i];
    sum += x[9] * y[at + 9] * word[i]; sum += x[10] * y[at + 10] * word[i]; sum += x[11] * y[at + 11] * word[i];
    sum += x[12] * y[at + 12] * word[i]; sum += x[13] * y[at + 13] * word[i]; sum += x[14] * y[at + 14] * word[i];
    sum += x[15] * y[at + 15] * word[i]; sum += x[16] * y[at + 16] * word[i]; sum += x[17] * y[at + 17] * word[i];
    sum += x[18] * y[at + 18] * word[i]; sum += x[19] * y[at + 19] * word[i]; sum += x[20] * y[at + 20] * word[i];
    sum += x[21] * y[at + 21] * word[i]; sum += x[22] * y[at + 22] * word[i]; sum += x[23] * y[at + 23] * word[i];
    sum += x[24] * y[at + 24] * word[i]; sum += x[25] * y[at + 25] * word[i]; sum += x[26] * y[at + 26] * word[i];
    sum += x[27] * y[at + 27] * word[i]; sum += x[28] * y[at + 28] * word[i]; sum += x[29] * y[at + 29] * word[i];
    sum += x[30] * y[at + 30] * word[i]; sum += x[31] * y[at + 31] * word[i]; sum += x[32] * y[at + 32] * word[i];
    sum += x[33] * y[at + 33] * word[i]; sum += x[34] * y[at + 34] * word[i]; sum += x[35] * y[at + 35] * word[i];
    sum += x[36] * y[at + 36] * word[i]; sum += x[37] * y[at + 37] * word[i]; sum += x[38] * y[at + 38] * word[i];
    sum += x[39] * y[at + 39] * word[i]; sum += x[40] * y[at + 40] * word[i]; sum += x[41] * y[at + 41] * word[i];
    sum += Math.max(0, y[at + 41] - x[41]);
  }
  return sum;
}

const writer = new Thread(() => {
  for (let value = 100.5; !Atomics.load(word, 7000); value++) {
    list[41 + word[0]] = value;
    // The first stores take the list's lock. If one had to wait for a burst, loops would do without bursts for up to 100 ms.
    if (value === 100_000.5) Atomics.store(word, 6000, 1);
  }
});
while (!Atomics.load(word, 6000));
let back = 0;
for (let round = 0; round < 60_000; round++) back += stepsBack(list, [list, list][word[0]], (round % 3000 ? 2 : 5000) + (word[0] & 1), word[1] & 7);
Atomics.store(word, 7000, 1);
writer.join();
console.log(back);
export {};
