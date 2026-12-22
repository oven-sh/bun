class Order {
  constructor(total) {
    this.total = total;
    this.run = () => "ran " + total;
    this.note = 1;
  }
  shout() {
    return "order " + this.total;
  }
}
class Refund {
  constructor(amount) {
    this.amount = amount;
  }
}
class Coupon {
  constructor(code) {
    this.code = code;
  }
}
function show(item) {
  let out = "" + item.total;
  if (typeof item !== "number") out += "/" + item.total;
  return out;
}
const edited = new Order(7);
delete edited.note;
const rows = [
  ...JSON.parse('[{"total":1,"note":2},{"amount":3}]'),
  new Order(2),
  new Refund(3),
  new Coupon(4),
  edited,
  9,
];
for (let i = 0; i < rows.length; i++) console.log(show(rows[i]));
