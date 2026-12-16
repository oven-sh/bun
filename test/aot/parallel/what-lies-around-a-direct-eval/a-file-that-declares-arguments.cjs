const { arguments } = { arguments: 11 };
console.log(
  (() => eval("arguments"))(),
  (function () {
    return eval("arguments.length");
  })(4),
  (function (...x) {
    return (() => eval("arguments.length"))();
  })(4, 5),
  (function (arguments) {
    return eval("arguments");
  })(6),
);
