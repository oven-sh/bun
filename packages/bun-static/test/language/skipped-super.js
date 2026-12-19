// More ways for a derived constructor to make a closure without calling `super()`.

class Shape {
  describe() {
    return typeof this;
  }
}
let probe;
const kinds = [
  class InDefault extends Shape {
    constructor(skips, made = super()) {
      probe = () => typeof this;
    }
  },
  class InChain extends Shape {
    constructor(skips) {
      (skips ? null : Object)?.(super());
      probe = () => typeof this;
    }
  },
  class InAssignment extends Shape {
    constructor(skips) {
      skips ??= super();
      probe = () => super.describe();
    }
  },
  class Replaced extends Shape {
    constructor(skips) {
      if (!skips) super();
      probe = () => typeof this;
      return {};
    }
  },
  class OnlyOfInnerClass extends Shape {
    constructor() {
      new (class extends Shape {
        constructor() {
          super();
        }
      })();
      probe = () => typeof this;
    }
  },
  class InKey extends Shape {
    constructor(skips) {
      if (!skips) super();
      probe = () => Object.keys({ [typeof this]() {} })[0];
    }
  },
  class CalledByEval extends Shape {
    constructor(skips) {
      if (!skips) eval("super()");
      probe = () => typeof this;
    }
  },
  class OnlyEval extends Shape {
    constructor() {
      eval("1");
      probe = () => typeof this;
    }
  },
];

function attempt(f) {
  try {
    return f();
  } catch (error) {
    return error.name;
  }
}
for (const Kind of kinds)
  for (const skips of [undefined, process.argv.length]) {
    const made = attempt(() => typeof new Kind(skips, skips));
    console.log(Kind.name, !skips, made, attempt(probe));
  }
