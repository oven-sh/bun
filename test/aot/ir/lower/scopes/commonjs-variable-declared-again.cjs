// RUN: link
// CHECK: variable {{*}}name="__filename" {{*}}initialization=Undefined place=
// CHECK: variable {{*}}name="exports" {{*}}flags=[IsImmutable]
// CHECK: variable {{*}}name="__dirname" {{*}}flags=[IsImmutable]
// CHECK: variable {{*}}name="other" {{*}}flags=[IsImmutable]

// Only `__filename` is stored twice: `exports` has no initializer, and nothing can read `__dirname` in front of its own.
function read() {
  return [__filename, exports, other];
}
var __filename = read();
var exports;
var __dirname = read();
var other = read();
module.exports = () => [read(), __dirname];
