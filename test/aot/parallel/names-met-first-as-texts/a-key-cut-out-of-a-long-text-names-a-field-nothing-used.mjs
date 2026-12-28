// A key that is cut out of a long text names a field that nothing has used. The key is a flat string that shares the characters of the long text, and the question under it is the first to make a name of its text: in the executable no name of the program has a string before something asks for it. The name that the engine has from then on holds characters of its own. For a string the collector counts the characters that the string holds (estimateShallowMemoryUsageOf): for the name, no more than for a string of its text alone. A name that is the key's own string counts a part of the long text, and the executable keeps it, and the long text with it, for as long as the process runs. Only the first question under a name can make its string, so every way to ask has a field and a key of its own.
// Env: K1=fieldReadUnderAKeyOfALongText
// Env: K2=fieldAskedWithInUnderAKeyOfALongText
// Env: K3=fieldDescribedUnderAKeyOfALongText
// Env: K4=fieldAskedWhetherItIsEnumerableUnderAKeyOfALongText
// Env: K5=fieldStoredUnderAKeyOfALongText
// Env: K6=fieldDefinedUnderAKeyOfALongText
// Env: K7=fieldDeletedUnderAKeyOfALongText
// Env: K8=fieldOfALiteralUnderAKeyOfALongText
// Env: K9=fieldMadeFromEntriesUnderAKeyOfALongText
// Env: K10=fieldOfAClassUnderAKeyOfALongText
// Env: K11=aSymbolRegisteredUnderAKeyOfALongText
import { estimateShallowMemoryUsageOf } from "bun:jsc";
const read = { fieldReadUnderAKeyOfALongText: 1 };
const asked = { fieldAskedWithInUnderAKeyOfALongText: 2 };
const described = { fieldDescribedUnderAKeyOfALongText: 3 };
const listed = { fieldAskedWhetherItIsEnumerableUnderAKeyOfALongText: 4 };
const stored = { fieldStoredUnderAKeyOfALongText: 5 };
const defined = { fieldDefinedUnderAKeyOfALongText: 6 };
const deleted = { fieldDeletedUnderAKeyOfALongText: 7 };
const twinOfDeleted = { fieldDeletedUnderAKeyOfALongText: 70 };
const literal = { fieldOfALiteralUnderAKeyOfALongText: 8 };
const fromEntries = { fieldMadeFromEntriesUnderAKeyOfALongText: 9 };
const ofAClass = { fieldOfAClassUnderAKeyOfALongText: 10 };
const length = 1 << 20;
const filler = Buffer.alloc(length, "-").toString("latin1");
// URL.canParse() makes a string flat, and a Map asks for its hash. The Map of an executable alone would copy a short key.
const flat = text => (URL.canParse(text), new Map().set(text, 0), text);
function keyCutOutOfALongText(text) {
  const long = flat(filler + text + filler);
  return flat(long.slice(length, length + text.length));
}
function check(text, ask, nameOf) {
  const key = keyCutOutOfALongText(text);
  const shares = estimateShallowMemoryUsageOf(key) > length / 100;
  const answer = ask(key);
  const name = nameOf();
  const textAlone = Buffer.from(text).toString("latin1");
  console.log(text, shares, String(answer), name === text, estimateShallowMemoryUsageOf(name) <= estimateShallowMemoryUsageOf(textAlone));
}
check(process.env.K1, key => read[key], () => Object.keys(read)[0]);
check(process.env.K2, key => key in asked, () => Object.keys(asked)[0]);
check(process.env.K3, key => Object.getOwnPropertyDescriptor(described, key).value, () => Object.keys(described)[0]);
check(process.env.K4, key => listed.propertyIsEnumerable(key), () => Object.keys(listed)[0]);
check(process.env.K5, key => { stored[key] = 50; return stored[key]; }, () => Object.keys(stored)[0]);
check(process.env.K6, key => Object.defineProperty(defined, key, { value: 60 })[key], () => Object.keys(defined)[0]);
check(process.env.K7, key => delete deleted[key], () => Object.keys(twinOfDeleted)[0]);
check(process.env.K8, key => ({ [key]: 80 })[key], () => Object.keys(literal)[0]);
check(process.env.K9, key => Object.fromEntries([[key, 90]])[key], () => Object.keys(fromEntries)[0]);
check(process.env.K10, key => new (class { [key] = 100; })()[key], () => Object.keys(ofAClass)[0]);
check(process.env.K11, key => Symbol.keyFor(Symbol.for(key)) === key, () => Symbol.for("aSymbolRegisteredUnderAKeyOfALongText").description);
