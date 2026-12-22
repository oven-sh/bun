// How long a list may be that is handed to a function that reads none of it, in front of the callers that are running. The exact number is the stack's, so what is printed is only what holds on every stack.
const nothing = () => {};
let calls = 0;
const counted = function () {
  calls++;
};
const ways = {
  reflect: list => {
    Reflect.apply(nothing, undefined, list);
  },
  apply: list => {
    nothing.apply(undefined, list);
  },
  counted: list => {
    Reflect.apply(counted, undefined, list);
  },
};
const lists = new Map();
const listOf = length => {
  let list = lists.get(length);
  if (!list) lists.set(length, (list = new Array(length).fill(0)));
  return list;
};
for (let length = 1024; length < 1_200_000; length += 16_384) listOf(length);
const lengths = [...lists.keys()];
const unexpected = [];

// The place in `lengths` of the first list that does not fit.
function firstThatDoesNotFit(way) {
  let low = 0,
    high = lengths.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    let fits = true;
    try {
      way(lists.get(lengths[middle]));
    } catch (error) {
      fits = false;
      if (!(error instanceof RangeError) || error.message !== "Maximum call stack size exceeded.")
        unexpected.push(error.name + " " + error.message);
    }
    if (fits) low = middle + 1;
    else high = middle;
  }
  return low;
}

const below = (depth, way) => (depth ? below(depth - 1, way) + 0 : firstThatDoesNotFit(way));
function* inGenerator(depth, way) {
  return depth ? yield* inGenerator(depth - 1, way) : firstThatDoesNotFit(way);
}
const inAsync = async (depth, way) => (depth ? await inAsync(depth - 1, way) : firstThatDoesNotFit(way));
const finish = generator => {
  for (;;) {
    const { done, value } = generator.next();
    if (done) return value;
  }
};

export async function run(say) {
  for (const [name, way] of Object.entries(ways)) {
    const here = firstThatDoesNotFit(way);
    const deep = below(3000, way);
    say(name, here > 0, here < lengths.length, deep <= here, unexpected.length);
    say(
      name,
      finish(inGenerator(0, way)) <= here + 1,
      finish(inGenerator(1000, way)) < lengths.length,
      (await inAsync(0, way)) <= here + 1,
      (await inAsync(1000, way)) < lengths.length,
    );
    // A list that fits leaves the stack as it was, and so does one that does not.
    for (let turn = 0; turn < 3; turn++) say(name, Math.abs(firstThatDoesNotFit(way) - here) <= 1);
    // Each call uses more of the stack, until the list does not fit any more.
    if (name !== "apply") continue;
    const dive = (n, list) => {
      try {
        way(list);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return n;
      }
      return dive(n + 1, list) + 0;
    };
    const shallow = dive(0, listOf(lengths[Math.max(0, here - 2)])),
      deeper = dive(0, listOf(lengths[Math.max(0, here - 3)]));
    say(name, shallow >= 0, deeper > shallow);
  }
  // The callee that is called is called once, and none is called with a list that does not fit.
  calls = 0;
  try {
    ways.counted(listOf(lengths[0]));
    ways.counted(listOf(lengths.at(-1)));
  } catch (error) {
    say(error.name, calls);
  }
  say(unexpected.join());
}
