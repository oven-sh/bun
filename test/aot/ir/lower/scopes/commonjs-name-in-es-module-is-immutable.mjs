// RUN: link
// CHECK: variable {{*}}name="__dirname" {{*}}flags=[IsImmutable]

export function read() {
  return __dirname;
}
var __dirname = read();
