// Once the stack is deep, a tail call passes its arguments through variables of the image, without a barrier.
function walk(n, text) {
  return n ? walk(n - 1, text.slice(-3) + n) : text;
}
console.log(walk(+process.argv[2], "start"));
