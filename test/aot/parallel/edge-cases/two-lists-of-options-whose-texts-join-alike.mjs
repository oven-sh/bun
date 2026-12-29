// Two lists of options that differ only in where their texts end.
function a(x) {
  let s = "";
  for (let i = 0; i < 2; i++) s += (x + i).toLocaleString("en-US", { a: "x", style: "percent" }) + " ";
  return s;
}
function b(x) {
  let s = "";
  for (let i = 0; i < 2; i++) s += (x + i).toLocaleString("en-US", { a: "x\x000\x00style\x000\x00percent" }) + " ";
  return s;
}
const n = process.argv.length * 0 + 2;
console.log(a(n), b(n));
