const out = [];
const tell = f => {
  try {
    out.push(String(f()));
  } catch (error) {
    out.push(error.constructor.name + " " + error.message.split("\n")[0]);
  }
};
(function () {
  var define, module, exports;
  tell(() => [typeof define, define, typeof module, exports === undefined]);
  tell(() => define.amd);
  tell(() => define());
  tell(() => ({ define, module }).module);
})();
(function () {
  var a;
  a = 1;
  tell(() => a);
})();
(function () {
  tell(() => a);
  var a;
  tell(() => a);
})();
(function () {
  var a;
  var a = 2;
  tell(() => a);
})();
(function () {
  var a;
  function a() {}
  tell(() => typeof a);
})();
(function (a) {
  var a;
  tell(() => a);
})(3);
(function () {
  for (var a of [4]);
  tell(() => a);
})();
(function () {
  for (var a in { key: 1 });
  tell(() => a);
})();
(function () {
  for (var a; !a; a = 5);
  tell(() => a);
})();
(function () {
  var a;
  for (a of [6]);
  tell(() => a);
})();
(function () {
  var a;
  [a] = [7];
  tell(() => a);
  ({ a } = { a: 8 });
  tell(() => a);
})();
(function () {
  var a;
  a++;
  tell(() => a);
  a ??= 9;
  tell(() => a);
})();
(function () {
  var a;
  eval("a = 10");
  tell(() => a);
})();
(function () {
  var a;
  (0, eval)("a = 11");
  tell(() => a);
})();
(function () {
  var a;
  with ({ a: 12 }) {
    tell(() => a);
    a = 13;
  }
  tell(() => a);
})();
(function () {
  var a;
  tell(() => delete a);
  tell(() => a);
})();
(function () {
  {
    var a;
  }
  if (out) {
    var b;
  }
  try {
    throw 1;
  } catch (c) {
    var c = 14;
    tell(() => c);
  }
  tell(() => [a, b, c]);
})();
(function () {
  label: {
    var a;
    tell(() => a);
    break label;
  }
  switch (1) {
    case 1:
      var b;
      tell(() => b);
  }
  while (!out.done) {
    var c;
    tell(() => c);
    out.done = true;
  }
})();
(function () {
  var a;
  const set = () => {
    a = 15;
  };
  tell(() => a);
  set();
  tell(() => a);
})();
(function () {
  let a;
  tell(() => a);
  {
    let b;
    tell(() => b);
    b = 16;
    tell(() => b);
  }
})();
(function* () {
  var a;
  yield a;
  a = 17;
})().next().value === undefined && out.push("generator");
(function () {
  var arguments;
  tell(() => typeof arguments);
})(1);
(function named() {
  var named;
  tell(() => typeof named);
})();
(function () {
  var undefined;
  tell(() => undefined);
})();
(function () {
  var a;
  tell(() => [a?.b, a ?? "default", `${a}`, a + 1, !a, typeof a, void a, a === void 0, isNaN(a)]);
})();
for (let i = 0; i < 2; i++)
  (function () {
    var a;
    tell(() => a);
    if (i) a = i;
    tell(() => a);
  })();
class A {
  static {
    var a;
    tell(() => a);
  }
  method() {
    var b;
    tell(() => b);
  }
}
new A().method();
var top;
tell(() => top);
(function () {
  var exports;
  exports && (exports.a = 1);
  if (exports) tell(() => require("./none"));
  tell(() => exports);
})();
console.log(out.join("\n"));
