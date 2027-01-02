// Each case runs during the build, and again at run time.
module.exports = {};
const cases = {
  closureInOwnDefault: n => ((a, list = [() => list]) => list[0]() === list)(n),
  defaultReadsItself: n =>
    (
      (a = a) =>
      () =>
        a
    )(n > 5 ? 1 : undefined)(),
  closureInDefaultOfCatch() {
    try {
      throw {};
    } catch ({ f = () => f }) {
      return typeof f();
    }
  },
  closureInSubjectOfLoop(n) {
    let get;
    for (const x of ((get = () => x), [n]));
    return get();
  },
  variableApartFromParameter: n =>
    (function (a, get = () => a) {
      var a;
      a++;
      return [a, get()];
    })(n),
  functionApartFromParameter: n =>
    (function (a, get = () => a) {
      function a() {}
      return [typeof a, get()];
    })(n),
  variableOfCatch(n) {
    try {
      throw n;
    } catch (e) {
      var e = 7,
        seen = e;
    }
    return [e, seen];
  },
  functionStoresArgument: n =>
    (function (a) {
      function a() {}
      arguments[1] = 0;
      return typeof a;
    })(n),
  productBehindArguments: n =>
    (function () {
      arguments[1] *= 2;
      return arguments.length;
    })(n),
  loopBehindArguments: n =>
    (function () {
      for (arguments[1] of [n]);
      return arguments.length;
    })(n),
  patternStoresArgument: n =>
    (function (a) {
      var [a] = [7];
      return arguments[0];
    })(n),
  declarationsInWith(n) {
    const o = { a: 0, b: 0, f: 0 };
    with (o) {
      for (var a in { key: 1 });
      var [b] = [n],
        c,
        f = () => {};
    }
    return [a, b, c, o.a, o.b, o.f.name];
  },
  emptyPatternInWith(n) {
    with ({}) var {} = n;
  },
  withBesideOwnObject(Object) {
    with ({ __: x => x + 1 }) return __(Object);
  },
};
function attempt(f, n) {
  try {
    return String(f(n));
  } catch (error) {
    return error.name;
  }
}
const run = n => Object.entries(cases).map(([name, f]) => `${name}: ${attempt(f, n)}`);
const early = run(2);
console.log([...early, ...run(process.argv.length)].join("\n"));
