// A class of a load that threw leaves nothing on the class of the next, also where nobody makes an object of it.
for (globalThis.attempt = 1; globalThis.attempt < 4; globalThis.attempt++) {
  try {
    console.log(JSON.stringify(require("./lib.cjs")));
  } catch (error) {
    console.log(error.message);
  }
}
