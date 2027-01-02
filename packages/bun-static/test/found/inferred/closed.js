// Each case has to leave the program closed.
const early = { unread: "early", other: 0 };
class Sealed {}
class Caller {
  constructor(callback) {
    this.callback = callback;
  }
}
class Eager extends Caller {
  own = "own";
  constructor(now) {
    const callback = () => this.own;
    if (now) callback();
    super(callback);
    this.own += "!";
  }
}
const built = new Eager(false);
let chain = null;
for (let n = 0; n < 30000; n++) chain = { next: chain };

const zero = process.argv.length - 2;

function copiesValueWithUnreadField(given) {
  const late = { unread: "late" + zero, other: 0 };
  for (const list of [[late], [given]]) console.log(list.splice(-2).length);
}
copiesValueWithUnreadField(early);

// Inference comes back to the store with a wider range each time.
async function storesGrowingLength() {
  const list = [];
  for (let n = 0, turns = 0; ++turns % 3; await 0) list.length = [0, n++][zero];
  console.log(list.length);
}
storesGrowingLength();

let links = zero;
for (let link = chain; link; link = link.next) links++;
console.log(links);

for (const now of [zero, 1])
  try {
    console.log(built.callback(), new Eager(now).callback());
  } catch (error) {
    console.log(error.name);
  }

Object.seal(Sealed);
console.log(delete Sealed.missing, delete Sealed["missing" + zero]);

function skipsNamedGetterInRest() {
  let reads = 0;
  const source = Object.defineProperty({ kept: 1 }, "taken", { get: () => ++reads, enumerable: true });
  const { taken, ...rest } = source;
  console.log(taken, reads, rest.kept);
}
skipsNamedGetterInRest();
