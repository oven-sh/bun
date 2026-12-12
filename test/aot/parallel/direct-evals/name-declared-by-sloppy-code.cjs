// A strict eval of one word does not read the variable that sloppy code has declared under that word.
function outer(arguments, implements) {
  return function () {
    "use strict";
    console.log(typeof eval("arguments"));
    try {
      console.log(eval("implements"));
    } catch (error) {
      console.log(error.name);
    }
  };
}
outer(1, 2)();
module.exports = outer;
