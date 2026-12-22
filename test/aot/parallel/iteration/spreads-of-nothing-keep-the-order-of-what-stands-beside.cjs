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
show(function () {
  return f(t(1), ...t(undefined, "u"), t(2));
});
show(function () {
  return [t(3), ...t([4], "l"), t(5), ...t(null, "n"), t(6)];
});
show(function () {
  return new (t(C, "C"))(...t([1], "x"), ...t(null, "y"));
});
var o = {
  get m() {
    log.push("m");
    return f;
  },
};
show(function () {
  return o.m(...t(null, "z"));
});
console.log(log.join());
