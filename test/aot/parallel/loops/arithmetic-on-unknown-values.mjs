// Stretches of arithmetic in loops on fields whose values nobody knows: each is asked once whether it's a number.
const said = [];
function say(run) {
  try {
    said.push(String(run()));
  } catch (error) {
    said.push(error.constructor.name);
  }
}
const order = [];
const thing = number => ({
  valueOf() {
    order.push(number);
    return number;
  },
});
function settings(target, defaults) {
  for (const name in defaults) if (target[name] === undefined) target[name] = defaults[name];
  return target;
}
function body(x, y, mass, extra) {
  return settings(settings({ x, y }, extra), { mass, bounce: 0.5, slip: 0.1 });
}
function pairs(bodies, turns) {
  for (let turn = 0; turn < turns; turn++) {
    for (let i = 0; i < bodies.length - 1; i++) {
      const a = bodies[i],
        b = bodies[i + 1];
      const along = (b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y) - a.mass * b.mass;
      const push = along * a.bounce * b.bounce - a.slip * b.slip + a.x * 0.001;
      a.x -= push * b.mass * 0.001;
      b.x += push * a.mass * 0.001;
      a.y = b.y * 0.5 - a.y * 0.25 - push * 0.0001;
    }
  }
  return bodies.map(one => `${typeof one.x} ${one.x} ${one.y}`).join(";");
}
function sums(bodies) {
  let text = "";
  for (let i = 0; i < bodies.length; i++) {
    const one = bodies[i];
    text += one.x + one.y + one.mass + one.bounce + "|";
    text += (one.x * one.y - one.mass * one.bounce) / one.slip + "|";
    text += one.x - one.y - one.mass - one.bounce - one.slip + "|";
  }
  return text;
}
function rows(list, sine, cosine) {
  for (let k = 0; k + 1 < list.length; k++) {
    const held = list[k][1];
    list[k][1] = sine * list[k][0] + cosine * held - held * sine * 0.5;
    list[k + 1][0] = cosine * list[k][0] - sine * held + held * 0.25;
  }
  return list.map(row => row.join()).join(";");
}
function later(bodies, turns) {
  let sum = 0;
  for (let turn = 0; turn < turns; turn++) {
    for (const one of bodies) {
      if (turn === 2) one.late = turn * 1.5;
      sum = (one.late * 2 - one.x * 0.5) * (one.late - one.y) - one.missing * 0;
      if (turn > 2) sum = one.late * 2 - one.x * 0.5 - one.late;
    }
  }
  return sum;
}
const numbers = () => [body(0, 1, 2), body(0.5, -0, 3, { slip: 4 }), body(-7, 2, 1), body(2147483647, NaN, 0.25)];
say(() => pairs(numbers(), 1));
say(() => pairs(numbers().slice(0, 3), 200));
say(() => sums(numbers()));
const others = [undefined, null, true, "3", "x", "", 5n, thing(4), Symbol.iterator, [2], {}];
for (const other of others) {
  for (const name of ["x", "y", "mass", "bounce", "slip"]) {
    for (const place of [0, 1, 2]) {
      say(() => {
        const list = numbers().slice(0, 3);
        list[place][name] = other;
        return pairs(list, 3) + "|" + sums(list);
      });
    }
  }
}
say(() => {
  const list = [0, 1, 2].map(n => ({ x: BigInt(n), y: 2n, mass: 3n, bounce: 4n, slip: 1n }));
  return sums(list);
});
say(() =>
  pairs(
    [0, 1, 2].map(n => ({
      x: thing(n),
      y: thing(10 + n),
      mass: thing(20 + n),
      bounce: thing(30 + n),
      slip: thing(40 + n),
    })),
    2,
  ),
);
say(() => order.join());
say(() =>
  rows(
    [
      [0.5, 1.5],
      [3.5, 4.5],
      [6.5, 7.5],
    ],
    0.6,
    0.8,
  ),
);
say(() =>
  rows(
    [
      [0.5, , 1],
      [, 4.5],
      [6.5, 7.5],
    ],
    0.6,
    0.8,
  ),
);
say(() =>
  rows(
    [
      ["1", 2],
      [null, {}],
      [3, 4],
    ],
    0.6,
    0.8,
  ),
);
say(() => later(numbers().slice(0, 3), 2));
say(() => later(numbers().slice(0, 3), 6));
say(() => later([Object.create({ late: 3, missing: 1 }, { x: { get: () => 1 }, y: { value: 2 } })], 2));
console.log(said.length, said.join("\n"));
