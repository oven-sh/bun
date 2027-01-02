class Parser {
  constructor(count) {
    this.items = [1, 2, 3].map(function item(n) {
      if (n === count) throw new RangeError(`no ${n}`);
      return n;
    });
  }
}
function main() {
  console.log(new Parser(process.argv.length).items.length);
}
main();
