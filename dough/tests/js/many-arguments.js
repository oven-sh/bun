const many = new Array(600000).fill(65);
console.log(String.fromCharCode(...many).length, Math.max(...many), [].push(...many), ((...rest) => rest.length)(...many), Reflect.apply(function () { return arguments.length; }, null, many));
try {
  Math.max(...new Array(2000000).fill(0));
} catch (e) {
  console.log(e.name);
}
