// A constructor function's method is found on the prototype that another one made.
// Flags: --aot-harden=proof-checks
function main() {
  const count = JSON.parse("[2]")[0];
  let length = process.argv.length;
  function Base() {}
  Base.prototype.method = function () {
    return length;
  };
  function Middle() {
    this.written = 1;
    this.found = this.method();
  }
  Middle.prototype = new Base();
  function Top() {}
  Top.prototype = new Middle();
  console.log(new Middle(...process.argv).found === length, count);
  new Top()[process.argv[0]] = 1;
}
main();
