// A method books what its caller hands it under a day and an hour, and loops of ticket offices call it: the number is read in front of the loop, and each day's row takes it by its kind. Prices that are no numbers, days of every kind, offices that book otherwise.
"use strict";
class Office {
  constructor(days) {
    this.days = days;
    this.booked = 0;
  }
  book(price, day, hour) {
    this.days[day][hour] = price;
    this.booked++;
  }
  evening(price, from) {
    for (let day = 0; day < this.days.length; day++) {
      const open = this.days[day].length;
      for (let hour = from; hour < open; hour++) this.book(price, day, hour);
    }
    return this.booked;
  }
  weekend(price, half) {
    const last = this.days.length - 1;
    for (let hour = 0; hour < this.days[last].length; hour++) {
      this.book(price, last, hour);
      if (hour % 2) this.book(price * half, last - 1, hour);
    }
    return this.booked;
  }
  noon(prices) {
    let day = 0;
    for (const price of prices) this.book(price, day++, 1);
    return day;
  }
  takings() {
    let sum = 0;
    for (const day of this.days)
      for (let hour = 0; hour < day.length; hour++) sum += typeof day[hour] === "number" ? day[hour] : 0.125;
    return Math.round(sum * 1e4) / 1e4;
  }
}
class Kiosk {
  constructor(hours, days) {
    this.hours = hours;
    this.slots = new Float32Array(hours * days);
    this.booked = 0;
  }
  book(price, day, hour) {
    this.slots[hour + day * this.hours] = price;
  }
  evening(price, from) {
    for (let slot = this.slots.length - 1; slot >= from; slot--) this.book(price, 0, slot);
    return this.booked;
  }
  takings() {
    let sum = 0;
    for (const price of this.slots) sum += price;
    return Math.round(sum * 100) / 100;
  }
}
const week = (days, hours, price) =>
    Array.from({ length: days }, () => Array.from({ length: hours }, (_, hour) => hour * price)),
  said = office =>
    office.days
      .map(day =>
        day !== null && typeof day === "object"
          ? Array.from(day, p =>
              Object.is(p, -0) ? "-0" : typeof p === "number" ? Math.round(p * 1e4) / 1e4 : typeof p + String(p),
            ).join(" ")
          : String(day),
      )
      .join("/"),
  told = (office, run) => {
    let end;
    try {
      end = String(run(office));
    } catch (error) {
      end = error.constructor.name;
    }
    return end + " " + said(office);
  };
for (let k = 0; k < 150; k++) {
  const a = new Office(week(3, 4, 1)),
    b = new Office(week(2, 5, 0.5));
  a.evening(k, 1);
  b.evening(k / 4, 0);
  a.weekend(k, 2);
  b.noon([k, 0.5]);
  a.takings();
  b.takings();
  new Kiosk(3, 2).evening(k / 2, 1);
}
console.log(
  told(new Office(week(3, 3, 1)), o => o.evening(7, 1)),
  "|",
  told(new Office(week(2, 4, 0.5)), o => o.evening(2.5, 2)),
  "|",
  told(new Office(week(3, 3, 2)), o => o.weekend(9, 0.5)),
  "|",
  told(new Office(week(3, 3, 2)), o => o.noon([4, 5.5, 6])),
);
const prices = [
  0,
  -0,
  12.75,
  NaN,
  -Infinity,
  2 ** 31,
  -(2 ** 53),
  4e-320,
  "9",
  "free",
  null,
  undefined,
  true,
  15n,
  { valueOf: () => 3 },
  [2],
];
for (const price of prices)
  console.log(
    typeof price === "object" && price ? "object" : String(price),
    told(new Office(week(2, 3, 1)), o => o.evening(price, 1)),
    told(new Office(week(2, 3, 0.25)), o => o.weekend(price, 2)),
    told(new Office([[1], [0.5, 1], ["a", "b", "c"], [, 4], new Uint8ClampedArray(2), new Float64Array(2)]), o =>
      o.evening(price, 0),
    ),
    told(new Office(week(2, 2, 1)), o => o.noon([price, 1])),
    new Kiosk(2, 2).evening(typeof price === "bigint" ? 0 : price, 0),
  );
console.log(
  told(new Office([Object.freeze([1, 2]), [3, 4]]), o => o.evening(5, 0)),
  told(new Office([[1, 2], null]), o => o.evening(5, 0)),
  told(new Office([[1, 2], undefined, [3]]), o => o.book(1, 1, 0)),
  told(new Office([[1], [2]]), o => o.book(0.5, 0, 5)),
  told(new Office([[1, 2]]), o => o.book(7, 0, "1")),
  told(new Office([[1, 2]]), o => o.book(7, 0, 1.5)),
  told(new Office([[1, 2]]), o => o.book(7, -1, 0)),
  told(new Office(week(1, 2, 1)), o => o.noon([1, 2, 3])),
  told(new Office([]), o => o.evening(1, 0)),
  told(new Office(week(2, 3, 1)), o => o.evening(1, "1")),
  told(new Office(week(2, 3, 1)), o => o.evening(1, 0.5)),
  told(new Office(week(2, 3, 1)), o => o.evening(1, NaN)),
);
const one = [1, 2, 3],
  shared = new Office([one, one]);
console.log(
  told(shared, o => o.weekend(0.5, 3)),
  one.join(),
);
let laid = "";
const loud = new Office([
  [1, 2],
  [3, 4],
  [5, 6],
]);
Object.defineProperty(loud.days[0], 1, {
  set(price) {
    laid += "s" + price;
    loud.days[1] = [8, 8, 8];
  },
  get: () => "g",
  configurable: true,
});
console.log(
  told(loud, o => o.evening(2.5, 0)),
  laid,
);
const seen = [];
console.log(
  told(
    new Office([
      new Proxy([1, 2], {
        set(o, k, v) {
          seen.push(k + "=" + v);
          o[k] = v;
          return true;
        },
      }),
    ]),
    o => o.evening(6, 0),
  ),
  seen.join(),
);
class Late extends Office {
  book(price, day, hour) {
    if (hour > 0) super.book(price * 2, day, hour - 1);
    else this.missed = (this.missed || 0) + 1;
  }
}
console.log(
  told(new Late(week(2, 3, 1)), o => o.evening(1.5, 0) + ":" + o.missed),
  told(new Late(week(2, 3, 1)), o => o.weekend(4, 2)),
);
Office.prototype.book = function (price, day, hour) {
  this.days[day][hour] = [price];
};
console.log(told(new Office(week(2, 2, 1)), o => o.evening(1, 0)));
Office.prototype.book = null;
console.log(
  told(new Office(week(2, 2, 1)), o => o.evening(1, 0)),
  told(new Office(week(2, 2, 1)), o => o.evening(1, 2)),
);
