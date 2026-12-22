// A function that reads only how many arguments it has is handed a long list that stays where it is. Nothing that looks at its frame while it runs may take the caller's stack for its arguments.
const list = new Array(5000).fill(0);
const unknown = JSON.parse("[" + "1,".repeat(4999) + "1]");
const lists = [list, unknown, new Array(100), list.map(() => 1.5)];
const agrees = (seen, count) => seen === null || seen === undefined || seen.length === count;
const inside = { gc: () => Bun.gc(true), trace: () => new Error("trace").stack, nothing: () => {} };

function asksItself() {
  const count = arguments.length;
  return count + " " + agrees(asksItself.arguments, count);
}
function asksFromWithin() {
  const count = arguments.length;
  return (
    count +
    " " +
    agrees(
      (function () {
        return asksFromWithin.arguments;
      })(),
      count,
    )
  );
}
function asksItsCaller() {
  const count = arguments.length;
  return (
    count +
    " " +
    (function () {
      try {
        return typeof asksItsCaller.caller;
      } catch (error) {
        return error.name;
      }
    })().length
  );
}
function collects() {
  const before = arguments.length;
  inside.gc();
  return before + " " + arguments.length;
}
function traces() {
  const text = inside.trace();
  return arguments.length + " " + text.includes("traces");
}
function throws() {
  if (arguments.length) throw new RangeError("with " + arguments.length);
}
function catches() {
  try {
    throws.apply(null, list);
  } catch (error) {
    return arguments.length + " " + error.message;
  }
}
function passesOn() {
  return counted(arguments.length);
}
function passesOnMuch() {
  return much(arguments.length, 2, 3, 4, 5, 6, 7, 8, 9);
}
function passesList() {
  return much(...[arguments.length, 2, 3, 4, 5, 6, 7, 8, 9]);
}
function again() {
  return arguments.length > 100 ? again.apply(null, list.slice(0, 90)) + arguments.length : arguments.length;
}
function deep() {
  return arguments.length && deeper(50) + arguments.length;
}
function deeper(n) {
  return n ? deeper(n - 1) : Reflect.apply(counted, null, unknown);
}
function keeps() {
  return () => arguments.length;
}
function spreads() {
  return counted(...list, arguments.length);
}
function calls() {
  let sum = 0;
  for (let turn = 0; turn < arguments.length; turn += 500) sum += counted.call(null, turn);
  return sum;
}
function tries() {
  try {
    return arguments.length;
  } finally {
    inside.gc();
  }
}
function evaluates() {
  return eval("arguments.length") + arguments.length;
}
function waits() {
  const count = arguments.length;
  return new Promise(done =>
    setTimeout(() => {
      inside.gc();
      done(count);
    }, 1),
  );
}
async function later() {
  const count = arguments.length;
  await 0;
  inside.gc();
  return count + " " + arguments.length;
}
function* steps() {
  yield arguments.length;
  inside.gc();
  yield arguments.length;
}
function counted() {
  return arguments.length;
}
function much(a, b, c, d, e, f, g, h, i) {
  return [a, b, c, d, e, f, g, h, i].join("+");
}
class Counts {
  static count() {
    return arguments.length;
  }
  get count() {
    return function () {
      return arguments.length;
    };
  }
}

const callees = [
  asksItself,
  asksFromWithin,
  collects,
  traces,
  catches,
  passesOn,
  passesOnMuch,
  passesList,
  again,
  deep,
  spreads,
  calls,
  tries,
  evaluates,
  waits,
  later,
  counted,
  Counts.count,
  new Counts().count,
  counted.bind(null),
  new Proxy(counted, {}),
];
(async () => {
  for (const callee of callees) {
    const said = [];
    for (const given of lists) {
      said.push(
        await Reflect.apply(callee, undefined, given),
        await callee.apply(undefined, given),
        await callee(...given),
      );
      inside.gc();
    }
    console.log(said.join(" | "));
  }
  for (const given of lists) {
    console.log(
      Reflect.apply(asksItsCaller, undefined, given).split(" ")[0],
      keeps.apply(null, given)(),
      [...Reflect.apply(steps, null, given)].join(),
    );
    try {
      Reflect.apply(throws, undefined, given);
    } catch (error) {
      console.log(error.message, error.stack.includes("throws"));
    }
  }
  const tagged = function () {
    return counted.apply(this, arguments);
  }.apply(null, list);
  const sorted = [3, 1, 2].sort(function () {
    return counted.apply(null, list) - 5000 + (arguments[0] - arguments[1]);
  });
  console.log(
    tagged,
    sorted.join(),
    [1].map(() => Reflect.apply(counted, 0, list)).join(),
    JSON.stringify({
      toJSON() {
        return Reflect.apply(counted, 0, list);
      },
    }),
  );
})();
