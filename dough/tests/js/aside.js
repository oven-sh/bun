// A constructor whose copy hands over at once is left to plaits, which turn calls away now and then
const Wide = new Function(`return class Wide { constructor(o) { let s = o.size; ${"s = (s * 3 + o.size) % 1009;".repeat(60)} this.s = s; } }`)();
function build(n, o) {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += new Wide(o).s;
  return sum;
}
let all = 0;
for (let i = 0; i < 2000; i++) all += build(50, { size: i });
for (let k = 0; k < 400; k++) all += build(500, { ["other" + (k % 40)]: k, size: k });
console.log(all);
