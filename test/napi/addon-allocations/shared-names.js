// bun shared-names.js <symbol|part>Of<Main|Worker>
// A thread lends strings and makes names of them that the process has one of for all threads: the symbol that
// Symbol.for() registers under a lent string, or a property under a part that is cut out of one. The other thread
// makes the same names of texts that it has made itself, and keeps them. Then the lender lets go of its strings and
// its names. Prints how many names the other thread still reads back, and how many blocks are on loan.
const addon = require(process.env.ADDON);
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const [how, lender] = (isMainThread ? process.argv[2] : workerData).split("Of");
const lends = isMainThread === (lender === "Main");
const length = 4096;
const many = make => Array.from({ length: 20 }, make);
async function collect() {
  for (let i = 0; i < 100 && addon.countBlocksOnLoan() > 0; i++) {
    Bun.gc(true);
    await new Promise(resolve => setImmediate(resolve));
  }
  return addon.countBlocksOnLoan();
}

// The addon fills a block with the alphabet, begun at some letter. So a thread can make the text of a string that
// another thread has lent without getting the string.
const firstLetterOf = text => text.charCodeAt(0) - 97;
const textFrom = letter => Buffer.from(Array.from({ length }, (_, i) => 97 + ((i + letter) % 26))).toString("latin1");
// A Map asks for the hash of its key. That makes the part a flat string, which shares the characters of the text
// that it is cut out of.
function partOf(text) {
  const part = text.slice(1000, 1040);
  new Map().set(part, 0);
  return part;
}
// How a text becomes a name, and the text that the name reads back.
const names = {
  symbol: { make: text => Symbol.for(text), read: symbol => Symbol.keyFor(symbol), textOf: text => text },
  part: {
    make: text => {
      const named = {};
      named[partOf(text)] = 1;
      return named;
    },
    read: named => Object.keys(named)[0],
    textOf: text => text.slice(1000, 1040),
  },
}[how];
// The engine keeps the last string that it has made the name of a property of, until it is asked for the name of
// another string. A built-in function asks for the name of its key however the code that calls it is compiled. A read
// or a store may not: compiled code finds the name of a string in another way.
const nameSomethingElse = () => void Object.getOwnPropertyDescriptor({}, Buffer.from("not lent").toString("latin1"));

const port = isMainThread ? new Worker(__filename, { workerData: process.argv[2] }) : parentPort;
// The main thread prints what the thread that kept the names has counted.
const report = counts => (isMainThread ? console.log(JSON.stringify(counts)) : port.postMessage({ counts }));
if (lends) {
  let lent = many(() => addon.createExternalLatin1String(length));
  let kept = lent.map(names.make);
  port.once("message", async () => {
    // The other thread has made the same names.
    lent = kept = undefined;
    nameSomethingElse();
    port.postMessage({ onLoan: await collect() });
    if (isMainThread) port.once("message", ({ counts }) => report(counts));
  });
  port.postMessage({ letters: lent.map(firstLetterOf) });
} else {
  port.once("message", ({ letters }) => {
    const texts = letters.map(textFrom);
    const kept = texts.map(names.make);
    port.once("message", ({ onLoan }) => {
      const intact = kept.filter((name, index) => names.read(name) === names.textOf(texts[index])).length;
      report({ intact, onLoan });
    });
    port.postMessage("named");
  });
}
