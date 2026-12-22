const parts = JSON.parse("[0.5,1.25]");
const list = JSON.parse("[1.5,2.5,3.5,4.5,5.5,6.5,7.5,8.5]");
let asked = 0,
  seen = 0;
const low = parts[0],
  odd = [
    {
      valueOf() {
        if (++asked === 4) throw new RangeError("fourth");
        return 2;
      },
    },
    1.25,
  ][JSON.parse("0")];
function scale(a, b) {
  return a * b;
}
function total(turn) {
  let sum = turn & 1;
  try {
    for (let i = 0; i < list.length; i++) {
      sum = sum + list[i] + scale(low, odd);
      seen = i;
    }
  } catch (error) {
    return [sum, seen, error.message].join();
  }
  return sum;
}
console.log(total(0), asked, total(1), asked);
