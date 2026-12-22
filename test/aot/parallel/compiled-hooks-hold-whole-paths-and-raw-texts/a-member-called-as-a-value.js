// Flags: --react-compiler
// Reference: bun build --compile
// A member that the source calls as a value gets no receiver.
function kind() {
  "use strict";
  return typeof this;
}
function useMethod(props) {
  "use memo";
  return props.o.m();
}
function useValue(props) {
  "use memo";
  return (0, props.o.m)();
}
function useTag(props) {
  "use memo";
  return (0, props.o.m)``;
}
function useOptional(props) {
  "use memo";
  return (0, props.o.m)?.();
}
function useAbsent(props) {
  "use memo";
  return (0, props.o.absent)?.();
}
const hooks = [useMethod, useValue, useTag, useOptional, useAbsent];
const seen = hooks.map(hook => String(hook({ o: { m: kind } }))).join();
console.log(seen);
if (seen !== "object,undefined,undefined,undefined,undefined") process.exit(1);
