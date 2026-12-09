// Calls of foreign functions, and back
const { CString, dlopen, JSCallback, ptr, read } = require("bun:ffi");
const { rounds } = require("./common.js");

const math = dlopen("libm.so.6", { sqrt: { args: ["f64"], returns: "f64" }, ldexp: { args: ["f64", "i32"], returns: "f64" }, floorf: { args: ["f32"], returns: "f32" } }).symbols;
const c = dlopen("libc.so.6", {
  toupper: { args: ["i32"], returns: "i32" },
  labs: { args: ["i64"], returns: "i64_fast" },
  strlen: { args: ["ptr"], returns: "u64_fast" },
  strchr: { args: ["ptr", "i32"], returns: "cstring" },
  memcmp: { args: ["buffer", "buffer", "u64"], returns: "i32" },
  qsort: { args: ["ptr", "u64", "u64", "function"], returns: "void" },
}).symbols;
const text = Buffer.from("some text\0"), other = Buffer.from("some test\0"), order = new JSCallback((a, b) => read.i32(a) - read.i32(b), { args: ["ptr", "ptr"], returns: "i32" });

rounds(300, round => {
  let sum = 0;
  for (let i = 0; i < 5000; i++) sum += math.sqrt(i) + math.ldexp(i / 3, 2) + c.toupper(i & 127) + c.labs(-i);
  for (let i = 0; i < 1000; i++) sum += math.floorf(i / 7) + c.strlen(text) + c.strlen(ptr(other)) + c.memcmp(text, other, 9) + c.strchr(text, 32).length;
  c.qsort(Int32Array.from({ length: 200 }, (_, i) => (i * 7919 + round) % 1000), 200, 4, order);
  return sum + new CString(ptr(text)).length;
}).then(() => order.close());
