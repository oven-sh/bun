// The constructor of a function is the Function constructor, also where a pattern reads it off a function that the program writes. Text that is decoded at run time is unknown to the compiler.
const decoded = text => Buffer.from(text).toString();
const { constructor: Made } = function () {};
console.log(new Made("a", decoded("return a + 1"))(1));
