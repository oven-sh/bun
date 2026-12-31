console.log((() => eval("arguments.length"))(), (() => eval("typeof arguments[1]"))());
var arguments = 7;
console.log((() => eval("arguments"))());
