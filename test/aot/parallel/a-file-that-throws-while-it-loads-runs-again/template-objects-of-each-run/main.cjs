// A tagged template has one array for each run of its file, also for a function that an earlier run left behind.
globalThis.attempt = 0;
globalThis.left = [];
for (let turn = 0; turn < 3; turn++) {
  try {
    require("./throws.cjs");
  } catch (error) {
    console.log(error.message);
  }
}
const held = left.map(({ get }) => get());
console.log(left.map(({ get, first }, index) => first === held[index] && get() === held[index]).join());
console.log(left.map(({ late }) => late() === late()).join());
console.log(new Set([...held, ...left.map(({ late }) => late())]).size);
