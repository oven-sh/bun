// "%s" and the like in a message of the console, as write_with_formatting in src/jsc/ConsoleObject.rs.

const { tagOf } = require("./printer");

/** What "%d" makes of a number: like parseInt, but within 64 bits. */
function integerOf(number) {
  if (!Number.isFinite(number)) return "NaN";
  let size = Math.abs(number);
  if (size >= 1e21) while (size >= 10) size /= 10;
  else if (size && size < 1e-6) while (size < 1) size *= 10;
  if (size < 1) return "0";
  const digits = size >= 2 ** 63 ? "9223372036854775807" : Math.floor(size).toFixed();
  return number < 0 ? `-${digits}` : digits;
}
const numberOf = x => (typeof x === "symbol" ? NaN : +x);

function substitute(printer, letter, x) {
  if (letter === "s") printer.string(x, tagOf(x, true));
  else if (letter === "d" || letter === "i") {
    const text = integerOf(numberOf(x));
    printer.add(text, text === "NaN" ? 3 : 1);
  } else if (letter === "f") {
    const text = `${numberOf(x)}`;
    printer.add(text, typeof x === "number" && (x | 0) === x ? 1 : text.length);
  } else if (letter === "j") {
    const text = $prelude.stringify(x) ?? "";
    printer.add(text, text.length);
  } else if (letter !== "c") printer.whole(x);
}

/** Takes values from "next" on, and returns the first that it has left. */
function printFormat(printer, format, values, next) {
  printer.width += Buffer.byteLength(format);
  let from = 0;
  for (let at = 0; next < values.length && (at = format.indexOf("%", at) + 1) && at < format.length; at++) {
    const letter = format[at];
    if (letter === "%") {
      printer.add(format.slice(from, at));
      // Bun does not look at the character that follows.
      from = ++at;
    } else if ("sdifjoOc".includes(letter)) {
      printer.add(format.slice(from, at - 1));
      from = at + 1;
      substitute(printer, letter, values[next++]);
    }
  }
  printer.add(format.slice(from));
  return next;
}

module.exports = { printFormat };
