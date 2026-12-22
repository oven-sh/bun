// Flags: --minify-syntax
// Reference: bun build --compile
const nothing = void 0;
const text = String(function (undefined) {
  return nothing;
});
console.log((0, eval)("(" + text + ")")(5));
