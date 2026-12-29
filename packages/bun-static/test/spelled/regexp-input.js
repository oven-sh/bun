// An assignment to RegExp.input lasts until the next match, and leaves the rest of the last one alone.
const show = () => console.log([RegExp.input, RegExp.$_, RegExp.$1, RegExp.leftContext, RegExp.rightContext].join());
/(y)/.test("xyz");
RegExp.input = "early";
setTimeout(() => {
  show();
  const text = "abcb" + process.argv.length;
  for (const pattern of [/(b)/, /(b)/, /none/]) {
    pattern.test(text);
    show();
    RegExp.$_ = text.length;
    show();
  }
  RegExp.input = { toString: () => "converted " + /(c)/.test(text) };
  show();
  console.log(text.replace(/(b)/g, (_, b, at) => ((RegExp.input = b + at), show(), RegExp.input)));
  try {
    RegExp.input = Symbol();
  } catch (error) {
    console.log(error.name);
  }
  show();
});
export {};
