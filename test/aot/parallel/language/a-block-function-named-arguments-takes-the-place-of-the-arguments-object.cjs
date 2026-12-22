(function () {
  console.log(String(arguments), arguments.length);
  {
    console.log(typeof arguments);
    function arguments() {}
  }
  console.log(typeof arguments, arguments.length);
})(1, 2);
(function (first) {
  if (first) function arguments() {}
  console.log(typeof arguments, first);
})(3);
(function (first) {
  if (!first) function arguments() {}
  console.log(String(arguments), arguments[0]);
})(4);
(function (...rest) {
  {
    function arguments() {
      return rest.length;
    }
  }
  console.log(arguments());
})(4, 5, 6);
(function () {
  for (let i = 0; i < 3; i++) {
    console.log(typeof arguments, arguments.length);
    {
      function arguments(a, b, c) {}
    }
  }
  return () => console.log(arguments.length);
})(7)();
(function () {
  var arguments;
  {
    function arguments() {}
  }
  console.log(typeof arguments);
})(8);
console.log(
  (() => {
    {
      function arguments() {}
    }
    return typeof arguments;
  })(),
);
