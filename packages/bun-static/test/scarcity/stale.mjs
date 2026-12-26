// The heap stays small, since these bytes are outside of it.
const count = 35e6 * process.argv.length;
function sumOfView(count) {
  const view = new Float64Array(count).fill(7);
  return view.length + view.subarray(view.length - 9)[3];
}
const sums = [1, 2, 3].map(() => sumOfView(count));
console.log(sums[2], process.resourceUsage().maxRSS >> 10 < 800);
