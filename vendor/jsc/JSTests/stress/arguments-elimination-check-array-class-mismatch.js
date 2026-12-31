//@ runDefault("--useConcurrentJIT=false", "--thresholdForJITAfterWarmUp=10", "--thresholdForOptimizeAfterWarmUp=100", "--thresholdForFTLOptimizeAfterWarmUp=1000")

// Arguments elimination removes the CheckArray and the CheckStructure of an allocation that it eliminates. It has
// to keep the allocation when the check cannot pass: the abstract interpreter knows that such a check fails, and
// constant folding has already folded the code after it as code that does not run.

function shouldBe(actual, expected, what) {
    if (actual !== expected)
        throw new Error(what + ": expected " + expected + " but got " + actual);
}

const addOne = n => n + 1;
const timesTen = n => n * 10;
const minusThree = n => n - 3;

// The access in the helper has the cloned arguments object of one caller and the rest array of the other. The
// array profile keeps the one that it saw last, so the arguments forwarder is compiled with the mode of a JSArray.
const applyEach = `
    "use strict";
    let ret = self;
    for (let i = 0; i < args.length; i++)
        ret = args[i](ret);
    return ret;
`;

function makeForwarders(body = applyEach) {
    const helper = new Function("self", "args", body);
    const viaArguments = new Function("helper", `
        "use strict";
        return function viaArguments() { return helper(this, arguments); };
    `)(helper);
    const viaRest = new Function("helper", `
        "use strict";
        return function viaRest(self, ...args) { return helper(self, args); };
    `)(helper);
    noInline(viaArguments);
    noInline(viaRest);
    return { viaArguments, viaRest };
}

function testClonedArgumentsWithArrayMode(operators, expected) {
    const { viaArguments, viaRest } = makeForwarders();
    while (!numberOfDFGCompiles(viaArguments))
        shouldBe(viaArguments.call(0, ...operators), expected, "cloned arguments, warm up");
    shouldBe(viaRest(0, ...operators), expected, "cloned arguments, the rest caller");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(viaArguments.call(0, ...operators), expected, "cloned arguments, call " + i);
}

// The mismatched access is on a path that the compiled forwarder never took.
function testClonedArgumentsOnColdPath() {
    const helper = new Function("args", "flag", `
        "use strict";
        if (flag)
            return args[1];
        return 1;
    `);
    const forwarder = new Function("helper", `
        "use strict";
        return function forwarder(flag, x) { return helper(arguments, flag); };
    `)(helper);
    noInline(forwarder);
    const array = [true, 7];
    array.tag = 1;
    for (let i = 0; i < 50; i++)
        shouldBe(helper(array, true), 7, "cloned arguments on cold path, helper");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(forwarder(false, 5), 1, "cloned arguments on cold path, call " + i);
    shouldBe(forwarder(true, 5), 5, "cloned arguments on cold path, the first call that takes it");
}

// The same for a rest parameter, with the array mode of an object that is not a JSArray.
function testRestOnColdPath() {
    const helper = new Function("args", "flag", `
        "use strict";
        if (flag)
            return args[0];
        return 1;
    `);
    const forwarder = new Function("helper", `
        "use strict";
        return function forwarder(flag, ...rest) { return helper(rest, flag); };
    `)(helper);
    noInline(forwarder);
    const object = { 0: "zero", 1: "one" };
    for (let i = 0; i < 50; i++)
        shouldBe(helper(object, true), "zero", "rest on cold path, helper");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(forwarder(false, 5), 1, "rest on cold path, call " + i);
    shouldBe(forwarder(true, 5), 5, "rest on cold path, the first call that takes it");
}

// The array of a single spread is copy-on-write. A CheckStructure for the structure of an array that owns its
// butterfly cannot pass.
function testSingleSpreadWithCheckStructure() {
    const helper = new Function("array", "flag", `
        "use strict";
        if (flag)
            return array.length;
        return 1;
    `);
    const forwarder = new Function("helper", `
        "use strict";
        return function forwarder(flag, ...rest) { return helper([...rest], flag); };
    `)(helper);
    noInline(forwarder);
    const o = {};
    const array = [o, o, o];
    for (let i = 0; i < 50; i++)
        shouldBe(helper(array, true), 3, "single spread, helper");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(forwarder(false, o, o), 1, "single spread, call " + i);
    shouldBe(forwarder(true, o, o), 2, "single spread, the first call that takes the length");
}

