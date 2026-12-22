// STATISTIC: ArrayCallbacksRunByStubs >= 1
// filter() over an array of which nothing is known is run by a stub in a function that a loop calls.
const people = JSON.parse('[{"id":1,"v":1},{"id":2,"v":2},{"id":3,"v":3}]');
function older(c) {
  if (c < -1) {
    console.log("never 0", c * 2, c - 0, "x" + c, c % 3);
    console.log("never 1", c * 3, c - 1, "x" + c, c % 4);
    console.log("never 2", c * 4, c - 2, "x" + c, c % 5);
    console.log("never 3", c * 5, c - 3, "x" + c, c % 6);
    console.log("never 4", c * 6, c - 4, "x" + c, c % 7);
    console.log("never 5", c * 7, c - 5, "x" + c, c % 8);
    console.log("never 6", c * 8, c - 6, "x" + c, c % 9);
    console.log("never 7", c * 9, c - 7, "x" + c, c % 10);
    console.log("never 8", c * 10, c - 8, "x" + c, c % 11);
    console.log("never 9", c * 11, c - 9, "x" + c, c % 12);
    console.log("never 10", c * 12, c - 10, "x" + c, c % 13);
    console.log("never 11", c * 13, c - 11, "x" + c, c % 14);
    console.log("never 12", c * 14, c - 12, "x" + c, c % 15);
    console.log("never 13", c * 15, c - 13, "x" + c, c % 16);
    console.log("never 14", c * 16, c - 14, "x" + c, c % 17);
    console.log("never 15", c * 17, c - 15, "x" + c, c % 18);
    console.log("never 16", c * 18, c - 16, "x" + c, c % 19);
    console.log("never 17", c * 19, c - 17, "x" + c, c % 20);
    console.log("never 18", c * 20, c - 18, "x" + c, c % 21);
    console.log("never 19", c * 21, c - 19, "x" + c, c % 22);
    console.log("never 20", c * 22, c - 20, "x" + c, c % 23);
    console.log("never 21", c * 23, c - 21, "x" + c, c % 24);
    console.log("never 22", c * 24, c - 22, "x" + c, c % 25);
    console.log("never 23", c * 25, c - 23, "x" + c, c % 26);
  }
  return people.filter(x => x.v > 1).length;
}
let t = 0;
for (let k = 0; k < 20; k++) t += older(k);
console.log(t);
