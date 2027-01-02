// default, open, sealed
let source = [1];
const lengthen = () => (source.push(1, 2, 3), source);
const restOf = ([first = lengthen()[0] ?? 0, ...rest]) => rest.length;
const secondOf = ([first = -lengthen().length, second]) => second;
const empty = () => (source = process.argv.slice(2).map(Number));
console.log(restOf(empty()) === 0 && secondOf(empty()) === undefined ? "done" : "went on");
