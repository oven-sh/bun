// bun names-in-use.js <way>
// A lent string names a mark, a measure, the type of an event or a property. A name is a string of the engine's own,
// which the process has one of for all threads, with characters of its own. So what was named keeps the name and not
// the lent string, which goes back with a collection. Prints how many of the names are still in use then, and how many
// blocks are on loan.
const addon = require(process.env.ADDON);

async function collect() {
  for (let i = 0; i < 100 && addon.countBlocksOnLoan() > 0; i++) {
    Bun.gc(true);
    await new Promise(resolve => setImmediate(resolve));
  }
  return addon.countBlocksOnLoan();
}

const target = new EventTarget();
const named = {};
let heard = 0;
function isHeard(type) {
  const before = heard;
  target.dispatchEvent(new Event(type));
  return heard > before;
}
// How a lent string becomes a name, and which of the texts are names in use.
const ways = {
  mark: [lent => performance.mark(lent), texts => performance.getEntriesByType("mark").map(it => it.name)],
  measure: [lent => performance.measure(lent), texts => performance.getEntriesByType("measure").map(it => it.name)],
  eventType: [lent => target.addEventListener(lent, () => heard++), texts => texts.filter(isHeard)],
  property: [lent => (named[lent] = 1), texts => Object.keys(named)],
};
const [name, namesInUse] = ways[process.argv[2]];

// The text of each lent string, in characters that are not lent.
const texts = [];
function nameWithLentStrings() {
  for (let i = 0; i < 20; i++) {
    const lent = addon.createExternalLatin1String(300);
    texts.push(Buffer.from(lent, "latin1").toString("latin1"));
    name(lent);
  }
}
nameWithLentStrings();
// The engine keeps the last string that it has made the name of a property of, until it is asked for the name of
// another string. A built-in function asks for the name of its key however the code that calls it is compiled.
Object.getOwnPropertyDescriptor({}, Buffer.from("not lent").toString("latin1"));

const onLoan = await collect();
const inUse = namesInUse(texts);
console.log(JSON.stringify({ inUse: texts.filter(text => inUse.includes(text)).length, onLoan }));
