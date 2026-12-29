// A callback inside a callback stores into a captured variable whose initializer always throws.
// Flags: --aot-harden=proof-checks
function Held() {
  this.field = 1;
}
function stores() {
  const held = new Missing();
  [].forEach(() => {
    [1].forEach(() => {
      held.field = undefined;
    });
  });
}
const names = { Held, stores, other() {} };
console.log(new names[JSON.parse('"Held"')]().field);
