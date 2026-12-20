// Objects of two literals arrive at functions that read them only as `o[KEY]`, under symbols that constants of the file hold, and what arrives may be undefined or null too.
// Off those two the read throws. Off the objects it is one operation on the slot, which gives undefined for the literal without the key: no read looks its key up by name, and no guess is made for it.
// Where the reads are `o.name`, the literal that has the names is still told by its shape first: the one operation comes last, where a read would stay a read by name.
// STATISTIC: AccessesUnknown = 0
// STATISTIC: AccessesProven >= 19
// STATISTIC: SpeculationsEmitted >= 8
const NAME = Symbol.for("aot.test:name");
const SCHEMA = Symbol.for("aot.test:schema");
const ALIAS = Symbol("alias");

type Keyed = Record<PropertyKey, unknown>;
const underSymbols = (i: number): Keyed => {
  const made: Keyed = { [NAME]: `t${i}`, [SCHEMA]: i % 2 ? "public" : undefined };
  if (i % 3 === 0) made[ALIAS] = true;
  if (i % 4 === 0) made.extra = i;
  return made;
};
const underNames = (i: number): Keyed => {
  const made: Keyed = { name: `t${i}`, schema: i % 2 ? "public" : undefined };
  if (i % 3 === 0) made.isAlias = true;
  if (i % 4 === 0) made.extra = i;
  return made;
};

const quoted = (text: unknown) => `"${text}"`;
function bySymbols(o: Keyed): string {
  const schema = o[SCHEMA];
  return schema === undefined || o[ALIAS] ? quoted(o[NAME]) : `${quoted(schema)}.${quoted(o[NAME])}`;
}
function byNames(o: Keyed): string {
  const schema = o.schema;
  return schema === undefined || o.isAlias ? quoted(o.name) : `${quoted(schema)}.${quoted(o.name)}`;
}
function each(list: Keyed[], read: (o: Keyed) => string) {
  let all = "";
  for (let i = 0; i < list.length; i++) all += read(list[i]) + " ";
  return all;
}

const symbols: Keyed[] = [];
const names: Keyed[] = [];
for (let i = 0; i < 12; i++) {
  symbols.push(underSymbols(i));
  names.push(underNames(i));
}
console.log(each(symbols, bySymbols));
console.log(each(names, byNames));
// Each function is handed the objects of the other literal too: it finds nothing of its own there.
console.log(each(names, bySymbols));
console.log(each(symbols, byNames));
// Past the end of a list there is nothing, and a list may hold null: off both the read throws what a read by name throws.
symbols.push(null as unknown as Keyed);
names.push(null as unknown as Keyed);
for (let i = 12; i < 14; i++) {
  try {
    bySymbols(symbols[i]);
  } catch (error) {
    console.log(String(error));
  }
  try {
    byNames(names[i]);
  } catch (error) {
    console.log(String(error));
  }
}
