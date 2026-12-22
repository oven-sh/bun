// WebAssembly whose bytes are put together at run time hands numbers of every type to imported functions, in registers and on the stack.
// COUNTER in every build: WasmInstancesInterpreted = 1
const K = 118 ^ (process.argv.length > 99 ? 1 : 0),
  bytes = Uint8Array.from(
    [
      118, 23, 5, 27, 119, 118, 118, 118, 119, 249, 119, 124, 22, 115, 10, 8, 9, 11, 10, 119, 9, 22, 122, 9, 10, 11, 11,
      9, 8, 8, 9, 10, 8, 8, 9, 116, 25, 8, 22, 127, 9, 10, 9, 11, 9, 9, 8, 10, 8, 117, 9, 9, 8, 22, 124, 11, 11, 9, 10,
      11, 10, 10, 25, 9, 8, 115, 10, 10, 10, 11, 9, 22, 126, 9, 8, 9, 10, 10, 10, 9, 9, 119, 25, 22, 115, 10, 9, 10, 11,
      8, 119, 9, 22, 122, 8, 9, 9, 10, 9, 8, 10, 11, 8, 11, 8, 9, 116, 25, 8, 22, 127, 9, 10, 10, 8, 9, 11, 9, 9, 8,
      117, 9, 9, 8, 22, 124, 9, 10, 10, 9, 8, 25, 10, 11, 11, 11, 115, 10, 10, 10, 11, 9, 22, 126, 9, 9, 9, 8, 10, 10,
      9, 10, 119, 25, 116, 82, 115, 119, 27, 116, 16, 70, 118, 118, 119, 27, 116, 16, 71, 118, 119, 119, 27, 116, 16,
      68, 118, 116, 119, 27, 116, 16, 69, 118, 117, 119, 27, 116, 16, 66, 118, 114, 117, 112, 115, 115, 112, 113, 126,
      127, 113, 108, 115, 116, 17, 70, 118, 115, 116, 17, 71, 118, 112, 116, 17, 68, 118, 113, 116, 17, 69, 118, 126,
      116, 17, 66, 118, 127, 124, 179, 119, 115, 109, 118, 86, 118, 86, 114, 86, 119, 86, 117, 86, 116, 102, 118, 108,
      86, 118, 86, 114, 86, 119, 86, 117, 86, 116, 102, 118, 125, 78, 118, 86, 116, 86, 117, 86, 127, 86, 113, 86, 114,
      86, 124, 86, 118, 86, 125, 86, 112, 86, 115, 86, 126, 86, 119, 102, 119, 108, 108, 86, 116, 86, 117, 86, 127, 86,
      113, 86, 114, 86, 124, 86, 118, 86, 125, 86, 112, 86, 115, 86, 126, 86, 119, 102, 119, 125, 91, 118, 86, 118, 86,
      116, 86, 113, 86, 115, 86, 112, 86, 114, 86, 117, 86, 119, 86, 126, 102, 116, 108, 108, 108, 86, 118, 86, 116, 86,
      113, 86, 115, 86, 112, 86, 114, 86, 117, 86, 119, 86, 126, 102, 116, 125, 110, 118, 86, 113, 86, 126, 86, 118, 86,
      119, 86, 127, 86, 112, 86, 116, 86, 115, 86, 117, 86, 114, 102, 117, 125, 81, 118, 86, 116, 86, 117, 86, 118, 86,
      115, 86, 113, 86, 114, 86, 112, 86, 119, 102, 114, 108, 86, 116, 86, 117, 86, 118, 86, 115, 86, 113, 86, 114, 86,
      112, 86, 119, 102, 114, 125,
    ],
    b => b ^ K,
  );
const show = v =>
  Object.is(v, -0)
    ? "-0"
    : typeof v === "object" && v
      ? JSON.stringify(v)
      : typeof v === "bigint"
        ? v + "n"
        : typeof v === "symbol"
          ? "sym"
          : typeof v === "function"
            ? "fn"
            : String(v);
const out = [];
let depth = 0;
const imports = {
  m: {
    f0: function (...a) {
      out.push(
        "f0(" + a.map(show).join() + ") " + arguments.length + " " + (this === undefined || this === globalThis),
      );
      if (depth < 2) {
        ++depth;
        try {
          call(3);
        } finally {
          --depth;
        }
      }
      return -2147483648;
    },
    f1: function (...a) {
      out.push(
        "f1(" + a.map(show).join() + ") " + arguments.length + " " + (this === undefined || this === globalThis),
      );
      return new Set([0]).size ? [5n, 18446744073709551615n] : 0;
    },
    f2: function (...a) {
      out.push(
        "f2(" + a.map(show).join() + ") " + arguments.length + " " + (this === undefined || this === globalThis),
      );
      return (function* () {
        yield -2147483648;
        yield {
          valueOf() {
            return 41;
          },
        };
        yield -1n;
      })();
    },
    f3: function (...a) {
      out.push(
        "f3(" + a.map(show).join() + ") " + arguments.length + " " + (this === undefined || this === globalThis),
      );
      if (depth < 2) {
        ++depth;
        try {
          call(4);
        } finally {
          --depth;
        }
      }
      return (function* () {
        yield 9007199254740993;
        yield 998495135.8032397;
        yield 9007199254740993;
        yield -Infinity;
        yield -1;
      })();
    },
    f4: (...a) => {
      out.push("f4(" + a.map(show).join() + ")");
      if (depth < 2) {
        ++depth;
        try {
          call(3);
        } finally {
          --depth;
        }
      }
      return 12;
    },
  },
};
const e = new WebAssembly.Instance(new WebAssembly.Module(bytes), imports).exports;
const calls = [
  () => e.g0(Infinity, 0, 278305041.2684764, 0.6402315474746479, 9223372036854775807n),
  () =>
    e.g1(
      0n,
      0,
      undefined,
      "2.5",
      -2147483648,
      18446744073709551615n,
      979477547.5471324,
      -Infinity,
      18446744073709551615n,
      -0,
      16655571941550822n,
      {
        valueOf() {
          return 41;
        },
      },
    ),
  () => e.g2(3.7, "2.5", 0, -1n, "12", 16777217, 4294967295, -418682588, true),
  () => e.g3(-1, "2.5", -0, 3.7, "77", 12, -0, -Infinity, "2.5", 0),
  () => e.g4(true, true, 2147483647, true, NaN, -0, 0, 9007199254740993),
];
function call(i) {
  try {
    const v = calls[i]();
    out.push("g" + i + " = " + (Array.isArray(v) ? "[" + v.map(show).join() + "]" : show(v)));
  } catch (x) {
    out.push("g" + i + " threw " + x.constructor.name + (x instanceof RangeError ? " " + x.message : ""));
  }
}
for (let n = 0; n < 3; n++) for (let i = 0; i < calls.length; i++) call(i);
console.log(out.length);
console.log(out.slice(0, 60).join("\n"));
console.log(out.slice(-20).join("\n"));
