// One decorator gives two classes a getter of one name, and the store tests the guards of both at once. Each class runs its own closure.
// STATISTIC: AssignedMemberChecks >= 2
const ignore = function (value) {};
const constant = answer => () => ({ get() { return answer; }, set: ignore });
class Base { a = 0; @constant(1) accessor rank; }
class Heir extends Base { b = 0; @constant(2) accessor rank; }
function ranks(either, base, heir) {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    either.rank = 0;
    const first = base.rank, second = heir.rank, third = base.rank;
    sum = (sum + first * 100 + second * 10 + third) | 0;
  }
  return sum;
}
console.log(ranks(new Base(), new Base(), new Heir()), ranks(new Heir(), new Base(), new Heir()));
