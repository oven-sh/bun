// A closure that comes after `super()` in the text can still be made without it.

class Shape {
  constructor(fails) {
    if (fails) throw new RangeError();
    this.sides = 4;
  }
}
let sides;

class InBranch extends Shape {
  constructor(calls) {
    if (calls) super();
    sides = () => this.sides;
  }
}
class InOperand extends Shape {
  constructor(calls) {
    calls && super();
    sides = () => this.sides;
  }
}
class InOtherBranch extends Shape {
  constructor(calls) {
    if (calls) (super(), (sides = () => this.sides));
    else sides = () => this.sides;
  }
}
class InLoop extends Shape {
  constructor(calls) {
    for (; calls; calls = false) super();
    sides = () => this.sides;
  }
}
class InCase extends Shape {
  constructor(calls) {
    switch (calls) {
      case true:
        super();
      default:
        sides = () => this.sides;
    }
  }
}
class AfterBreak extends Shape {
  constructor(calls) {
    block: {
      if (!calls) break block;
      super();
    }
    sides = () => (() => this.sides)();
  }
}
class Caught extends Shape {
  extra = 1;
  sum = () => this.sides + this.extra;
  constructor(calls) {
    try {
      super(!calls);
    } catch {}
    sides = () => this.sum();
  }
}
class InBoth extends Shape {
  constructor(calls) {
    if (calls) super();
    else super(false);
    sides = () => this.sides;
  }
}
class Always extends Shape {
  constructor(calls) {
    if ((super(), calls)) this.sides++;
    sides = () => this.sides;
  }
}

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
const yes = process.argv.length > 0;
for (const Kind of [InBranch, InOperand, InOtherBranch, InLoop, InCase, AfterBreak, Caught, InBoth, Always])
  for (const calls of [yes, !yes]) {
    const made = attempt(() => new Kind(calls).sides);
    console.log(Kind.name, calls, made, attempt(sides));
  }
