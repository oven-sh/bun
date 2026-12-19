// A BigInt has a string of words, as static_tier/bigint.h describes. The engine does huge numbers, and words the errors.

const bigint = words => (words === "\0\0\0\0\0\0\0\0" ? $box("zero", words) : $box("bigint", words));
const bigintOfHex = digits => bigint($c_big_parse(digits, 16) ?? $c_sys_trap("this BigInt"));
const bigintOfInteger = x => bigint($c_big_of_number(x));
/** For the build. */
function wordsOfBigInt(x) {
  let bits = 64;
  while (BigInt.asIntN(bits, x) !== x) bits += 64;
  const digits = BigInt.asUintN(bits, x)
    .toString(16)
    .padStart(bits / 4, "0");
  return Array.from({ length: bits / 8 }, (_, n) =>
    String.fromCharCode(parseInt(digits.substr(-2 - 2 * n, 2), 16)),
  ).join("");
}
function textOfBigInt(x, radix) {
  "use shared";
  return $c_big_text(x.$$value, radix) ?? ask("this method of a primitive", x, "toString", radix);
}
const textOfPrimitive = x => (typeof x === "bigint" ? textOfBigInt(x, 10) : `${x}`);
function orderOfBigInt(a, b) {
  if (typeof b === "bigint") return $c_big_compare(a.$$value, b.$$value);
  const [x, whole] = [+b, Math.floor(+b)];
  return x - x === 0 ? $c_big_compare(a.$$value, $c_big_of_number(whole)) || whole - x : -x;
}
function compareBigInts(op, a, b) {
  if (typeof a === "string" || typeof b === "string") return ask("arithmetic on a BigInt", op, a, b) === "true";
  const order = typeof a === "bigint" ? orderOfBigInt(a, b) : typeof b === "bigint" ? -orderOfBigInt(b, a) : NaN;
  return op === "lt"
    ? order < 0
    : op === "le"
      ? order <= 0
      : op === "gt"
        ? order > 0
        : op === "ge"
          ? order >= 0
          : order === 0;
}
function askArithmetic(op, a, b) {
  "use rare";
  "use shared";
  return bigintOfHex(ask("arithmetic on a BigInt", op, a, b));
}
const bigintOperators = {};
/** An operator, for operands that may be BigInts. A unary one has a number as its second operand. */
function bigintOperator(op, unary) {
  const compares = op in { lt: 0, le: 0, gt: 0, ge: 0 };
  const code = op === ">>>" ? 0 : (op === "**" ? "p" : op).charCodeAt(0);
  const hint = op === "+" ? "default" : op === "tostring" ? "string" : "number";
  return (left, right) => {
    // These convert both operands before they refuse a symbol.
    const a = op === "+" || compares ? toPrimitiveOrSymbol(left, hint) : toPrimitive(left, hint);
    const b = op === "tostring" || op === "tonumber" ? undefined : toPrimitiveOrSymbol(right, hint);
    if (typeof a === "symbol" || typeof b === "symbol")
      return throwTypeError(
        op === "+" && (typeof a === "string" || typeof b === "string")
          ? "Cannot convert a symbol to a string"
          : "Cannot convert a symbol to a number",
      );
    if (op === "tostring") return textOfPrimitive(a);
    if (op === "tonumber")
      return typeof a !== "bigint"
        ? +a
        : unary
          ? a
          : throwTypeError("Conversion from 'BigInt' to 'number' is not allowed.");

    if (typeof a !== "bigint" && typeof b !== "bigint") return $operator(a, b, op);
    if (op === "+" && (typeof a === "string" || typeof b === "string")) return textOfPrimitive(a) + textOfPrimitive(b);
    if (compares) return compareBigInts(op, a, b);
    const other = unary && typeof b === "number" ? bigintOfInteger(b) : b;
    if (typeof a !== "bigint" || typeof other !== "bigint" || op === ">>>")
      return (askArithmetic(op, a, other), badReceiver());
    const words = $c_big_operate(code, a.$$value, other.$$value);
    return typeof words === "string" ? bigint(words) : askArithmetic(op, a, other);
  };
}
function numbersFirst(op, unary) {
  const general = bigintOperator(op, unary);
  const slowly = (a, b) => {
    "use rare";
    return general(a, b);
  };
  return (a, b) => {
    "use inline";
    if (op === "tonumber") return typeof a === "number" ? a : slowly(a);
    return typeof a === "number" && typeof b === "number" ? $operator(a, b, op) : slowly(a, b);
  };
}
function convertToBigInt(x) {
  "use shared";
  if (typeof x === "boolean" || Number.isInteger(x)) return bigintOfInteger(+x);
  const text = textOnly(x);
  const prefix = text.charCodeAt(0) === 48 && text.charCodeAt(2) !== 45 ? text.charCodeAt(1) | 32 : 0;
  const radix = prefix === 120 ? 16 : prefix === 111 ? 8 : prefix === 98 ? 2 : 10;
  const words = $c_big_parse($c_str_slice(text, radix === 10 ? 0 : 2, text.length), radix);
  return words === undefined ? bigintOfHex(ask("converting to a BigInt", x)) : bigint(words);
}
function toBigInt(given) {
  const x = toPrimitive(given, "number");
  if (typeof x === "number") throwTypeError("Invalid argument type in ToBigInt operation");
  return typeof x === "bigint" ? x : convertToBigInt(x);
}
__native(BigInt, function (given) {
  "use call";
  const x = toPrimitive(given, "number");
  return typeof x === "bigint" ? x : convertToBigInt(x);
});
implement(BigInt.prototype, {
  toString(radix) {
    return textOfBigInt(this, radix === undefined ? 10 : indexOf(radix));
  },
  valueOf() {
    return this;
  },
});
/** The caller has checked the position. */
function readBigInt(bytes, at, isBig, isSigned) {
  const copy = new Uint8Array(8);
  for (let i = 0; i < 8; i++) copy[i] = bytes[isBig ? at + 7 - i : at + i];
  const words = $c_bytes_text(copy, 0, 8, 0);
  return bigint($c_big_truncate(words, 64, +isSigned) ?? words);
}
function writeBigInt(bytes, at, isBig, x) {
  for (let i = 0; i < 8; i++) bytes[isBig ? at + 7 - i : at + i] = $c_str_code(x.$$value, i);
}
for (const kind of ["Int", "Uint"]) {
  const [name, isSigned] = [`as${kind}N`, kind === "Int"];
  __native(BigInt[name], (width, given) => {
    const bits = +width;
    if (bits <= -1) askArithmetic(name, bits, 0);
    const x = toBigInt(given);
    const words = $c_big_truncate(x.$$value, indexOf(bits), +isSigned);
    return words === undefined ? askArithmetic(name, bits, x) : bigint(words);
  });
  implement(DataView.prototype, {
    [`getBig${kind}64`](position, little) {
      return readBigInt(this.$$view, positionIn(this.$$view, position, 8), !little, isSigned);
    },
    [`setBig${kind}64`](position, given, little) {
      const offset = +position;
      if (offset <= -1 || offset > Number.MAX_SAFE_INTEGER) throwOutOfView(this.$$view, offset);
      const x = toBigInt(given);
      writeBigInt(this.$$view, positionIn(this.$$view, offset, 8), !little, x);
    },
  });
}