// The object of the loop has another structure after the first turn. The code after the check that cannot pass is
// compiled for the first turn only: it loads and stores with the offsets of the first object and never ends the loop.
function testClonedArgumentsWithLoopCarriedObject() {
    const { viaArguments, viaRest } = makeForwarders(`
        "use strict";
        const turns = { count: 0 };
        let object = { a: 1 };
        let sum = 0;
        for (let i = 0; i < args.length; i++) {
            if (++turns.count > 100)
                throw new Error("the loop does not end");
            sum += object.a;
            object.a = sum;
            object = args[i];
        }
        return sum + object.a;
    `);
    const run = () => viaArguments.call(0, { b: 2, a: 10 }, { c: 3, d: 4, a: 100 });
    while (!numberOfDFGCompiles(viaArguments))
        shouldBe(run(), 111, "loop-carried object, warm up");
    shouldBe(viaRest(0, { b: 2, a: 10 }, { c: 3, d: 4, a: 100 }), 111, "loop-carried object, the rest caller");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(run(), 111, "loop-carried object, call " + i);
}

// A CheckStructure that the array of a spread passes goes away with the array. A call before the check keeps the
// check until arguments elimination, once an array literal of the program has been written to. The path that keeps
// the array starts with an access that never ran, so it is an OSR exit, and the exit has to make a whole array.
const writtenLiteral = ["a", "b"];
writtenLiteral[0] = "c";

function testSpreadWithCheckStructureThatPasses(spread, args, expectedLength) {
    let seen = null;
    const opaque = new Function("return 1;");
    const check = function (array, length) { seen = array; return length; };
    const sum = function () { let result = 0; for (let i = 0; i < arguments.length; i++) result += arguments[i]; return result; };
    noInline(opaque);
    noInline(check);
    noInline(sum);
    const forwarder = new Function("opaque", "check", "sum", `
        "use strict";
        return function forwarder(rare, ...rest) {
            const array = ${spread};
            opaque();
            const length = array.length;
            if (rare) {
                rare.never;
                return check(array, length);
            }
            return length + sum.apply(null, array);
        };
    `)(opaque, check, sum);
    noInline(forwarder);
    const expectedSum = eval(spread.replace(/rest/g, "args")).reduce((a, b) => a + b, 0);
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(forwarder(false, ...args), expectedLength + expectedSum, spread + ", call " + i);
    shouldBe(forwarder({ never: 1 }, ...args), expectedLength, spread + ", the first call that keeps the array");
    shouldBe(Array.isArray(seen), true, spread + ", the array is an array");
    shouldBe(seen.length, expectedLength, spread + ", the length of the array");
    shouldBe(seen.reduce((a, b) => a + b, 0), expectedSum, spread + ", the elements of the array");
    seen.push(1);
    shouldBe(seen.length, expectedLength + 1, spread + ", the length after a push");
}

// The array of a spread with another element owns its butterfly. A CheckStructure for a copy-on-write array cannot pass.
function testSpreadAndElementWithCopyOnWriteCheckStructure() {
    const helper = new Function("array", "flag", `
        "use strict";
        if (flag)
            return array.length;
        return 1;
    `);
    const forwarder = new Function("helper", `
        "use strict";
        return function forwarder(flag, ...rest) { return helper([...rest, 1], flag); };
    `)(helper);
    noInline(forwarder);
    for (let i = 0; i < 50; i++)
        shouldBe(helper(["a", "b", "c", "d"], true), 4, "spread and element, helper");
    for (let i = 0; i < testLoopCount; i++)
        shouldBe(forwarder(false, 1, 2), 1, "spread and element, call " + i);
    shouldBe(forwarder(true, 1, 2), 3, "spread and element, the first call that takes the length");
}

for (let i = 0; i < 3; i++) {
    testClonedArgumentsWithArrayMode([addOne, timesTen], 10);
    testClonedArgumentsWithArrayMode([addOne, timesTen, minusThree], 7);
    testClonedArgumentsWithLoopCarriedObject();
    testClonedArgumentsOnColdPath();
    testRestOnColdPath();
    testSingleSpreadWithCheckStructure();
    testSpreadWithCheckStructureThatPasses("[...rest]", [1, 2, 3], 3);
    testSpreadWithCheckStructureThatPasses("[...rest, 1]", [1, 2, 3], 4);
    testSpreadWithCheckStructureThatPasses("[...rest, ...rest]", [1, 2, 3], 6);
    testSpreadAndElementWithCopyOnWriteCheckStructure();
}
