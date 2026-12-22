// Methods of functions that bear no types are handed what `new` has just made, some by callers that make it, some by a method that gives it back: the fields that they use are those of the constructors. Other things are handed to them as well, and constructors that give another object.
"use strict";
function Ticket(row, seats, price) {
  this.row = row;
  this.seats = seats;
  this.price = price;
  this.holes = 0;
  this.late = false;
}
function Pass(name, days) {
  this.name = name;
  this.price = days * 3;
  this.holes = 0;
  this.days = days;
  this.seats = 1;
}
function Gate(open) {
  this.open = open;
  this.crowd = 0;
  this.till = 0;
  this.turned = [];
  this.best = null;
}
Gate.prototype.sell = function (row, seats) {
  return new Ticket(row, seats, seats * (row > 5 ? 2.5 : 4));
};
Gate.prototype.admit = function (ticket) {
  if (!this.open || ticket.holes > 1) {
    this.turned.push(ticket);
    return false;
  }
  ticket.holes += 1;
  this.crowd += ticket.seats;
  if (this.best === null || ticket.price > this.best.price) this.best = ticket;
  return true;
};
Gate.prototype.refund = function (ticket, share) {
  var back = ticket.price * share;
  ticket.price -= back;
  this.till -= back;
  return back;
};
Gate.prototype.group = function (n) {
  var all = 0;
  for (var i = 0; i < n; i++) {
    if (this.admit(this.sell(i, 2))) all += this.refund(new Ticket(i, 1, i / 2), 0.5);
    if (this.admit(new Pass("p" + i, i + 1))) all++;
  }
  return all;
};
Gate.prototype.swap = function (one, other) {
  var row = one.row;
  one.row = other.row;
  other.row = row;
  return one.seats + other.seats;
};
Gate.prototype.oldest = function () {
  var late = 0;
  for (var i = 0; i < this.turned.length; i++) {
    this.turned[i].late = true;
    late += this.turned[i].price;
  }
  this.turned.length = 0;
  return late;
};
var told = function (run) {
  try {
    return String(run());
  } catch (error) {
    return error.constructor.name;
  }
};
for (var k = 0; k < 120; k++) {
  var g = new Gate(k % 7 !== 0);
  g.group(k % 5);
  g.swap(g.sell(1, 2), new Ticket(9, 3, 1));
  g.refund(new Pass("q", 2), 0.25);
  g.oldest();
}
var gate = new Gate(true),
  shut = new Gate(false);
console.log(
  gate.group(4),
  shut.group(3),
  gate.crowd,
  gate.till,
  shut.turned.length,
  shut.oldest(),
  shut.turned.length,
  JSON.stringify(gate.best),
  gate.swap(new Ticket(1, 2, 3), new Pass("s", 4)),
);
var twice = gate.sell(7, 3);
console.log(
  gate.admit(twice),
  gate.admit(twice),
  gate.admit(twice),
  gate.turned.length,
  gate.oldest(),
  JSON.stringify(twice),
  gate.refund(twice, "0.5"),
  gate.refund(twice, undefined),
  twice.price,
);
var others = [
  { holes: 0, seats: 2, price: 9 },
  { holes: 5 },
  Object.create(new Ticket(2, 2, 2)),
  new Pass("r", 1),
  null,
  undefined,
  5,
  "text",
  [],
  new Proxy(new Ticket(3, 3, 3), {}),
  Object.freeze(new Ticket(4, 1, 1)),
  function () {},
  {
    get holes() {
      return 0;
    },
    seats: "2",
    price: 1n,
  },
];
others.forEach(function (other) {
  var a = new Gate(true),
    b = new Gate(true);
  console.log(
    told(function () {
      return a.admit(other) + " " + a.crowd + " " + (a.best === other);
    }),
    told(function () {
      return b.refund(other, 0.5);
    }),
    told(function () {
      return b.swap(other, new Ticket(1, 1, 1));
    }),
    told(function () {
      b.turned.push(other);
      return b.oldest();
    }),
  );
});
function Sly(row, seats) {
  return {
    row: row,
    seats: seats + 10,
    price: {
      valueOf: function () {
        return row;
      },
    },
    set holes(v) {
      gate.till += v * 100;
    },
    get holes() {
      return 0;
    },
  };
}
Gate.prototype.sell = function (row, seats) {
  return new Sly(row, seats);
};
var sly = new Gate(true);
console.log(
  told(function () {
    return sly.group(3);
  }),
  sly.crowd,
  gate.till,
  sly.best.seats,
);
Object.defineProperty(Ticket.prototype, "late", {
  set: function () {
    throw new RangeError("late");
  },
});
console.log(
  told(function () {
    return new Ticket(1, 1, 1);
  }),
  told(function () {
    return sly.refund(new Ticket(1, 2, 3), 1);
  }),
);
Pass.prototype.seats = 40;
console.log(
  new Pass("t", 2).seats,
  told(function () {
    delete sly.best.seats;
    return sly.admit(sly.best) + " " + sly.crowd;
  }),
);
Gate.prototype.refund = null;
console.log(
  told(function () {
    return sly.group(1);
  }),
  told(function () {
    return new Gate(0).group(2);
  }),
);
