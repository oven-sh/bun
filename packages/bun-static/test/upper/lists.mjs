const ones = new Array(+process.argv[2]).fill(1);
const ends = (sum, x, ...rest) => (x === undefined ? sum : ends(sum + x, ...rest));
const goesOn = (...all) => 1 + goesOn(...all);
const sum = ends(0, ...ones);
try {
  goesOn(...new Array(20 * sum).fill(1));
} catch (error) {
  console.log(sum, error.name);
}
