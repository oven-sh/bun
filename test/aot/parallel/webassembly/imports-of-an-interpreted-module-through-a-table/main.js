// A module in the image calls, through its table and through a reference, a function of JavaScript that an interpreted module imports: each way that compiled code makes such a call, with one argument, with six and with ten, with a memory of its own to come back to and without one.
// The optimizing tier takes the functions that make no tail call and no call through a reference, nine of the first module and both of the second: the calls through
// the table of callThrough and sixThrough are its own. The baseline tier has the seven others: the tail calls through the table, and every call through a reference.
// STATISTIC: WasmOptimizedCopies = 11
// STATISTIC: WasmBaselineCopies = 19
// STATISTIC: WasmOptimizedCheckingCopies = 0
// STATISTIC: WasmBaselineCheckingCopies = 12
// COUNTER in every build: WasmInstancesUsingImageCode = 2
// COUNTER in every build: WasmInstancesInterpreted = 1
function outcomeOf(run) {
  try {
    return String(run());
  } catch (error) {
    const kind = error instanceof WebAssembly.RuntimeError ? "WebAssembly.RuntimeError" : error.name;
    const hint = error.message.indexOf(" (evaluating");
    return kind + ": " + (hint < 0 ? error.message : error.message.slice(0, hint));
  }
}

// The source is module.wat. The build reads these bytes and compiles them.
const compiled = new WebAssembly.Instance(
  new WebAssembly.Module(
    Buffer.from(
      "0061736d01000000013d0760017f017f60027f7f017f600263007f017f60067f7f7f7f7f7f017f60077f7f7f7f7f7f7f017f600a7f7f7f7f7f7f7f7f7f7f017f600263057f017f03111000010101010202020304050101060606040401700008050301000107a2010c057461626c6501000b63616c6c5468726f75676800010b7461696c5468726f75676800030f626173656c696e655468726f75676800040a7265665468726f75676800050e7461696c5265665468726f7567680007036f776e00000a7369785468726f75676800090a74656e5468726f756768000c0d72656654656e5468726f756768000d117461696c52656654656e5468726f756768000f066f776e54656e000a0913030041000b01000041040b01080041060b010a0ada0310070020002d00000b12002001200011000041e4006c410010006a0b0900200120001300000b110020002001100241e4006c410010006a0b2000200141987846047f41001200052001200011000041e4006c410010006a0b0b110020012000140041e4006c410010006a0b08002001200015000b110020002001100641e4006c410010006a0b22002000200141026c6a200241036c6a200341046c6a200441056c6a200541066c6a0b1c00200020012002200320042005200611030041e4006c410010006a0b3a002000200141026c6a200241036c6a200341046c6a200441056c6a200541066c6a200641076c6a200741086c6a200841096c6a2009410a6c6a0b3900200141006a200141016a200141026a200141036a200141046a200141056a200141066a200141076a200141086a200141096a20001305000b110020002001100b41e4006c410010006a0b4100200141006a200141016a200141026a200141036a200141046a200141056a200141066a200141076a200141086a200141096a2000140541e4006c410010006a0b3800200141006a200141016a200141026a200141036a200141046a200141056a200141066a200141076a200141086a200141096a200015050b110020002001100e41e4006c410010006a0b0b07010041000b0107",
      "hex",
    ),
  ),
).exports;

// The source is without-memory.wat. The build compiles it too. It has no memory, so its calls through the table restore no register of a memory.
const withoutMemory = new WebAssembly.Instance(
  new WebAssembly.Module(
    Buffer.from(
      "0061736d0100000001210460017f017f60067f7f7f7f7f7f017f60027f7f017f60077f7f7f7f7f7f7f017f0303020203040401700003072403057461626c6501000b63616c6c5468726f75676800000a7369785468726f75676800010a25020c002001200011000041016a0b1600200020012002200320042005200611010041016a0b",
      "hex",
    ),
  ),
).exports;

// The source is interpreted.wat. No build can read these bytes, so the interpreter runs the module, and its import of a function of JavaScript has no code of its own.
const key = 118 ^ (process.argv.length > 99 ? 1 : 0);
const bytes = Uint8Array.from(
  [
    118, 23, 5, 27, 119, 118, 118, 118, 119, 104, 117, 22, 119, 9, 119, 9, 22, 112, 9, 9, 9, 9, 9, 9, 119, 9, 22, 124,
    9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 119, 9, 116, 94, 117, 117, 19, 24, 0, 115, 2, 1, 31, 21, 19, 118, 118, 117, 19, 24, 0,
    115, 1, 19, 31, 17, 30, 118, 119, 117, 19, 24, 0, 126, 1, 19, 31, 17, 30, 34, 19, 24, 118, 116, 117, 116, 119, 118,
    115, 117, 119, 118, 119, 113, 94, 114, 115, 2, 1, 31, 21, 19, 118, 118, 115, 1, 19, 31, 17, 30, 118, 119, 126, 1,
    19, 31, 17, 30, 34, 19, 24, 118, 116, 127, 0, 31, 23, 63, 27, 6, 25, 4, 2, 118, 117, 124, 120, 119, 122, 118, 86,
    118, 102, 118, 55, 118, 91, 118, 118, 28, 125, 125, 113, 119, 118, 55, 118, 125, 119, 127,
  ],
  byte => byte ^ key,
);
const seen = [];
let depth = 0;
const twice = n => {
  seen.push(n);
  if (n === 13) throw new RangeError("thrown by the function of JavaScript");
  // Back into compiled code, and through the table again, from inside the import.
  if (n === 5 && depth < 2) {
    depth++;
    try {
      return compiled.callThrough(1, 6) + compiled.tailThrough(1, 7);
    } finally {
      depth--;
    }
  }
  return n * 2;
};
// Six arguments fill the registers that a call has for them.
const weigh = (a, b, c, d, e, f) => {
  seen.push([a, b, c, d, e, f].join("/"));
  if (a === 13) throw new RangeError("thrown by the function of JavaScript");
  return a + 2 * b + 3 * c + 4 * d + 5 * e + 6 * f;
};
// Ten arguments are more than any machine has registers for: the last of them go over the stack.
const weighTen = (...all) => {
  seen.push(all.join("/"));
  if (all[0] === 13) throw new RangeError("thrown by the function of JavaScript");
  return all.reduce((sum, value, index) => sum + (index + 1) * value, 0);
};
const interpreted = new WebAssembly.Instance(new WebAssembly.Module(bytes), { env: { twice, weigh, weighTen } })
  .exports;

