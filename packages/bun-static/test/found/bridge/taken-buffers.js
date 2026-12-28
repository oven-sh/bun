// Only the script knows how it takes a buffer.
import vm from "node:vm";

function main(size) {
  const { keep, take } = vm.runInThisContext(
    "{ let kept; ({ keep(x) { kept = x; }, take: name => new Uint8Array(kept.buffer[name]()) }); }",
  );
  const view = new Uint8Array(size).fill(7);
  const part = view.subarray(2);
  keep(view);
  const taken = take([..."refsnart"].reverse().join(""));
  view[0] = part[0] = 1;
  console.log(view.length, view[0], part.length, part.byteOffset, taken[0], taken[2]);
  try {
    view.fill(1);
  } catch (error) {
    console.log(error.name);
  }
}
main(process.argv.length + 400);
