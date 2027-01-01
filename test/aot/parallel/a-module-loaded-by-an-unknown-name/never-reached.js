// Only the function that nobody calls loads a module of a name nobody knows, so the library is not held for it.
// STATISTIC: FunctionsLowered <= 60
function load(which) {
  return require(which);
}
const other = which => import(which);
class Loader {
  #load(which) {
    return require(which);
  }
}
console.log(typeof Loader);
