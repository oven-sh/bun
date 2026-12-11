// An error names each function once, whether it is made in a speculative body or behind a wrong guess.
// STATISTIC: SpeculativeBodies >= 1
// The compiler cannot tell which function this is, so what it is handed escapes.
const unseen = name => Reflect[process.argv[9] ?? name];
function area(box) {
  const size = (box.width * box.height) / 2 + 0.5;
  if (size < 0) throw new RangeError("negative");
  return size;
}
function volume(box) {
  return area(box) * box.depth;
}
function refuse() {
  throw new TypeError("refused");
}
for (const key of ["width", "height", "depth"]) {
  for (const value of [2.5, -1.5, "-1", { valueOf: refuse }]) {
    const box = { width: 1.5, height: 2.5, depth: 3.5 };
    unseen("set")(box, key, value);
    try {
      console.log(volume(box), unseen("apply")(volume, null, [box]));
    } catch (error) {
      console.log(error.message, error.stack.match(/(?<=at )(refuse|area|volume)\b/g).join());
    }
  }
}
