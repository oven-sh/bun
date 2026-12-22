// Flags: --minify-syntax
// Reference: bun build --compile
const nothing = void 0;
globalThis.called = () => console.log("called");
// prettier-ignore
const text = String(function (undefined) {
  called()
  nothing?.x
  return undefined;
});
console.log((0, eval)("(" + text + ")")(5));
