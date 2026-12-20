// A comment about performance.nodeTiming and a function with the name of a member bring in no module.
// STATISTIC: ImageFunctionsEmitted <= 8
function timerify() {
  return performance.now();
}
console.log(typeof timerify());
