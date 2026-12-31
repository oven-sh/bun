// A store under a computed key hands its value to a setter that a descriptor has added to a record. Each case has a layout of its own.
const list = [{ n: 1 }, { n: 2 }], underJoinedName = { a: 0 };
Object.defineProperties(underJoinedName, { ky: { set(elements) { delete elements[0]; } } });
underJoinedName["k" + JSON.parse('"y"')] = list;
console.log(list[0]?.n);

const underOneOfTwoNames = { b: 0 };
Object.defineProperties(underOneOfTwoNames, Object.getOwnPropertyDescriptors({ set onload(handler) { handler("loaded"); } }));
let event = "onerror";
event = "onload";
underOneOfTwoNames[event] = text => console.log(text);

const symbol = Symbol(), row = { m: 1 }, underSymbol = { c: 0 };
Object.defineProperty(underSymbol, symbol, { set(stored) { stored.m = "late"; } });
underSymbol[[Symbol(), symbol][process.argv.length > 9 ? 0 : 1]] = row;
console.log(row.m);
