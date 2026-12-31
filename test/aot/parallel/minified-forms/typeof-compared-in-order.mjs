// What minifiers print for `typeof x === "undefined"`.
const kinds = [undefined, null, 0, 1.5, "", "text", true, false, 10n, Symbol("s"), {}, [], () => {}, /a/, new Date(0), Object(1n)];
const undeclared = () => [typeof madeUp > "u", typeof madeUp < "u", "u" < typeof madeUp, "u" > typeof madeUp, typeof madeUp >= "u", typeof madeUp <= "u"];
const isAbsent = x => typeof x > "u";
const isThere = x => typeof x < "u";
const isAbsentTurned = x => "u" < typeof x;
const isThereTurned = x => "u" >= typeof x;
const pick = (x, y) => (typeof x < "u" && x) || y;
const orders = [x => typeof x < "n", x => typeof x <= "number", x => typeof x > "object", x => typeof x >= "string", x => typeof x < "b", x => typeof x > "z", x => typeof x < typeof isAbsent];
for (const x of kinds) console.log(String(isAbsent(x)), isThere(x), isAbsentTurned(x), isThereTurned(x), String(pick(x, "other")), orders.map(f => +f(x)).join(""));
console.log(undeclared().join());
let calls = 0;
const called = () => (calls++, undefined);
console.log(typeof called() > "u", typeof (calls++, 1) < "u", calls, [typeof globalThis < "u" && "global", typeof window < "u" && window]);