// 0, 4 and 6 are functions of the module itself, of one argument, of six and of ten. 3 stays empty, and 8 is outside.
compiled.table.set(1, interpreted.twice);
compiled.table.set(2, interpreted.viaImport);
compiled.table.set(5, interpreted.weigh);
compiled.table.set(7, interpreted.weighTen);
const byIndex = ["callThrough", "tailThrough", "baselineThrough"];
const byReference = ["refThrough", "tailRefThrough"];
for (const name of byIndex) {
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8])
    console.log(
      name,
      index,
      outcomeOf(() => compiled[name](index, 21)),
      outcomeOf(() => compiled[name](index, 5)),
      outcomeOf(() => compiled[name](index, 13)),
      seen.splice(0).join(),
    );
}
for (const index of [0, 1, 3, 4, 5, 6, 7, 8])
  console.log(
    "sixThrough",
    index,
    outcomeOf(() => compiled.sixThrough(1, 2, 3, 4, 5, 6, index)),
    outcomeOf(() => compiled.sixThrough(6, 5, 4, 3, 2, 1, index)),
    outcomeOf(() => compiled.sixThrough(13, 0, 0, 0, 0, 0, index)),
    seen.splice(0).join(),
  );
// A tail call of the baseline tier through the table, to a callee of ten arguments from a caller of two: the frame of the callee is the larger one.
for (const index of [0, 3, 5, 6, 7, 8])
  console.log(
    "tenThrough",
    index,
    outcomeOf(() => compiled.tenThrough(index, 1)),
    outcomeOf(() => compiled.tenThrough(index, -4)),
    outcomeOf(() => compiled.tenThrough(index, 13)),
    seen.splice(0).join(),
  );
const tenReferences = {
  "its own function": compiled.ownTen,
  "the import of the interpreted module": interpreted.weighTen,
  null: null,
};
for (const name of ["refTenThrough", "tailRefTenThrough"]) {
  for (const [what, reference] of Object.entries(tenReferences))
    console.log(
      name,
      what,
      outcomeOf(() => compiled[name](reference, 1)),
      outcomeOf(() => compiled[name](reference, -4)),
      outcomeOf(() => compiled[name](reference, 13)),
      seen.splice(0).join(),
    );
}
// The module without a memory: 0 and 1 are the imports of the interpreted module, 2 stays empty, and 3 is outside.
withoutMemory.table.set(0, interpreted.twice);
withoutMemory.table.set(1, interpreted.weigh);
for (const index of [0, 1, 2, 3]) {
  console.log(
    "without a memory, one argument",
    index,
    outcomeOf(() => withoutMemory.callThrough(index, 21)),
    outcomeOf(() => withoutMemory.callThrough(index, 13)),
    seen.splice(0).join(),
  );
  console.log(
    "without a memory, six arguments",
    index,
    outcomeOf(() => withoutMemory.sixThrough(1, 2, 3, 4, 5, 6, index)),
    outcomeOf(() => withoutMemory.sixThrough(13, 0, 0, 0, 0, 0, index)),
    seen.splice(0).join(),
  );
}
console.log("baselineThrough leaves by its tail call", compiled.baselineThrough(1, -1000));
const references = {
  "its own function": compiled.own,
  "the import of the interpreted module": interpreted.twice,
  "a function of the interpreted module": interpreted.viaImport,
  null: null,
  "a function of JavaScript": twice,
};
for (const name of byReference) {
  for (const [what, reference] of Object.entries(references))
    console.log(
      name,
      what,
      outcomeOf(() => compiled[name](reference, 21)),
      outcomeOf(() => compiled[name](reference, 5)),
      outcomeOf(() => compiled[name](reference, 13)),
      seen.splice(0).join(),
    );
}
let total = 0;
for (let i = 0; i < 20000; i++) {
  if ((i & 15) === 13 || (i & 15) === 5) continue;
  const index = 1 + (i & 1);
  total =
    (total +
      compiled.callThrough(index, i & 15) +
      compiled.tailThrough(index, i & 15) +
      compiled.baselineThrough(index, i & 15) +
      compiled.refThrough(interpreted.twice, i & 15) +
      compiled.tailRefThrough(interpreted.viaImport, i & 15)) |
    0;
  total = (total + compiled.sixThrough(i & 7, 1, 2, 3, 4, 5, 4 + (i & 1))) | 0;
  total =
    (total +
      compiled.tenThrough(6 + (i & 1), i & 7) +
      compiled.refTenThrough(interpreted.weighTen, i & 7) +
      compiled.tailRefTenThrough(i & 2 ? compiled.ownTen : interpreted.weighTen, i & 7)) |
    0;
  total = (total + withoutMemory.callThrough(0, i & 7) + withoutMemory.sixThrough(i & 7, 1, 2, 3, 4, 5, 1)) | 0;
}
console.log("many", total, seen.length);
