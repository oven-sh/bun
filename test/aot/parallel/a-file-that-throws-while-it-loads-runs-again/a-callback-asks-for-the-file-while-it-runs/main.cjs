// Another file's callback asks for the file while it runs. The file then throws, the error is caught, and a second require() runs the file again.
const registry = require("./registry.cjs");
let held;
registry.onLoad(() => {
  held = require("./lib.cjs");
});
for (let turn = 0; turn < 2; turn++) {
  try {
    console.log(require("./lib.cjs").name, held.name);
  } catch (error) {
    console.log("caught", error.message);
  }
}
