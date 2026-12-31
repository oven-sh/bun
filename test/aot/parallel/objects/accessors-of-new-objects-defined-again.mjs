// A later definition takes a half from an accessor that every object of a layout is made with, or gives it another closure of the same function.
const withGetter = () => ({ a: 0, get value() { return "first"; } });
const losesGetter = withGetter();
Object.defineProperties(losesGetter, Object.getOwnPropertyDescriptors({ set value(next) {} }));
console.log(losesGetter.value, withGetter().value);

const withSetter = () => ({ b: 0, set value(next) { console.log(next); } });
const losesSetter = withSetter();
Object.defineProperties(losesSetter, Object.getOwnPropertyDescriptors({ get value() { return 1; } }));
try { losesSetter.value = 2; } catch (error) { console.log(error.name, losesSetter.value); }

function withClosure(n, older) {
  const made = { c: 0 }, get = () => n;
  Object.defineProperty(made, "value", { get, configurable: true });
  Object.defineProperty(older ?? made, "value", { get, configurable: true });
  return made;
}
const getsAnotherClosure = withClosure(1);
withClosure(2, getsAnotherClosure);
console.log(getsAnotherClosure.value);

function withSetterClosure(n, older) {
  const made = { d: 0 }, set = next => console.log(n, next);
  Object.defineProperty(made, "value", { set, configurable: true });
  Object.defineProperty(older ?? made, "value", { set, configurable: true });
  return made;
}
const getsAnotherSetter = withSetterClosure(1);
withSetterClosure(2, getsAnotherSetter);
getsAnotherSetter.value = 3;
