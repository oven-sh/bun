// Minified code has no space behind a keyword. What `toString()` keeps of a decided expression must not join the keyword.
const cases = [
  function (a, o) { return"never"!==process.env.NODE_ENV?a:0 },
  function (a, o) { return!0?a:0 },
  function (a, o) { return!0&&!0&&a },
  function (a, o) { return!process.platform },
  function (a, o) { return typeof!process.platform },
  function (a, o) { if(!a);else!0&&o.x++;return o.x },
  function (a, o) { if(!a);else!0&&function(){a++}();return a },
  function (a, o) { do!1||o.x++;while(!a);return o.x },
  function (a, o) { switch(1){case!0?a:0:return 2} },
  function (a, o) { try{throw!0?a:0}catch(e){return e} },
  function (a, o) { return[...function*(){yield!0?a:0}()] },
  function (a, o) { if(!a);else[a],o.x++;return o.x },
];
const make = () => ({ x: 1, isCalledOnObject() { return this?.x === 1; } });
for (const f of cases) console.log(f(1, make()), new Function("return (" + f + ")")()(1, make()));
module.exports = {};
