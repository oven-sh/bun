// A loop without turns calls no closure, so what its closure captures need not be there yet.
// Flags: --aot-harden=proof-checks
function main() {
  sum(JSON.parse("[]"));
  function adder(by) {
    return () => by++;
  }
  const add = adder(1);
  function sum(list) {
    let total = 0;
    for (let i = 0; i < list.length; i++) total += add();
    return total;
  }
  console.log(sum([1, 2]), sum([1, 2, 3]));
}
main();
