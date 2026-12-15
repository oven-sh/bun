// A tagged template has one array for each run of its file, also in a loop, in a function that a loop calls, in a closure and in a generator.
globalThis.attempt = 0;
globalThis.left = [];
for (let turn = 0; turn < 3; turn++) {
  try {
    require("./throws.cjs");
  } catch (error) {
    console.log(error.message);
  }
}
console.log(left.length, left.map(({ all }) => all().join()).join(" "));
console.log(left.map(({ all }) => all().join()).join(" "));
console.log(new Set(left.flatMap(({ arrays }) => [...arrays])).size);
