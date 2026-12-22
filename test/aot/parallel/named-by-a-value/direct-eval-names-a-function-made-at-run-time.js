function helper() {
  return "helped";
}
const name = "hel" + (globalThis.never ? "" : "per");
console.log(eval(name + "()"));
