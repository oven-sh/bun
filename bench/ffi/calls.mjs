// The cost of one call: node:ffi, and in Bun bun:ffi beside it. A call takes less time than a bench() iteration, so this times loops.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import * as nodeFFI from "node:ffi";
import { tmpdir } from "node:os";
import { join } from "node:path";

const library = join(mkdtempSync(join(tmpdir(), "ffi-bench-")), `calls.${nodeFFI.suffix}`);
const isWindows = process.platform === "win32";
execFileSync(process.env.CC ?? (isWindows ? "clang" : "cc"), [
  ...["-O2", "-shared", ...(isWindows ? [] : ["-fPIC"])],
  ...["-o", library, join(import.meta.dirname, "calls.c")],
]);

const bytes = Buffer.alloc(16, 1);
const increment = value => value + 1;

// [statement, name of `f`, name of `x`]
const cases = {
  "noop": ["f()", "noop"],
  "add i32": ["s = f(i, 1)", "add_i32"],
  "add f64": ["s = f(s, 1.5)", "add_f64"],
  "add i64": ["s = f(x, 5n)", "add_i64", "bigint"],
  "pointer": ["s += f(x)", "from_pointer", "pointer"],
  "buffer": ["s += f(x)", "from_buffer", "bytes"],
  "string": ["s += f(x)", "string_length", "string"],
  "callback": ["s = f(x, i)", "call_back", "callback"],
  "read i32": ["s += f(x, 4)", "read_i32", "pointer"],
};

const results = {};

function measure(module, values) {
  for (const [name, [statement, f, x]] of Object.entries(cases)) {
    // Equal texts share their type profiles.
    const text = `/* ${module} ${name} */ let s = 0; for (let i = 0; i < n; i++) ${statement}; return s;`;
    const loop = new Function("f", "x", "n", text);
    let best = Infinity;
    for (let round = 0, iterations = 1e5; round < 20; round++) {
      const start = performance.now();
      loop(values[f], values[x], iterations);
      best = Math.min(best, ((performance.now() - start) * 1e6) / iterations);
      iterations = Math.ceil(50e6 / best);
    }
    (results[name] ??= {})[module] = +best.toFixed(1);
  }
}

const common = { bytes, bigint: 123456789012n, string: "hello world" };

{
  const { lib, functions } = nodeFFI.dlopen(library, {
    noop: {},
    add_i32: { arguments: ["i32", "i32"], return: "i32" },
    add_f64: { arguments: ["f64", "f64"], return: "f64" },
    add_i64: { arguments: ["i64", "i64"], return: "i64" },
    first_byte: { arguments: ["pointer"], return: "i32" },
    string_length: { arguments: ["string"], return: "i32" },
    call_back: { arguments: ["function", "i32"], return: "i32" },
  });
  measure("node:ffi", {
    ...common,
    ...functions,
    from_pointer: functions.first_byte,
    from_buffer: nodeFFI.dlopen(library, { first_byte: { arguments: ["buffer"], return: "i32" } }).functions.first_byte,
    read_i32: nodeFFI.getInt32,
    pointer: nodeFFI.getRawPointer(bytes),
    callback: lib.registerCallback({ arguments: ["i32"], return: "i32" }, increment),
  });
}

if (process.versions.bun) {
  const { dlopen, JSCallback, ptr, read } = await import("bun:ffi");
  const { symbols } = dlopen(library, {
    noop: {},
    add_i32: { args: ["i32", "i32"], returns: "i32" },
    add_f64: { args: ["f64", "f64"], returns: "f64" },
    add_i64: { args: ["i64", "i64"], returns: "i64" },
    first_byte: { args: ["ptr"], returns: "i32" },
    string_length: { args: ["cstring"], returns: "i32" },
    call_back: { args: ["function", "i32"], returns: "i32" },
  });
  measure("bun:ffi", {
    ...common,
    ...symbols,
    from_pointer: symbols.first_byte,
    from_buffer: dlopen(library, { first_byte: { args: ["buffer"], returns: "i32" } }).symbols.first_byte,
    read_i32: read.i32,
    pointer: ptr(bytes),
    callback: new JSCallback(increment, { args: ["i32"], returns: "i32" }).ptr,
  });
}

console.log("ns/call");
console.table(results);
