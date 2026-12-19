// A decorator in front of a class stands outside the strict code of the class: in sloppy code `package` and `static` are names there.
var log = [];
function mark(label) { return function (value) { log.push(label + " " + typeof value); return value; }; }
var package = mark, static = { mark };
var First = @package("by a call") class {};
var Second = @static.mark("by a member") class {};
var Third = @(package("in parentheses")) class {};
console.log(typeof First, typeof Second, typeof Third, log.join(", "));
