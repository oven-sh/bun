// The variables of a function that runs once a load are captured. Each load has its own.
for (globalThis.attempt = 1; globalThis.attempt < 5; globalThis.attempt++) {
  try {
    const { next, list, Named } = require("./lib.cjs");
    console.log(next(), next(), list(), Named.name, new Named().label());
  } catch (error) {
    console.log(error.message);
  }
}
