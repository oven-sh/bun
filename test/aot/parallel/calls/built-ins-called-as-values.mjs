// Built-in functions called as values: out of lists, as arguments, beside closures. Who passes them counts what they do.
const seen = [],
  out = [];
let changing = false;
function one(v) {
  if (changing) return typeof v;
  try {
    return Object.is(v, -0)
      ? "-0"
      : typeof v === "symbol"
        ? "symbol"
        : typeof v === "bigint"
          ? v + "n"
          : typeof v === "function"
            ? "f"
            : Array.isArray(v)
              ? "[" + v.map(one).join() + "]"
              : v && typeof v === "object"
                ? Object.prototype.toString.call(v)
                : String(v);
  } catch {
    return "odd";
  }
}
function attempt(f) {
  try {
    return one(f());
  } catch (e) {
    return e.constructor.name;
  }
}
changing = true;
function pDatenone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date none",
  attempt(() => [Date].map(f => f())[0]),
  attempt(() => [Date, x => x].map(f => f())[1]),
  attempt(() => pDatenone(Date, { n: 0 })),
  attempt(() => pDatenone(() => 5, { n: 0 })),
);
function pDatetext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date text",
  attempt(() => [Date].map(f => f("a"))[0]),
  attempt(() => [Date, x => x].map(f => f("a"))[1]),
  attempt(() => pDatetext(Date, { n: 0 })),
  attempt(() => pDatetext(() => 5, { n: 0 })),
);
function pDatenumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date number",
  attempt(() => [Date].map(f => f(3))[0]),
  attempt(() => [Date, x => x].map(f => f(3))[1]),
  attempt(() => pDatenumber(Date, { n: 0 })),
  attempt(() => pDatenumber(() => 5, { n: 0 })),
);
function pDateobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date object",
  attempt(() => [Date].map(f => f({ x: 1 }))[0]),
  attempt(() => [Date, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pDateobject(Date, { n: 0 })),
  attempt(() => pDateobject(() => 5, { n: 0 })),
);
function pDatelist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date list",
  attempt(() => [Date].map(f => f([1, 2]))[0]),
  attempt(() => [Date, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pDatelist(Date, { n: 0 })),
  attempt(() => pDatelist(() => 5, { n: 0 })),
);
function pDateempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date empty",
  attempt(() => [Date].map(f => f(null))[0]),
  attempt(() => [Date, x => x].map(f => f(null))[1]),
  attempt(() => pDateempty(Date, { n: 0 })),
  attempt(() => pDateempty(() => 5, { n: 0 })),
);
function pDateodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date odd",
  attempt(
    () =>
      [Date].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Date, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pDateodd(Date, { n: 0 })),
  attempt(() => pDateodd(() => 5, { n: 0 })),
);
function pDatetwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date two",
  attempt(() => [Date].map(f => f("b", 16))[0]),
  attempt(() => [Date, x => x].map(f => f("b", 16))[1]),
  attempt(() => pDatetwo(Date, { n: 0 })),
  attempt(() => pDatetwo(() => 5, { n: 0 })),
);
changing = false;
function pStringnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "String none",
  attempt(() => [String].map(f => f())[0]),
  attempt(() => [String, x => x].map(f => f())[1]),
  attempt(() => pStringnone(String, { n: 0 })),
  attempt(() => pStringnone(() => 5, { n: 0 })),
);
function pStringtext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "String text",
  attempt(() => [String].map(f => f("a"))[0]),
  attempt(() => [String, x => x].map(f => f("a"))[1]),
  attempt(() => pStringtext(String, { n: 0 })),
  attempt(() => pStringtext(() => 5, { n: 0 })),
);
function pStringnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String number",
  attempt(() => [String].map(f => f(3))[0]),
  attempt(() => [String, x => x].map(f => f(3))[1]),
  attempt(() => pStringnumber(String, { n: 0 })),
  attempt(() => pStringnumber(() => 5, { n: 0 })),
);
function pStringobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "String object",
  attempt(() => [String].map(f => f({ x: 1 }))[0]),
  attempt(() => [String, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pStringobject(String, { n: 0 })),
  attempt(() => pStringobject(() => 5, { n: 0 })),
);
function pStringlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String list",
  attempt(() => [String].map(f => f([1, 2]))[0]),
  attempt(() => [String, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pStringlist(String, { n: 0 })),
  attempt(() => pStringlist(() => 5, { n: 0 })),
);
function pStringempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String empty",
  attempt(() => [String].map(f => f(null))[0]),
  attempt(() => [String, x => x].map(f => f(null))[1]),
  attempt(() => pStringempty(String, { n: 0 })),
  attempt(() => pStringempty(() => 5, { n: 0 })),
);
function pStringodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "String odd",
  attempt(
    () =>
      [String].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [String, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pStringodd(String, { n: 0 })),
  attempt(() => pStringodd(() => 5, { n: 0 })),
);
function pStringtwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String two",
  attempt(() => [String].map(f => f("b", 16))[0]),
  attempt(() => [String, x => x].map(f => f("b", 16))[1]),
  attempt(() => pStringtwo(String, { n: 0 })),
  attempt(() => pStringtwo(() => 5, { n: 0 })),
);
changing = false;
function pNumbernone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number none",
  attempt(() => [Number].map(f => f())[0]),
  attempt(() => [Number, x => x].map(f => f())[1]),
  attempt(() => pNumbernone(Number, { n: 0 })),
  attempt(() => pNumbernone(() => 5, { n: 0 })),
);
function pNumbertext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number text",
  attempt(() => [Number].map(f => f("a"))[0]),
  attempt(() => [Number, x => x].map(f => f("a"))[1]),
  attempt(() => pNumbertext(Number, { n: 0 })),
  attempt(() => pNumbertext(() => 5, { n: 0 })),
);
function pNumbernumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number number",
  attempt(() => [Number].map(f => f(3))[0]),
  attempt(() => [Number, x => x].map(f => f(3))[1]),
  attempt(() => pNumbernumber(Number, { n: 0 })),
  attempt(() => pNumbernumber(() => 5, { n: 0 })),
);
function pNumberobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number object",
  attempt(() => [Number].map(f => f({ x: 1 }))[0]),
  attempt(() => [Number, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pNumberobject(Number, { n: 0 })),
  attempt(() => pNumberobject(() => 5, { n: 0 })),
);
function pNumberlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number list",
  attempt(() => [Number].map(f => f([1, 2]))[0]),
  attempt(() => [Number, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pNumberlist(Number, { n: 0 })),
  attempt(() => pNumberlist(() => 5, { n: 0 })),
);
function pNumberempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number empty",
  attempt(() => [Number].map(f => f(null))[0]),
  attempt(() => [Number, x => x].map(f => f(null))[1]),
  attempt(() => pNumberempty(Number, { n: 0 })),
  attempt(() => pNumberempty(() => 5, { n: 0 })),
);
function pNumberodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number odd",
  attempt(
    () =>
      [Number].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Number, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pNumberodd(Number, { n: 0 })),
  attempt(() => pNumberodd(() => 5, { n: 0 })),
);
function pNumbertwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Number two",
  attempt(() => [Number].map(f => f("b", 16))[0]),
  attempt(() => [Number, x => x].map(f => f("b", 16))[1]),
  attempt(() => pNumbertwo(Number, { n: 0 })),
  attempt(() => pNumbertwo(() => 5, { n: 0 })),
);
changing = false;
function pBooleannone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean none",
  attempt(() => [Boolean].map(f => f())[0]),
  attempt(() => [Boolean, x => x].map(f => f())[1]),
  attempt(() => pBooleannone(Boolean, { n: 0 })),
  attempt(() => pBooleannone(() => 5, { n: 0 })),
);
function pBooleantext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean text",
  attempt(() => [Boolean].map(f => f("a"))[0]),
  attempt(() => [Boolean, x => x].map(f => f("a"))[1]),
  attempt(() => pBooleantext(Boolean, { n: 0 })),
  attempt(() => pBooleantext(() => 5, { n: 0 })),
);
function pBooleannumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean number",
  attempt(() => [Boolean].map(f => f(3))[0]),
  attempt(() => [Boolean, x => x].map(f => f(3))[1]),
  attempt(() => pBooleannumber(Boolean, { n: 0 })),
  attempt(() => pBooleannumber(() => 5, { n: 0 })),
);
function pBooleanobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean object",
  attempt(() => [Boolean].map(f => f({ x: 1 }))[0]),
  attempt(() => [Boolean, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pBooleanobject(Boolean, { n: 0 })),
  attempt(() => pBooleanobject(() => 5, { n: 0 })),
);
function pBooleanlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean list",
  attempt(() => [Boolean].map(f => f([1, 2]))[0]),
  attempt(() => [Boolean, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pBooleanlist(Boolean, { n: 0 })),
  attempt(() => pBooleanlist(() => 5, { n: 0 })),
);
function pBooleanempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean empty",
  attempt(() => [Boolean].map(f => f(null))[0]),
  attempt(() => [Boolean, x => x].map(f => f(null))[1]),
  attempt(() => pBooleanempty(Boolean, { n: 0 })),
  attempt(() => pBooleanempty(() => 5, { n: 0 })),
);
function pBooleanodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean odd",
  attempt(
    () =>
      [Boolean].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Boolean, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pBooleanodd(Boolean, { n: 0 })),
  attempt(() => pBooleanodd(() => 5, { n: 0 })),
);
function pBooleantwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Boolean two",
  attempt(() => [Boolean].map(f => f("b", 16))[0]),
  attempt(() => [Boolean, x => x].map(f => f("b", 16))[1]),
  attempt(() => pBooleantwo(Boolean, { n: 0 })),
  attempt(() => pBooleantwo(() => 5, { n: 0 })),
);
changing = false;
function pSymbolnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol none",
  attempt(() => [Symbol].map(f => f())[0]),
  attempt(() => [Symbol, x => x].map(f => f())[1]),
  attempt(() => pSymbolnone(Symbol, { n: 0 })),
  attempt(() => pSymbolnone(() => 5, { n: 0 })),
);
function pSymboltext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol text",
  attempt(() => [Symbol].map(f => f("a"))[0]),
  attempt(() => [Symbol, x => x].map(f => f("a"))[1]),
  attempt(() => pSymboltext(Symbol, { n: 0 })),
  attempt(() => pSymboltext(() => 5, { n: 0 })),
);
function pSymbolnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol number",
  attempt(() => [Symbol].map(f => f(3))[0]),
  attempt(() => [Symbol, x => x].map(f => f(3))[1]),
  attempt(() => pSymbolnumber(Symbol, { n: 0 })),
  attempt(() => pSymbolnumber(() => 5, { n: 0 })),
);
function pSymbolobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol object",
  attempt(() => [Symbol].map(f => f({ x: 1 }))[0]),
  attempt(() => [Symbol, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pSymbolobject(Symbol, { n: 0 })),
  attempt(() => pSymbolobject(() => 5, { n: 0 })),
);
function pSymbollist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol list",
  attempt(() => [Symbol].map(f => f([1, 2]))[0]),
  attempt(() => [Symbol, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pSymbollist(Symbol, { n: 0 })),
  attempt(() => pSymbollist(() => 5, { n: 0 })),
);
function pSymbolempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol empty",
  attempt(() => [Symbol].map(f => f(null))[0]),
  attempt(() => [Symbol, x => x].map(f => f(null))[1]),
  attempt(() => pSymbolempty(Symbol, { n: 0 })),
  attempt(() => pSymbolempty(() => 5, { n: 0 })),
);
function pSymbolodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol odd",
  attempt(
    () =>
      [Symbol].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Symbol, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pSymbolodd(Symbol, { n: 0 })),
  attempt(() => pSymbolodd(() => 5, { n: 0 })),
);
function pSymboltwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol two",
  attempt(() => [Symbol].map(f => f("b", 16))[0]),
  attempt(() => [Symbol, x => x].map(f => f("b", 16))[1]),
  attempt(() => pSymboltwo(Symbol, { n: 0 })),
  attempt(() => pSymboltwo(() => 5, { n: 0 })),
);
changing = false;
function pBigIntnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt none",
  attempt(() => [BigInt].map(f => f())[0]),
  attempt(() => [BigInt, x => x].map(f => f())[1]),
  attempt(() => pBigIntnone(BigInt, { n: 0 })),
  attempt(() => pBigIntnone(() => 5, { n: 0 })),
);
function pBigInttext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt text",
  attempt(() => [BigInt].map(f => f("a"))[0]),
  attempt(() => [BigInt, x => x].map(f => f("a"))[1]),
  attempt(() => pBigInttext(BigInt, { n: 0 })),
  attempt(() => pBigInttext(() => 5, { n: 0 })),
);
function pBigIntnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt number",
  attempt(() => [BigInt].map(f => f(3))[0]),
  attempt(() => [BigInt, x => x].map(f => f(3))[1]),
  attempt(() => pBigIntnumber(BigInt, { n: 0 })),
  attempt(() => pBigIntnumber(() => 5, { n: 0 })),
);
function pBigIntobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt object",
  attempt(() => [BigInt].map(f => f({ x: 1 }))[0]),
  attempt(() => [BigInt, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pBigIntobject(BigInt, { n: 0 })),
  attempt(() => pBigIntobject(() => 5, { n: 0 })),
);
function pBigIntlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt list",
  attempt(() => [BigInt].map(f => f([1, 2]))[0]),
  attempt(() => [BigInt, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pBigIntlist(BigInt, { n: 0 })),
  attempt(() => pBigIntlist(() => 5, { n: 0 })),
);
function pBigIntempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt empty",
  attempt(() => [BigInt].map(f => f(null))[0]),
  attempt(() => [BigInt, x => x].map(f => f(null))[1]),
  attempt(() => pBigIntempty(BigInt, { n: 0 })),
  attempt(() => pBigIntempty(() => 5, { n: 0 })),
);
function pBigIntodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt odd",
  attempt(
    () =>
      [BigInt].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [BigInt, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pBigIntodd(BigInt, { n: 0 })),
  attempt(() => pBigIntodd(() => 5, { n: 0 })),
);
function pBigInttwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "BigInt two",
  attempt(() => [BigInt].map(f => f("b", 16))[0]),
  attempt(() => [BigInt, x => x].map(f => f("b", 16))[1]),
  attempt(() => pBigInttwo(BigInt, { n: 0 })),
  attempt(() => pBigInttwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object none",
  attempt(() => [Object].map(f => f())[0]),
  attempt(() => [Object, x => x].map(f => f())[1]),
  attempt(() => pObjectnone(Object, { n: 0 })),
  attempt(() => pObjectnone(() => 5, { n: 0 })),
);
function pObjecttext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object text",
  attempt(() => [Object].map(f => f("a"))[0]),
  attempt(() => [Object, x => x].map(f => f("a"))[1]),
  attempt(() => pObjecttext(Object, { n: 0 })),
  attempt(() => pObjecttext(() => 5, { n: 0 })),
);
function pObjectnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object number",
  attempt(() => [Object].map(f => f(3))[0]),
  attempt(() => [Object, x => x].map(f => f(3))[1]),
  attempt(() => pObjectnumber(Object, { n: 0 })),
  attempt(() => pObjectnumber(() => 5, { n: 0 })),
);
function pObjectobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object object",
  attempt(() => [Object].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectobject(Object, { n: 0 })),
  attempt(() => pObjectobject(() => 5, { n: 0 })),
);
function pObjectlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object list",
  attempt(() => [Object].map(f => f([1, 2]))[0]),
  attempt(() => [Object, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectlist(Object, { n: 0 })),
  attempt(() => pObjectlist(() => 5, { n: 0 })),
);
function pObjectempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object empty",
  attempt(() => [Object].map(f => f(null))[0]),
  attempt(() => [Object, x => x].map(f => f(null))[1]),
  attempt(() => pObjectempty(Object, { n: 0 })),
  attempt(() => pObjectempty(() => 5, { n: 0 })),
);
function pObjectodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object odd",
  attempt(
    () =>
      [Object].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectodd(Object, { n: 0 })),
  attempt(() => pObjectodd(() => 5, { n: 0 })),
);
function pObjecttwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object two",
  attempt(() => [Object].map(f => f("b", 16))[0]),
  attempt(() => [Object, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjecttwo(Object, { n: 0 })),
  attempt(() => pObjecttwo(() => 5, { n: 0 })),
);
changing = false;
function pArraynone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array none",
  attempt(() => [Array].map(f => f())[0]),
  attempt(() => [Array, x => x].map(f => f())[1]),
  attempt(() => pArraynone(Array, { n: 0 })),
  attempt(() => pArraynone(() => 5, { n: 0 })),
);
function pArraytext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array text",
  attempt(() => [Array].map(f => f("a"))[0]),
  attempt(() => [Array, x => x].map(f => f("a"))[1]),
  attempt(() => pArraytext(Array, { n: 0 })),
  attempt(() => pArraytext(() => 5, { n: 0 })),
);
function pArraynumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array number",
  attempt(() => [Array].map(f => f(3))[0]),
  attempt(() => [Array, x => x].map(f => f(3))[1]),
  attempt(() => pArraynumber(Array, { n: 0 })),
  attempt(() => pArraynumber(() => 5, { n: 0 })),
);
function pArrayobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array object",
  attempt(() => [Array].map(f => f({ x: 1 }))[0]),
  attempt(() => [Array, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pArrayobject(Array, { n: 0 })),
  attempt(() => pArrayobject(() => 5, { n: 0 })),
);
function pArraylist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array list",
  attempt(() => [Array].map(f => f([1, 2]))[0]),
  attempt(() => [Array, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pArraylist(Array, { n: 0 })),
  attempt(() => pArraylist(() => 5, { n: 0 })),
);
function pArrayempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array empty",
  attempt(() => [Array].map(f => f(null))[0]),
  attempt(() => [Array, x => x].map(f => f(null))[1]),
  attempt(() => pArrayempty(Array, { n: 0 })),
  attempt(() => pArrayempty(() => 5, { n: 0 })),
);
function pArrayodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array odd",
  attempt(
    () =>
      [Array].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Array, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pArrayodd(Array, { n: 0 })),
  attempt(() => pArrayodd(() => 5, { n: 0 })),
);
function pArraytwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array two",
  attempt(() => [Array].map(f => f("b", 16))[0]),
  attempt(() => [Array, x => x].map(f => f("b", 16))[1]),
  attempt(() => pArraytwo(Array, { n: 0 })),
  attempt(() => pArraytwo(() => 5, { n: 0 })),
);
changing = false;
function pErrornone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error none",
  attempt(() => [Error].map(f => f())[0]),
  attempt(() => [Error, x => x].map(f => f())[1]),
  attempt(() => pErrornone(Error, { n: 0 })),
  attempt(() => pErrornone(() => 5, { n: 0 })),
);
function pErrortext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error text",
  attempt(() => [Error].map(f => f("a"))[0]),
  attempt(() => [Error, x => x].map(f => f("a"))[1]),
  attempt(() => pErrortext(Error, { n: 0 })),
  attempt(() => pErrortext(() => 5, { n: 0 })),
);
function pErrornumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error number",
  attempt(() => [Error].map(f => f(3))[0]),
  attempt(() => [Error, x => x].map(f => f(3))[1]),
  attempt(() => pErrornumber(Error, { n: 0 })),
  attempt(() => pErrornumber(() => 5, { n: 0 })),
);
function pErrorobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error object",
  attempt(() => [Error].map(f => f({ x: 1 }))[0]),
  attempt(() => [Error, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pErrorobject(Error, { n: 0 })),
  attempt(() => pErrorobject(() => 5, { n: 0 })),
);
function pErrorlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error list",
  attempt(() => [Error].map(f => f([1, 2]))[0]),
  attempt(() => [Error, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pErrorlist(Error, { n: 0 })),
  attempt(() => pErrorlist(() => 5, { n: 0 })),
);
function pErrorempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error empty",
  attempt(() => [Error].map(f => f(null))[0]),
  attempt(() => [Error, x => x].map(f => f(null))[1]),
  attempt(() => pErrorempty(Error, { n: 0 })),
  attempt(() => pErrorempty(() => 5, { n: 0 })),
);
function pErrorodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error odd",
  attempt(
    () =>
      [Error].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Error, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pErrorodd(Error, { n: 0 })),
  attempt(() => pErrorodd(() => 5, { n: 0 })),
);
function pErrortwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Error two",
  attempt(() => [Error].map(f => f("b", 16))[0]),
  attempt(() => [Error, x => x].map(f => f("b", 16))[1]),
  attempt(() => pErrortwo(Error, { n: 0 })),
  attempt(() => pErrortwo(() => 5, { n: 0 })),
);
changing = false;
function pRegExpnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp none",
  attempt(() => [RegExp].map(f => f())[0]),
  attempt(() => [RegExp, x => x].map(f => f())[1]),
  attempt(() => pRegExpnone(RegExp, { n: 0 })),
  attempt(() => pRegExpnone(() => 5, { n: 0 })),
);
function pRegExptext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp text",
  attempt(() => [RegExp].map(f => f("a"))[0]),
  attempt(() => [RegExp, x => x].map(f => f("a"))[1]),
  attempt(() => pRegExptext(RegExp, { n: 0 })),
  attempt(() => pRegExptext(() => 5, { n: 0 })),
);
function pRegExpnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp number",
  attempt(() => [RegExp].map(f => f(3))[0]),
  attempt(() => [RegExp, x => x].map(f => f(3))[1]),
  attempt(() => pRegExpnumber(RegExp, { n: 0 })),
  attempt(() => pRegExpnumber(() => 5, { n: 0 })),
);
function pRegExpobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp object",
  attempt(() => [RegExp].map(f => f({ x: 1 }))[0]),
  attempt(() => [RegExp, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pRegExpobject(RegExp, { n: 0 })),
  attempt(() => pRegExpobject(() => 5, { n: 0 })),
);
function pRegExplist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp list",
  attempt(() => [RegExp].map(f => f([1, 2]))[0]),
  attempt(() => [RegExp, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pRegExplist(RegExp, { n: 0 })),
  attempt(() => pRegExplist(() => 5, { n: 0 })),
);
function pRegExpempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp empty",
  attempt(() => [RegExp].map(f => f(null))[0]),
  attempt(() => [RegExp, x => x].map(f => f(null))[1]),
  attempt(() => pRegExpempty(RegExp, { n: 0 })),
  attempt(() => pRegExpempty(() => 5, { n: 0 })),
);
function pRegExpodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp odd",
  attempt(
    () =>
      [RegExp].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [RegExp, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pRegExpodd(RegExp, { n: 0 })),
  attempt(() => pRegExpodd(() => 5, { n: 0 })),
);
function pRegExptwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "RegExp two",
  attempt(() => [RegExp].map(f => f("b", 16))[0]),
  attempt(() => [RegExp, x => x].map(f => f("b", 16))[1]),
  attempt(() => pRegExptwo(RegExp, { n: 0 })),
  attempt(() => pRegExptwo(() => 5, { n: 0 })),
);
changing = false;
function pFunctionnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function none",
  attempt(() => [Function].map(f => f())[0]),
  attempt(() => [Function, x => x].map(f => f())[1]),
  attempt(() => pFunctionnone(Function, { n: 0 })),
  attempt(() => pFunctionnone(() => 5, { n: 0 })),
);
function pFunctiontext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function text",
  attempt(() => [Function].map(f => f("a"))[0]),
  attempt(() => [Function, x => x].map(f => f("a"))[1]),
  attempt(() => pFunctiontext(Function, { n: 0 })),
  attempt(() => pFunctiontext(() => 5, { n: 0 })),
);
function pFunctionnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function number",
  attempt(() => [Function].map(f => f(3))[0]),
  attempt(() => [Function, x => x].map(f => f(3))[1]),
  attempt(() => pFunctionnumber(Function, { n: 0 })),
  attempt(() => pFunctionnumber(() => 5, { n: 0 })),
);
function pFunctionobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function object",
  attempt(() => [Function].map(f => f({ x: 1 }))[0]),
  attempt(() => [Function, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pFunctionobject(Function, { n: 0 })),
  attempt(() => pFunctionobject(() => 5, { n: 0 })),
);
function pFunctionlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function list",
  attempt(() => [Function].map(f => f([1, 2]))[0]),
  attempt(() => [Function, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pFunctionlist(Function, { n: 0 })),
  attempt(() => pFunctionlist(() => 5, { n: 0 })),
);
function pFunctionempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function empty",
  attempt(() => [Function].map(f => f(null))[0]),
  attempt(() => [Function, x => x].map(f => f(null))[1]),
  attempt(() => pFunctionempty(Function, { n: 0 })),
  attempt(() => pFunctionempty(() => 5, { n: 0 })),
);
function pFunctionodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function odd",
  attempt(
    () =>
      [Function].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Function, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pFunctionodd(Function, { n: 0 })),
  attempt(() => pFunctionodd(() => 5, { n: 0 })),
);
function pFunctiontwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Function two",
  attempt(() => [Function].map(f => f("b", 16))[0]),
  attempt(() => [Function, x => x].map(f => f("b", 16))[1]),
  attempt(() => pFunctiontwo(Function, { n: 0 })),
  attempt(() => pFunctiontwo(() => 5, { n: 0 })),
);
changing = false;
function pparseIntnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt none",
  attempt(() => [parseInt].map(f => f())[0]),
  attempt(() => [parseInt, x => x].map(f => f())[1]),
  attempt(() => pparseIntnone(parseInt, { n: 0 })),
  attempt(() => pparseIntnone(() => 5, { n: 0 })),
);
function pparseInttext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt text",
  attempt(() => [parseInt].map(f => f("a"))[0]),
  attempt(() => [parseInt, x => x].map(f => f("a"))[1]),
  attempt(() => pparseInttext(parseInt, { n: 0 })),
  attempt(() => pparseInttext(() => 5, { n: 0 })),
);
function pparseIntnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt number",
  attempt(() => [parseInt].map(f => f(3))[0]),
  attempt(() => [parseInt, x => x].map(f => f(3))[1]),
  attempt(() => pparseIntnumber(parseInt, { n: 0 })),
  attempt(() => pparseIntnumber(() => 5, { n: 0 })),
);
function pparseIntobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt object",
  attempt(() => [parseInt].map(f => f({ x: 1 }))[0]),
  attempt(() => [parseInt, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pparseIntobject(parseInt, { n: 0 })),
  attempt(() => pparseIntobject(() => 5, { n: 0 })),
);
function pparseIntlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt list",
  attempt(() => [parseInt].map(f => f([1, 2]))[0]),
  attempt(() => [parseInt, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pparseIntlist(parseInt, { n: 0 })),
  attempt(() => pparseIntlist(() => 5, { n: 0 })),
);
function pparseIntempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt empty",
  attempt(() => [parseInt].map(f => f(null))[0]),
  attempt(() => [parseInt, x => x].map(f => f(null))[1]),
  attempt(() => pparseIntempty(parseInt, { n: 0 })),
  attempt(() => pparseIntempty(() => 5, { n: 0 })),
);
function pparseIntodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt odd",
  attempt(
    () =>
      [parseInt].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [parseInt, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pparseIntodd(parseInt, { n: 0 })),
  attempt(() => pparseIntodd(() => 5, { n: 0 })),
);
function pparseInttwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "parseInt two",
  attempt(() => [parseInt].map(f => f("b", 16))[0]),
  attempt(() => [parseInt, x => x].map(f => f("b", 16))[1]),
  attempt(() => pparseInttwo(parseInt, { n: 0 })),
  attempt(() => pparseInttwo(() => 5, { n: 0 })),
);
changing = true;
function pDatenownone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now none",
  attempt(() => [Date.now].map(f => f())[0]),
  attempt(() => [Date.now, x => x].map(f => f())[1]),
  attempt(() => pDatenownone(Date.now, { n: 0 })),
  attempt(() => pDatenownone(() => 5, { n: 0 })),
);
function pDatenowtext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now text",
  attempt(() => [Date.now].map(f => f("a"))[0]),
  attempt(() => [Date.now, x => x].map(f => f("a"))[1]),
  attempt(() => pDatenowtext(Date.now, { n: 0 })),
  attempt(() => pDatenowtext(() => 5, { n: 0 })),
);
function pDatenownumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now number",
  attempt(() => [Date.now].map(f => f(3))[0]),
  attempt(() => [Date.now, x => x].map(f => f(3))[1]),
  attempt(() => pDatenownumber(Date.now, { n: 0 })),
  attempt(() => pDatenownumber(() => 5, { n: 0 })),
);
function pDatenowobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now object",
  attempt(() => [Date.now].map(f => f({ x: 1 }))[0]),
  attempt(() => [Date.now, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pDatenowobject(Date.now, { n: 0 })),
  attempt(() => pDatenowobject(() => 5, { n: 0 })),
);
function pDatenowlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now list",
  attempt(() => [Date.now].map(f => f([1, 2]))[0]),
  attempt(() => [Date.now, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pDatenowlist(Date.now, { n: 0 })),
  attempt(() => pDatenowlist(() => 5, { n: 0 })),
);
function pDatenowempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now empty",
  attempt(() => [Date.now].map(f => f(null))[0]),
  attempt(() => [Date.now, x => x].map(f => f(null))[1]),
  attempt(() => pDatenowempty(Date.now, { n: 0 })),
  attempt(() => pDatenowempty(() => 5, { n: 0 })),
);
function pDatenowodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now odd",
  attempt(
    () =>
      [Date.now].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Date.now, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pDatenowodd(Date.now, { n: 0 })),
  attempt(() => pDatenowodd(() => 5, { n: 0 })),
);
function pDatenowtwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Date.now two",
  attempt(() => [Date.now].map(f => f("b", 16))[0]),
  attempt(() => [Date.now, x => x].map(f => f("b", 16))[1]),
  attempt(() => pDatenowtwo(Date.now, { n: 0 })),
  attempt(() => pDatenowtwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectkeysnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys none",
  attempt(() => [Object.keys].map(f => f())[0]),
  attempt(() => [Object.keys, x => x].map(f => f())[1]),
  attempt(() => pObjectkeysnone(Object.keys, { n: 0 })),
  attempt(() => pObjectkeysnone(() => 5, { n: 0 })),
);
function pObjectkeystext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys text",
  attempt(() => [Object.keys].map(f => f("a"))[0]),
  attempt(() => [Object.keys, x => x].map(f => f("a"))[1]),
  attempt(() => pObjectkeystext(Object.keys, { n: 0 })),
  attempt(() => pObjectkeystext(() => 5, { n: 0 })),
);
function pObjectkeysnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys number",
  attempt(() => [Object.keys].map(f => f(3))[0]),
  attempt(() => [Object.keys, x => x].map(f => f(3))[1]),
  attempt(() => pObjectkeysnumber(Object.keys, { n: 0 })),
  attempt(() => pObjectkeysnumber(() => 5, { n: 0 })),
);
function pObjectkeysobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys object",
  attempt(() => [Object.keys].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object.keys, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectkeysobject(Object.keys, { n: 0 })),
  attempt(() => pObjectkeysobject(() => 5, { n: 0 })),
);
function pObjectkeyslist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys list",
  attempt(() => [Object.keys].map(f => f([1, 2]))[0]),
  attempt(() => [Object.keys, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectkeyslist(Object.keys, { n: 0 })),
  attempt(() => pObjectkeyslist(() => 5, { n: 0 })),
);
function pObjectkeysempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys empty",
  attempt(() => [Object.keys].map(f => f(null))[0]),
  attempt(() => [Object.keys, x => x].map(f => f(null))[1]),
  attempt(() => pObjectkeysempty(Object.keys, { n: 0 })),
  attempt(() => pObjectkeysempty(() => 5, { n: 0 })),
);
function pObjectkeysodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys odd",
  attempt(
    () =>
      [Object.keys].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object.keys, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectkeysodd(Object.keys, { n: 0 })),
  attempt(() => pObjectkeysodd(() => 5, { n: 0 })),
);
function pObjectkeystwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.keys two",
  attempt(() => [Object.keys].map(f => f("b", 16))[0]),
  attempt(() => [Object.keys, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjectkeystwo(Object.keys, { n: 0 })),
  attempt(() => pObjectkeystwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectvaluesnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values none",
  attempt(() => [Object.values].map(f => f())[0]),
  attempt(() => [Object.values, x => x].map(f => f())[1]),
  attempt(() => pObjectvaluesnone(Object.values, { n: 0 })),
  attempt(() => pObjectvaluesnone(() => 5, { n: 0 })),
);
function pObjectvaluestext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values text",
  attempt(() => [Object.values].map(f => f("a"))[0]),
  attempt(() => [Object.values, x => x].map(f => f("a"))[1]),
  attempt(() => pObjectvaluestext(Object.values, { n: 0 })),
  attempt(() => pObjectvaluestext(() => 5, { n: 0 })),
);
function pObjectvaluesnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values number",
  attempt(() => [Object.values].map(f => f(3))[0]),
  attempt(() => [Object.values, x => x].map(f => f(3))[1]),
  attempt(() => pObjectvaluesnumber(Object.values, { n: 0 })),
  attempt(() => pObjectvaluesnumber(() => 5, { n: 0 })),
);
function pObjectvaluesobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values object",
  attempt(() => [Object.values].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object.values, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectvaluesobject(Object.values, { n: 0 })),
  attempt(() => pObjectvaluesobject(() => 5, { n: 0 })),
);
function pObjectvalueslist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values list",
  attempt(() => [Object.values].map(f => f([1, 2]))[0]),
  attempt(() => [Object.values, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectvalueslist(Object.values, { n: 0 })),
  attempt(() => pObjectvalueslist(() => 5, { n: 0 })),
);
function pObjectvaluesempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values empty",
  attempt(() => [Object.values].map(f => f(null))[0]),
  attempt(() => [Object.values, x => x].map(f => f(null))[1]),
  attempt(() => pObjectvaluesempty(Object.values, { n: 0 })),
  attempt(() => pObjectvaluesempty(() => 5, { n: 0 })),
);
function pObjectvaluesodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values odd",
  attempt(
    () =>
      [Object.values].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object.values, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectvaluesodd(Object.values, { n: 0 })),
  attempt(() => pObjectvaluesodd(() => 5, { n: 0 })),
);
function pObjectvaluestwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.values two",
  attempt(() => [Object.values].map(f => f("b", 16))[0]),
  attempt(() => [Object.values, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjectvaluestwo(Object.values, { n: 0 })),
  attempt(() => pObjectvaluestwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectentriesnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries none",
  attempt(() => [Object.entries].map(f => f())[0]),
  attempt(() => [Object.entries, x => x].map(f => f())[1]),
  attempt(() => pObjectentriesnone(Object.entries, { n: 0 })),
  attempt(() => pObjectentriesnone(() => 5, { n: 0 })),
);
function pObjectentriestext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries text",
  attempt(() => [Object.entries].map(f => f("a"))[0]),
  attempt(() => [Object.entries, x => x].map(f => f("a"))[1]),
  attempt(() => pObjectentriestext(Object.entries, { n: 0 })),
  attempt(() => pObjectentriestext(() => 5, { n: 0 })),
);
function pObjectentriesnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries number",
  attempt(() => [Object.entries].map(f => f(3))[0]),
  attempt(() => [Object.entries, x => x].map(f => f(3))[1]),
  attempt(() => pObjectentriesnumber(Object.entries, { n: 0 })),
  attempt(() => pObjectentriesnumber(() => 5, { n: 0 })),
);
function pObjectentriesobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries object",
  attempt(() => [Object.entries].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object.entries, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectentriesobject(Object.entries, { n: 0 })),
  attempt(() => pObjectentriesobject(() => 5, { n: 0 })),
);
function pObjectentrieslist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries list",
  attempt(() => [Object.entries].map(f => f([1, 2]))[0]),
  attempt(() => [Object.entries, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectentrieslist(Object.entries, { n: 0 })),
  attempt(() => pObjectentrieslist(() => 5, { n: 0 })),
);
function pObjectentriesempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries empty",
  attempt(() => [Object.entries].map(f => f(null))[0]),
  attempt(() => [Object.entries, x => x].map(f => f(null))[1]),
  attempt(() => pObjectentriesempty(Object.entries, { n: 0 })),
  attempt(() => pObjectentriesempty(() => 5, { n: 0 })),
);
function pObjectentriesodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries odd",
  attempt(
    () =>
      [Object.entries].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object.entries, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectentriesodd(Object.entries, { n: 0 })),
  attempt(() => pObjectentriesodd(() => 5, { n: 0 })),
);
function pObjectentriestwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.entries two",
  attempt(() => [Object.entries].map(f => f("b", 16))[0]),
  attempt(() => [Object.entries, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjectentriestwo(Object.entries, { n: 0 })),
  attempt(() => pObjectentriestwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectcreatenone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create none",
  attempt(() => [Object.create].map(f => f())[0]),
  attempt(() => [Object.create, x => x].map(f => f())[1]),
  attempt(() => pObjectcreatenone(Object.create, { n: 0 })),
  attempt(() => pObjectcreatenone(() => 5, { n: 0 })),
);
function pObjectcreatetext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create text",
  attempt(() => [Object.create].map(f => f("a"))[0]),
  attempt(() => [Object.create, x => x].map(f => f("a"))[1]),
  attempt(() => pObjectcreatetext(Object.create, { n: 0 })),
  attempt(() => pObjectcreatetext(() => 5, { n: 0 })),
);
function pObjectcreatenumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create number",
  attempt(() => [Object.create].map(f => f(3))[0]),
  attempt(() => [Object.create, x => x].map(f => f(3))[1]),
  attempt(() => pObjectcreatenumber(Object.create, { n: 0 })),
  attempt(() => pObjectcreatenumber(() => 5, { n: 0 })),
);
function pObjectcreateobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create object",
  attempt(() => [Object.create].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object.create, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectcreateobject(Object.create, { n: 0 })),
  attempt(() => pObjectcreateobject(() => 5, { n: 0 })),
);
function pObjectcreatelist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create list",
  attempt(() => [Object.create].map(f => f([1, 2]))[0]),
  attempt(() => [Object.create, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectcreatelist(Object.create, { n: 0 })),
  attempt(() => pObjectcreatelist(() => 5, { n: 0 })),
);
function pObjectcreateempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create empty",
  attempt(() => [Object.create].map(f => f(null))[0]),
  attempt(() => [Object.create, x => x].map(f => f(null))[1]),
  attempt(() => pObjectcreateempty(Object.create, { n: 0 })),
  attempt(() => pObjectcreateempty(() => 5, { n: 0 })),
);
function pObjectcreateodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create odd",
  attempt(
    () =>
      [Object.create].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object.create, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectcreateodd(Object.create, { n: 0 })),
  attempt(() => pObjectcreateodd(() => 5, { n: 0 })),
);
function pObjectcreatetwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.create two",
  attempt(() => [Object.create].map(f => f("b", 16))[0]),
  attempt(() => [Object.create, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjectcreatetwo(Object.create, { n: 0 })),
  attempt(() => pObjectcreatetwo(() => 5, { n: 0 })),
);
changing = false;
function pObjectfreezenone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze none",
  attempt(() => [Object.freeze].map(f => f())[0]),
  attempt(() => [Object.freeze, x => x].map(f => f())[1]),
  attempt(() => pObjectfreezenone(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezenone(() => 5, { n: 0 })),
);
function pObjectfreezetext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze text",
  attempt(() => [Object.freeze].map(f => f("a"))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f("a"))[1]),
  attempt(() => pObjectfreezetext(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezetext(() => 5, { n: 0 })),
);
function pObjectfreezenumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze number",
  attempt(() => [Object.freeze].map(f => f(3))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f(3))[1]),
  attempt(() => pObjectfreezenumber(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezenumber(() => 5, { n: 0 })),
);
function pObjectfreezeobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze object",
  attempt(() => [Object.freeze].map(f => f({ x: 1 }))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pObjectfreezeobject(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezeobject(() => 5, { n: 0 })),
);
function pObjectfreezelist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze list",
  attempt(() => [Object.freeze].map(f => f([1, 2]))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pObjectfreezelist(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezelist(() => 5, { n: 0 })),
);
function pObjectfreezeempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze empty",
  attempt(() => [Object.freeze].map(f => f(null))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f(null))[1]),
  attempt(() => pObjectfreezeempty(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezeempty(() => 5, { n: 0 })),
);
function pObjectfreezeodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze odd",
  attempt(
    () =>
      [Object.freeze].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Object.freeze, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pObjectfreezeodd(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezeodd(() => 5, { n: 0 })),
);
function pObjectfreezetwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Object.freeze two",
  attempt(() => [Object.freeze].map(f => f("b", 16))[0]),
  attempt(() => [Object.freeze, x => x].map(f => f("b", 16))[1]),
  attempt(() => pObjectfreezetwo(Object.freeze, { n: 0 })),
  attempt(() => pObjectfreezetwo(() => 5, { n: 0 })),
);
changing = false;
function pReflectownKeysnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys none",
  attempt(() => [Reflect.ownKeys].map(f => f())[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f())[1]),
  attempt(() => pReflectownKeysnone(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeysnone(() => 5, { n: 0 })),
);
function pReflectownKeystext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys text",
  attempt(() => [Reflect.ownKeys].map(f => f("a"))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f("a"))[1]),
  attempt(() => pReflectownKeystext(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeystext(() => 5, { n: 0 })),
);
function pReflectownKeysnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys number",
  attempt(() => [Reflect.ownKeys].map(f => f(3))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f(3))[1]),
  attempt(() => pReflectownKeysnumber(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeysnumber(() => 5, { n: 0 })),
);
function pReflectownKeysobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys object",
  attempt(() => [Reflect.ownKeys].map(f => f({ x: 1 }))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pReflectownKeysobject(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeysobject(() => 5, { n: 0 })),
);
function pReflectownKeyslist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys list",
  attempt(() => [Reflect.ownKeys].map(f => f([1, 2]))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pReflectownKeyslist(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeyslist(() => 5, { n: 0 })),
);
function pReflectownKeysempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys empty",
  attempt(() => [Reflect.ownKeys].map(f => f(null))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f(null))[1]),
  attempt(() => pReflectownKeysempty(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeysempty(() => 5, { n: 0 })),
);
function pReflectownKeysodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys odd",
  attempt(
    () =>
      [Reflect.ownKeys].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Reflect.ownKeys, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pReflectownKeysodd(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeysodd(() => 5, { n: 0 })),
);
function pReflectownKeystwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Reflect.ownKeys two",
  attempt(() => [Reflect.ownKeys].map(f => f("b", 16))[0]),
  attempt(() => [Reflect.ownKeys, x => x].map(f => f("b", 16))[1]),
  attempt(() => pReflectownKeystwo(Reflect.ownKeys, { n: 0 })),
  attempt(() => pReflectownKeystwo(() => 5, { n: 0 })),
);
changing = false;
function pMathmaxnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max none",
  attempt(() => [Math.max].map(f => f())[0]),
  attempt(() => [Math.max, x => x].map(f => f())[1]),
  attempt(() => pMathmaxnone(Math.max, { n: 0 })),
  attempt(() => pMathmaxnone(() => 5, { n: 0 })),
);
function pMathmaxtext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max text",
  attempt(() => [Math.max].map(f => f("a"))[0]),
  attempt(() => [Math.max, x => x].map(f => f("a"))[1]),
  attempt(() => pMathmaxtext(Math.max, { n: 0 })),
  attempt(() => pMathmaxtext(() => 5, { n: 0 })),
);
function pMathmaxnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max number",
  attempt(() => [Math.max].map(f => f(3))[0]),
  attempt(() => [Math.max, x => x].map(f => f(3))[1]),
  attempt(() => pMathmaxnumber(Math.max, { n: 0 })),
  attempt(() => pMathmaxnumber(() => 5, { n: 0 })),
);
function pMathmaxobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max object",
  attempt(() => [Math.max].map(f => f({ x: 1 }))[0]),
  attempt(() => [Math.max, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pMathmaxobject(Math.max, { n: 0 })),
  attempt(() => pMathmaxobject(() => 5, { n: 0 })),
);
function pMathmaxlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max list",
  attempt(() => [Math.max].map(f => f([1, 2]))[0]),
  attempt(() => [Math.max, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pMathmaxlist(Math.max, { n: 0 })),
  attempt(() => pMathmaxlist(() => 5, { n: 0 })),
);
function pMathmaxempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max empty",
  attempt(() => [Math.max].map(f => f(null))[0]),
  attempt(() => [Math.max, x => x].map(f => f(null))[1]),
  attempt(() => pMathmaxempty(Math.max, { n: 0 })),
  attempt(() => pMathmaxempty(() => 5, { n: 0 })),
);
function pMathmaxodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max odd",
  attempt(
    () =>
      [Math.max].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Math.max, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pMathmaxodd(Math.max, { n: 0 })),
  attempt(() => pMathmaxodd(() => 5, { n: 0 })),
);
function pMathmaxtwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.max two",
  attempt(() => [Math.max].map(f => f("b", 16))[0]),
  attempt(() => [Math.max, x => x].map(f => f("b", 16))[1]),
  attempt(() => pMathmaxtwo(Math.max, { n: 0 })),
  attempt(() => pMathmaxtwo(() => 5, { n: 0 })),
);
changing = true;
function pMathrandomnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random none",
  attempt(() => [Math.random].map(f => f())[0]),
  attempt(() => [Math.random, x => x].map(f => f())[1]),
  attempt(() => pMathrandomnone(Math.random, { n: 0 })),
  attempt(() => pMathrandomnone(() => 5, { n: 0 })),
);
function pMathrandomtext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random text",
  attempt(() => [Math.random].map(f => f("a"))[0]),
  attempt(() => [Math.random, x => x].map(f => f("a"))[1]),
  attempt(() => pMathrandomtext(Math.random, { n: 0 })),
  attempt(() => pMathrandomtext(() => 5, { n: 0 })),
);
function pMathrandomnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random number",
  attempt(() => [Math.random].map(f => f(3))[0]),
  attempt(() => [Math.random, x => x].map(f => f(3))[1]),
  attempt(() => pMathrandomnumber(Math.random, { n: 0 })),
  attempt(() => pMathrandomnumber(() => 5, { n: 0 })),
);
function pMathrandomobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random object",
  attempt(() => [Math.random].map(f => f({ x: 1 }))[0]),
  attempt(() => [Math.random, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pMathrandomobject(Math.random, { n: 0 })),
  attempt(() => pMathrandomobject(() => 5, { n: 0 })),
);
function pMathrandomlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random list",
  attempt(() => [Math.random].map(f => f([1, 2]))[0]),
  attempt(() => [Math.random, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pMathrandomlist(Math.random, { n: 0 })),
  attempt(() => pMathrandomlist(() => 5, { n: 0 })),
);
function pMathrandomempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random empty",
  attempt(() => [Math.random].map(f => f(null))[0]),
  attempt(() => [Math.random, x => x].map(f => f(null))[1]),
  attempt(() => pMathrandomempty(Math.random, { n: 0 })),
  attempt(() => pMathrandomempty(() => 5, { n: 0 })),
);
function pMathrandomodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random odd",
  attempt(
    () =>
      [Math.random].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Math.random, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pMathrandomodd(Math.random, { n: 0 })),
  attempt(() => pMathrandomodd(() => 5, { n: 0 })),
);
function pMathrandomtwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Math.random two",
  attempt(() => [Math.random].map(f => f("b", 16))[0]),
  attempt(() => [Math.random, x => x].map(f => f("b", 16))[1]),
  attempt(() => pMathrandomtwo(Math.random, { n: 0 })),
  attempt(() => pMathrandomtwo(() => 5, { n: 0 })),
);
changing = false;
function pJSONstringifynone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify none",
  attempt(() => [JSON.stringify].map(f => f())[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f())[1]),
  attempt(() => pJSONstringifynone(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifynone(() => 5, { n: 0 })),
);
function pJSONstringifytext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify text",
  attempt(() => [JSON.stringify].map(f => f("a"))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f("a"))[1]),
  attempt(() => pJSONstringifytext(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifytext(() => 5, { n: 0 })),
);
function pJSONstringifynumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify number",
  attempt(() => [JSON.stringify].map(f => f(3))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f(3))[1]),
  attempt(() => pJSONstringifynumber(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifynumber(() => 5, { n: 0 })),
);
function pJSONstringifyobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify object",
  attempt(() => [JSON.stringify].map(f => f({ x: 1 }))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pJSONstringifyobject(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifyobject(() => 5, { n: 0 })),
);
function pJSONstringifylist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify list",
  attempt(() => [JSON.stringify].map(f => f([1, 2]))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pJSONstringifylist(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifylist(() => 5, { n: 0 })),
);
function pJSONstringifyempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify empty",
  attempt(() => [JSON.stringify].map(f => f(null))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f(null))[1]),
  attempt(() => pJSONstringifyempty(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifyempty(() => 5, { n: 0 })),
);
function pJSONstringifyodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify odd",
  attempt(
    () =>
      [JSON.stringify].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [JSON.stringify, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pJSONstringifyodd(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifyodd(() => 5, { n: 0 })),
);
function pJSONstringifytwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "JSON.stringify two",
  attempt(() => [JSON.stringify].map(f => f("b", 16))[0]),
  attempt(() => [JSON.stringify, x => x].map(f => f("b", 16))[1]),
  attempt(() => pJSONstringifytwo(JSON.stringify, { n: 0 })),
  attempt(() => pJSONstringifytwo(() => 5, { n: 0 })),
);
changing = false;
function pArrayfromnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from none",
  attempt(() => [Array.from].map(f => f())[0]),
  attempt(() => [Array.from, x => x].map(f => f())[1]),
  attempt(() => pArrayfromnone(Array.from, { n: 0 })),
  attempt(() => pArrayfromnone(() => 5, { n: 0 })),
);
function pArrayfromtext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from text",
  attempt(() => [Array.from].map(f => f("a"))[0]),
  attempt(() => [Array.from, x => x].map(f => f("a"))[1]),
  attempt(() => pArrayfromtext(Array.from, { n: 0 })),
  attempt(() => pArrayfromtext(() => 5, { n: 0 })),
);
function pArrayfromnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from number",
  attempt(() => [Array.from].map(f => f(3))[0]),
  attempt(() => [Array.from, x => x].map(f => f(3))[1]),
  attempt(() => pArrayfromnumber(Array.from, { n: 0 })),
  attempt(() => pArrayfromnumber(() => 5, { n: 0 })),
);
function pArrayfromobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from object",
  attempt(() => [Array.from].map(f => f({ x: 1 }))[0]),
  attempt(() => [Array.from, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pArrayfromobject(Array.from, { n: 0 })),
  attempt(() => pArrayfromobject(() => 5, { n: 0 })),
);
function pArrayfromlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from list",
  attempt(() => [Array.from].map(f => f([1, 2]))[0]),
  attempt(() => [Array.from, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pArrayfromlist(Array.from, { n: 0 })),
  attempt(() => pArrayfromlist(() => 5, { n: 0 })),
);
function pArrayfromempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from empty",
  attempt(() => [Array.from].map(f => f(null))[0]),
  attempt(() => [Array.from, x => x].map(f => f(null))[1]),
  attempt(() => pArrayfromempty(Array.from, { n: 0 })),
  attempt(() => pArrayfromempty(() => 5, { n: 0 })),
);
function pArrayfromodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from odd",
  attempt(
    () =>
      [Array.from].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Array.from, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pArrayfromodd(Array.from, { n: 0 })),
  attempt(() => pArrayfromodd(() => 5, { n: 0 })),
);
function pArrayfromtwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.from two",
  attempt(() => [Array.from].map(f => f("b", 16))[0]),
  attempt(() => [Array.from, x => x].map(f => f("b", 16))[1]),
  attempt(() => pArrayfromtwo(Array.from, { n: 0 })),
  attempt(() => pArrayfromtwo(() => 5, { n: 0 })),
);
changing = false;
function pArrayisArraynone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray none",
  attempt(() => [Array.isArray].map(f => f())[0]),
  attempt(() => [Array.isArray, x => x].map(f => f())[1]),
  attempt(() => pArrayisArraynone(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArraynone(() => 5, { n: 0 })),
);
function pArrayisArraytext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray text",
  attempt(() => [Array.isArray].map(f => f("a"))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f("a"))[1]),
  attempt(() => pArrayisArraytext(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArraytext(() => 5, { n: 0 })),
);
function pArrayisArraynumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray number",
  attempt(() => [Array.isArray].map(f => f(3))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f(3))[1]),
  attempt(() => pArrayisArraynumber(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArraynumber(() => 5, { n: 0 })),
);
function pArrayisArrayobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray object",
  attempt(() => [Array.isArray].map(f => f({ x: 1 }))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pArrayisArrayobject(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArrayobject(() => 5, { n: 0 })),
);
function pArrayisArraylist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray list",
  attempt(() => [Array.isArray].map(f => f([1, 2]))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pArrayisArraylist(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArraylist(() => 5, { n: 0 })),
);
function pArrayisArrayempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray empty",
  attempt(() => [Array.isArray].map(f => f(null))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f(null))[1]),
  attempt(() => pArrayisArrayempty(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArrayempty(() => 5, { n: 0 })),
);
function pArrayisArrayodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray odd",
  attempt(
    () =>
      [Array.isArray].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Array.isArray, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pArrayisArrayodd(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArrayodd(() => 5, { n: 0 })),
);
function pArrayisArraytwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Array.isArray two",
  attempt(() => [Array.isArray].map(f => f("b", 16))[0]),
  attempt(() => [Array.isArray, x => x].map(f => f("b", 16))[1]),
  attempt(() => pArrayisArraytwo(Array.isArray, { n: 0 })),
  attempt(() => pArrayisArraytwo(() => 5, { n: 0 })),
);
changing = false;
function pStringfromCharCodenone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode none",
  attempt(() => [String.fromCharCode].map(f => f())[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f())[1]),
  attempt(() => pStringfromCharCodenone(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodenone(() => 5, { n: 0 })),
);
function pStringfromCharCodetext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode text",
  attempt(() => [String.fromCharCode].map(f => f("a"))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f("a"))[1]),
  attempt(() => pStringfromCharCodetext(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodetext(() => 5, { n: 0 })),
);
function pStringfromCharCodenumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode number",
  attempt(() => [String.fromCharCode].map(f => f(3))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f(3))[1]),
  attempt(() => pStringfromCharCodenumber(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodenumber(() => 5, { n: 0 })),
);
function pStringfromCharCodeobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode object",
  attempt(() => [String.fromCharCode].map(f => f({ x: 1 }))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pStringfromCharCodeobject(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodeobject(() => 5, { n: 0 })),
);
function pStringfromCharCodelist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode list",
  attempt(() => [String.fromCharCode].map(f => f([1, 2]))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pStringfromCharCodelist(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodelist(() => 5, { n: 0 })),
);
function pStringfromCharCodeempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode empty",
  attempt(() => [String.fromCharCode].map(f => f(null))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f(null))[1]),
  attempt(() => pStringfromCharCodeempty(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodeempty(() => 5, { n: 0 })),
);
function pStringfromCharCodeodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode odd",
  attempt(
    () =>
      [String.fromCharCode].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [String.fromCharCode, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pStringfromCharCodeodd(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodeodd(() => 5, { n: 0 })),
);
function pStringfromCharCodetwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "String.fromCharCode two",
  attempt(() => [String.fromCharCode].map(f => f("b", 16))[0]),
  attempt(() => [String.fromCharCode, x => x].map(f => f("b", 16))[1]),
  attempt(() => pStringfromCharCodetwo(String.fromCharCode, { n: 0 })),
  attempt(() => pStringfromCharCodetwo(() => 5, { n: 0 })),
);
changing = false;
function pSymbolfornone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for none",
  attempt(() => [Symbol.for].map(f => f())[0]),
  attempt(() => [Symbol.for, x => x].map(f => f())[1]),
  attempt(() => pSymbolfornone(Symbol.for, { n: 0 })),
  attempt(() => pSymbolfornone(() => 5, { n: 0 })),
);
function pSymbolfortext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for text",
  attempt(() => [Symbol.for].map(f => f("a"))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f("a"))[1]),
  attempt(() => pSymbolfortext(Symbol.for, { n: 0 })),
  attempt(() => pSymbolfortext(() => 5, { n: 0 })),
);
function pSymbolfornumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for number",
  attempt(() => [Symbol.for].map(f => f(3))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f(3))[1]),
  attempt(() => pSymbolfornumber(Symbol.for, { n: 0 })),
  attempt(() => pSymbolfornumber(() => 5, { n: 0 })),
);
function pSymbolforobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for object",
  attempt(() => [Symbol.for].map(f => f({ x: 1 }))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pSymbolforobject(Symbol.for, { n: 0 })),
  attempt(() => pSymbolforobject(() => 5, { n: 0 })),
);
function pSymbolforlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for list",
  attempt(() => [Symbol.for].map(f => f([1, 2]))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pSymbolforlist(Symbol.for, { n: 0 })),
  attempt(() => pSymbolforlist(() => 5, { n: 0 })),
);
function pSymbolforempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for empty",
  attempt(() => [Symbol.for].map(f => f(null))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f(null))[1]),
  attempt(() => pSymbolforempty(Symbol.for, { n: 0 })),
  attempt(() => pSymbolforempty(() => 5, { n: 0 })),
);
function pSymbolforodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for odd",
  attempt(
    () =>
      [Symbol.for].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [Symbol.for, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pSymbolforodd(Symbol.for, { n: 0 })),
  attempt(() => pSymbolforodd(() => 5, { n: 0 })),
);
function pSymbolfortwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "Symbol.for two",
  attempt(() => [Symbol.for].map(f => f("b", 16))[0]),
  attempt(() => [Symbol.for, x => x].map(f => f("b", 16))[1]),
  attempt(() => pSymbolfortwo(Symbol.for, { n: 0 })),
  attempt(() => pSymbolfortwo(() => 5, { n: 0 })),
);
changing = false;
function pencodeURIComponentnone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent none",
  attempt(() => [encodeURIComponent].map(f => f())[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f())[1]),
  attempt(() => pencodeURIComponentnone(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentnone(() => 5, { n: 0 })),
);
function pencodeURIComponenttext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent text",
  attempt(() => [encodeURIComponent].map(f => f("a"))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f("a"))[1]),
  attempt(() => pencodeURIComponenttext(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponenttext(() => 5, { n: 0 })),
);
function pencodeURIComponentnumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent number",
  attempt(() => [encodeURIComponent].map(f => f(3))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f(3))[1]),
  attempt(() => pencodeURIComponentnumber(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentnumber(() => 5, { n: 0 })),
);
function pencodeURIComponentobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent object",
  attempt(() => [encodeURIComponent].map(f => f({ x: 1 }))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pencodeURIComponentobject(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentobject(() => 5, { n: 0 })),
);
function pencodeURIComponentlist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent list",
  attempt(() => [encodeURIComponent].map(f => f([1, 2]))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pencodeURIComponentlist(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentlist(() => 5, { n: 0 })),
);
function pencodeURIComponentempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent empty",
  attempt(() => [encodeURIComponent].map(f => f(null))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f(null))[1]),
  attempt(() => pencodeURIComponentempty(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentempty(() => 5, { n: 0 })),
);
function pencodeURIComponentodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent odd",
  attempt(
    () =>
      [encodeURIComponent].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [encodeURIComponent, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pencodeURIComponentodd(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponentodd(() => 5, { n: 0 })),
);
function pencodeURIComponenttwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "encodeURIComponent two",
  attempt(() => [encodeURIComponent].map(f => f("b", 16))[0]),
  attempt(() => [encodeURIComponent, x => x].map(f => f("b", 16))[1]),
  attempt(() => pencodeURIComponenttwo(encodeURIComponent, { n: 0 })),
  attempt(() => pencodeURIComponenttwo(() => 5, { n: 0 })),
);
changing = false;
function pstructuredClonenone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone none",
  attempt(() => [structuredClone].map(f => f())[0]),
  attempt(() => [structuredClone, x => x].map(f => f())[1]),
  attempt(() => pstructuredClonenone(structuredClone, { n: 0 })),
  attempt(() => pstructuredClonenone(() => 5, { n: 0 })),
);
function pstructuredClonetext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone text",
  attempt(() => [structuredClone].map(f => f("a"))[0]),
  attempt(() => [structuredClone, x => x].map(f => f("a"))[1]),
  attempt(() => pstructuredClonetext(structuredClone, { n: 0 })),
  attempt(() => pstructuredClonetext(() => 5, { n: 0 })),
);
function pstructuredClonenumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone number",
  attempt(() => [structuredClone].map(f => f(3))[0]),
  attempt(() => [structuredClone, x => x].map(f => f(3))[1]),
  attempt(() => pstructuredClonenumber(structuredClone, { n: 0 })),
  attempt(() => pstructuredClonenumber(() => 5, { n: 0 })),
);
function pstructuredCloneobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone object",
  attempt(() => [structuredClone].map(f => f({ x: 1 }))[0]),
  attempt(() => [structuredClone, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pstructuredCloneobject(structuredClone, { n: 0 })),
  attempt(() => pstructuredCloneobject(() => 5, { n: 0 })),
);
function pstructuredClonelist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone list",
  attempt(() => [structuredClone].map(f => f([1, 2]))[0]),
  attempt(() => [structuredClone, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pstructuredClonelist(structuredClone, { n: 0 })),
  attempt(() => pstructuredClonelist(() => 5, { n: 0 })),
);
function pstructuredCloneempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone empty",
  attempt(() => [structuredClone].map(f => f(null))[0]),
  attempt(() => [structuredClone, x => x].map(f => f(null))[1]),
  attempt(() => pstructuredCloneempty(structuredClone, { n: 0 })),
  attempt(() => pstructuredCloneempty(() => 5, { n: 0 })),
);
function pstructuredCloneodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone odd",
  attempt(
    () =>
      [structuredClone].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [structuredClone, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pstructuredCloneodd(structuredClone, { n: 0 })),
  attempt(() => pstructuredCloneodd(() => 5, { n: 0 })),
);
function pstructuredClonetwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "structuredClone two",
  attempt(() => [structuredClone].map(f => f("b", 16))[0]),
  attempt(() => [structuredClone, x => x].map(f => f("b", 16))[1]),
  attempt(() => pstructuredClonetwo(structuredClone, { n: 0 })),
  attempt(() => pstructuredClonetwo(() => 5, { n: 0 })),
);
changing = false;
function pqueueMicrotasknone(f, o) {
  o.n = 1;
  const r = f();
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask none",
  attempt(() => [queueMicrotask].map(f => f())[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f())[1]),
  attempt(() => pqueueMicrotasknone(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotasknone(() => 5, { n: 0 })),
);
function pqueueMicrotasktext(f, o) {
  o.n = 1;
  const r = f("a");
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask text",
  attempt(() => [queueMicrotask].map(f => f("a"))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f("a"))[1]),
  attempt(() => pqueueMicrotasktext(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotasktext(() => 5, { n: 0 })),
);
function pqueueMicrotasknumber(f, o) {
  o.n = 1;
  const r = f(3);
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask number",
  attempt(() => [queueMicrotask].map(f => f(3))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f(3))[1]),
  attempt(() => pqueueMicrotasknumber(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotasknumber(() => 5, { n: 0 })),
);
function pqueueMicrotaskobject(f, o) {
  o.n = 1;
  const r = f({ x: 1 });
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask object",
  attempt(() => [queueMicrotask].map(f => f({ x: 1 }))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f({ x: 1 }))[1]),
  attempt(() => pqueueMicrotaskobject(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotaskobject(() => 5, { n: 0 })),
);
function pqueueMicrotasklist(f, o) {
  o.n = 1;
  const r = f([1, 2]);
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask list",
  attempt(() => [queueMicrotask].map(f => f([1, 2]))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f([1, 2]))[1]),
  attempt(() => pqueueMicrotasklist(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotasklist(() => 5, { n: 0 })),
);
function pqueueMicrotaskempty(f, o) {
  o.n = 1;
  const r = f(null);
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask empty",
  attempt(() => [queueMicrotask].map(f => f(null))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f(null))[1]),
  attempt(() => pqueueMicrotaskempty(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotaskempty(() => 5, { n: 0 })),
);
function pqueueMicrotaskodd(f, o) {
  o.n = 1;
  const r = f({
    valueOf() {
      seen.push("v");
      return 2;
    },
    toString() {
      seen.push("s");
      return "t";
    },
  });
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask odd",
  attempt(
    () =>
      [queueMicrotask].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[0],
  ),
  attempt(
    () =>
      [queueMicrotask, x => x].map(f =>
        f({
          valueOf() {
            seen.push("v");
            return 2;
          },
          toString() {
            seen.push("s");
            return "t";
          },
        }),
      )[1],
  ),
  attempt(() => pqueueMicrotaskodd(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotaskodd(() => 5, { n: 0 })),
);
function pqueueMicrotasktwo(f, o) {
  o.n = 1;
  const r = f("b", 16);
  return changing ? o.n : [r, o.n];
}
out.push(
  "queueMicrotask two",
  attempt(() => [queueMicrotask].map(f => f("b", 16))[0]),
  attempt(() => [queueMicrotask, x => x].map(f => f("b", 16))[1]),
  attempt(() => pqueueMicrotasktwo(queueMicrotask, { n: 0 })),
  attempt(() => pqueueMicrotasktwo(() => 5, { n: 0 })),
);
console.log(out.join("|"));
console.log(seen.join());
