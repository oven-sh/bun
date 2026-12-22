function show(f) {
  try {
    var v = f();
    console.log(
      Array.isArray(v)
        ? v.length + ":" + v.map(String).join()
        : typeof v === "object" && v
          ? Object.keys(v).join() + JSON.stringify(v)
          : String(v),
    );
  } catch (e) {
    console.log(e.name + ": " + String(e.message).split("(")[0].slice(0, 70));
  }
}
var log = [];
function t(x, n) {
  log.push(n || String(x));
  return x;
}
function f() {
  return arguments.length;
}
class C {
  constructor() {
    this.n = arguments.length;
  }
}
class D extends C {
  constructor(x) {
    super(...x);
  }
}
[null, undefined].forEach(function (v) {
  show(function () {
    return [...v];
  });
  show(function () {
    return [1, ...v, 2];
  });
  show(function () {
    return f(...v);
  });
  show(function () {
    return new C(...v).n;
  });
  show(function () {
    return new D(v).n;
  });
  show(function () {
    return [].push(...v);
  });
  show(function () {
    return Math.max(...v);
  });
  show(function () {
    return { ...v };
  });
  show(function () {
    return { a: 1, ...v, b: 2 };
  });
  show(function () {
    var [x] = v;
    return x;
  });
});
