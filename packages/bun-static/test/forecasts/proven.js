// The results of the tests are proven to be booleans. With scrambled predictions, some are taken for calls of "describe".
const tests = [n => n > 1, n => n < 2];
function describe() {
  return "text";
}
function check(test) {
  return [describe(), test(0), test(1), test(2), test(3), test(4), test(5), test(6), test(7), test(8), test(9)];
}
function checkTwice(test) {
  return [describe(), test(test(0)), test(test(1)), test(test(2)), test(test(3)), test(test(4)), test(test(5))];
}
if (process.argv[2]) for (const test of tests) console.log(JSON.stringify([check(test), checkTwice(test)]));

export {};
