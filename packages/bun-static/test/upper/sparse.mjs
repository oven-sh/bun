// An array of objects that is sparse at first, and gets dense.
const count = 100_000 * process.argv.length;
const boxes = [];
for (let n = count - 1; n >= 0; n--) boxes[n] = { name: "box " + n };
let right = 0;
for (let n = 0; n < count; n++) if (boxes[n].name === "box " + n) right++;
console.log(right === count);
