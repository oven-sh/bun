import { rand, pick, vocabulary, start, done } from "../harness.mjs";
class Side {
  levels = [];
  constructor(sign) {
    this.sign = sign;
  }
  find(price) {
    let lo = 0,
      hi = this.levels.length;
    while (lo < hi) {
      const m = (lo + hi) >>> 1;
      if (this.levels[m].price * this.sign < price * this.sign) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  add(o) {
    const i = this.find(o.price);
    if (this.levels[i]?.price === o.price) this.levels[i].queue.push(o);
    else this.levels.splice(i, 0, { price: o.price, queue: [o] });
  }
  get best() {
    return this.levels.at(-1);
  }
}
class Book {
  bids = new Side(1);
  asks = new Side(-1);
  open = new Map();
  submit(o) {
    const [own, other] = o.side === "buy" ? [this.bids, this.asks] : [this.asks, this.bids],
      trades = [];
    while (o.qty > 0 && other.best && (o.price - other.best.price) * own.sign >= 0) {
      const { queue, price } = other.best,
        top = queue[0],
        qty = Math.min(top.qty, o.qty);
      if (qty) trades.push({ price, qty, maker: top.id, taker: o.id });
      top.qty -= qty;
      o.qty -= qty;
      if (!top.qty) {
        queue.shift();
        this.open.delete(top.id);
        if (!queue.length) other.levels.pop();
      }
    }
    if (o.qty) {
      own.add(o);
      this.open.set(o.id, o);
    }
    return trades;
  }
  cancel(id) {
    const o = this.open.get(id);
    if (o) {
      o.qty = 0;
      this.open.delete(id);
    }
  }
}
const symbols = vocabulary(16),
  books = Object.fromEntries(symbols.map(s => [s, new Book()]));
start();
let sum = 0;
for (let id = 0; id < 4000000; id++) {
  const b = books[pick(symbols)];
  if (rand(5) === 0) b.cancel(id - rand(200));
  else
    for (const t of b.submit({
      id,
      side: rand(2) ? "buy" : "sell",
      price: 1000 + rand(40) + ((id >> 12) & 63),
      qty: 1 + rand(100),
    }))
      sum += t.price * t.qty;
}
done(sum);
