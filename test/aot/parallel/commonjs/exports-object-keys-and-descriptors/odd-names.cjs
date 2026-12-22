exports.b = 1;
exports[1] = "index one";
exports.a = 2;
exports[0] = "index zero";
exports["2"] = "index two as text";
exports[4294967294] = "largest index";
exports[4294967295] = "past the largest index";
exports["-1"] = "not an index";
exports["-0"] = "negative zero as text";
exports["01"] = "leading zero";
exports["1.5"] = "number text";
exports[2.5] = "number key";
exports["1e21"] = "exponent";
exports.NaN = "NaN";
exports.Infinity = "Infinity";
exports.__proto__ = { inherited: true };
exports["constructor"] = "own constructor";
exports.toString = function toString() {
  return "own toString";
};
exports.valueOf = "own valueOf";
exports.toLocaleString = 0;
exports.isPrototypeOf = false;
exports.propertyIsEnumerable = null;
exports.__defineGetter__ = "own __defineGetter__";
exports.__lookupSetter__ = "own __lookupSetter__";
exports.length = 7;
exports.prototype = "own prototype";
exports.name = "own name";
exports.call = "own call";
exports.apply = "own apply";
exports.bind = "own bind";
exports.lastIndex = -1;
exports.then = undefined;
exports.toJSON = "not a function";
exports.default = "default";
exports.class = "class";
exports.new = "new";
exports.null = null;
exports.undefined = undefined;
exports.exports = "exports";
exports.module = "module";
exports.__esModule = "stored, not defined";
exports[Symbol.for("key")] = "symbol";
exports[Symbol.toStringTag] = "Tagged";
exports[Symbol.iterator] = "not a function";
exports[""] = "empty";
exports["with space"] = "space";
exports["with.dot"] = "dot";
exports['"quoted"'] = "quotes";
exports.ascii = "escape in the text";
exports.é = "Latin-1";
exports["é"] = "combining accent";
exports.ключ = "Cyrillic";
exports["键"] = "CJK";
exports["😀"] = "outside the basic plane";
exports.aNameThatIsLongerThanAnyNameAProgrammerWouldWriteByHandAndLongerThanSixtyFourCharacters = "long";
exports.hasOwnProperty = undefined;
Object.defineProperty(exports, 3, { value: "defined index", enumerable: true });
exports[3] = "ignored in sloppy code";
Object.defineProperty(exports, "5", {
  enumerable: true,
  configurable: true,
  get() {
    return "index getter";
  },
});
Object.defineProperty(exports, "3.5", { value: "defined number text", enumerable: true });
Object.defineProperty(exports, Symbol.for("defined"), { value: "defined symbol" });
Object.defineProperty(exports, "__proto__", {
  value: "own __proto__",
  writable: true,
  enumerable: true,
  configurable: true,
});
Object.defineProperty(exports, "", { enumerable: false });
Object.defineProperty(exports, "length", { writable: false });
exports.length = "ignored in sloppy code";
