// A minified build leaves out the name of a function or class expression that nothing reads. It is then named like one that is written without a name.
// Flags: --minify
// Reference: bun build --compile
const kind = shown =>
  shown === "" ? "no name" : /^(Written|written)/.test(shown) ? "as written" : shown.length < 5 ? "short" : shown;
const say = (what, ...shown) => console.log(what + ":", ...shown.map(value => kind(value.name)));
const given = value => value;
const key = ["computed", "Key"].join("");
const symbol = Symbol("described");

say(
  "argument",
  given(function writtenA() {}),
  given(class WrittenB {}),
  given(async function writtenC() {}),
  given(function* writtenD() {}),
);
say(
  "called",
  (function writtenE() {
    return writtenE;
  })(),
  (() =>
    given(function writtenF() {
      return 1;
    }))(),
);
say(
  "read by itself",
  given(function writtenG() {
    return () => writtenG;
  }),
  given(
    class WrittenH {
      static self = () => WrittenH;
    },
  ),
);
say(
  "read by its body",
  given(
    class WrittenI {
      make() {
        return new WrittenI();
      }
    },
  ),
  given(class WrittenJ extends given(class WrittenK {}) {}),
);

const held = function writtenL() {};
let assigned;
assigned = class WrittenM {};
assigned ??= class WrittenN {};
const { fallback = function writtenO() {} } = {};
say(
  "variable",
  held,
  assigned,
  fallback,
  (function (parameter = class WrittenP {}) {
    return parameter;
  })(),
);

const object = {
  first: function writtenQ() {},
  "second key": class WrittenR {},
  3: function writtenS() {},
  [key]: function writtenT() {},
  [symbol]: class WrittenU {},
  nested: [function writtenV() {}],
};
say("key", object.first, object["second key"], object[3], object[key], object[symbol], object.nested[0]);
object.added = function writtenW() {};
say("member", object.added);

class Holder {
  field = function writtenX() {};
  static shared = class WrittenY {};
  #hidden = function writtenZ() {};
  hidden() {
    return this.#hidden;
  }
  static [key] = function writtenAa() {};
}
const holder = new Holder();
say("field", holder.field, Holder.shared, holder.hidden(), Holder[key]);

say(
  "own static name",
  given(
    class WrittenBb {
      static name = "chosen";
    },
  ),
);
console.log(
  Object.getOwnPropertyNames(given(function writtenCc() {}))
    .sort()
    .join(),
  given(class WrittenDd {}),
  given(function () {}),
  [given(class {})],
);
console.log(
  new (given(
    class WrittenEe {
      constructor() {
        this.x = 1;
      }
    },
  ))(),
);

const Constructor = given(function WrittenFf() {
  this.y = 2;
});
console.log(kind(new Constructor().constructor.name), new Constructor() instanceof Constructor);
const factory = () => class WrittenGg {};
say("factory", factory(), (() => function writtenHh() {})());
try {
  given(function writtenIi() {
    null.x;
  })();
} catch (error) {
  console.log(/writtenIi/.test(error.stack));
}
export default given(class WrittenJj {});
