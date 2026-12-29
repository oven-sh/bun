//@ skip if not $jitTests
//@ requireOptions("--useNonExtensibleAppliesToPrivate=0")
//@ runDefault("--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=50", "--thresholdForOptimizeAfterWarmUp=200", "--thresholdForFTLOptimizeAfterWarmUp=1000", "--osrExitCountForReoptimization=10")
//@ runDefault("--useConcurrentJIT=0", "--thresholdForJITAfterWarmUp=50", "--thresholdForOptimizeAfterWarmUp=200", "--thresholdForFTLOptimizeAfterWarmUp=1000", "--osrExitCountForReoptimization=10", "--keepDenseArraysDense=1")
// A frozen array keeps its elements in copy-on-write storage and cannot be made writable. A site that stores into its arrays, or that gets arrays of
// several shapes, converts none of them because one was frozen: the other arrays keep the storage they have, the frozen one stays as it is and refuses
// the store in every tier, and the site is not compiled again and again. --keepDenseArraysDense=1: the same for an array that is frozen in place.
// The site is compiled for its other arrays as if the frozen one had not come: for a literal too, which has copy-on-write storage as well.

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${String(expected)} but got ${String(actual)}`);
}

// A site that goes on failing is compiled again after 10, 30, 70, 150 and 310 exits. A site that was compiled three times is in FTL code after
// some 300 turns, and after some 500 where its frozen arrays throw: a call that throws does not count towards the FTL.
const count = 900;
function shouldNotBeCompiledRepeatedly(site, name) {
    if ($vm.useDFGJIT() && numberOfDFGCompiles(site) > 4)
        throw new Error(`${name}: compiled ${numberOfDFGCompiles(site)} times`);
}

// False under --alwaysHaveABadTime=true: every array has slow-put array storage there.
const staysCopyOnWrite = !$vm.isHavingABadTime();

// A site says in which tier it got its array, before it uses it. Functions of the same source would share what their sites have seen.
var tierOfLastCall;
let numberOfSites = 0;
const tierExpression = '$vm.ftlTrue() ? "FTL" : $vm.dfgTrue() ? "DFG" : $vm.baselineJITTrue() ? "Baseline" : "LLInt"';
function makeSite(prologue, source) {
    const site = new Function("array", "value", `${prologue}tierOfLastCall = ${tierExpression}; ${source} /* ${++numberOfSites} */`);
    noInline(site);
    return site;
}

function shouldHaveGotFrozenArrayIn(tiers, name, tier, enabled) {
    if (enabled && !tiers[tier])
        throw new Error(`${name}: no frozen array came in ${tier}`);
}

// A literal has copy-on-write storage until the first store. The other arrays are writable from the beginning.
const kinds = [
    { mode: "ArrayWithInt32", make: () => [1, 2, 3], makeWritable: () => { const array = []; array.push(1, 2, 3); return array; }, value: 7 },
    { mode: "ArrayWithDouble", make: () => [1.5, 2.5, 3.5], makeWritable: () => { const array = []; array.push(1.5, 2.5, 3.5); return array; }, value: 7.5 },
    { mode: "ArrayWithContiguous", make: () => ["a", "b", "c"], makeWritable: () => { const array = []; array.push("a", "b", "c"); return array; }, value: "d" },
];

const afterStore = kind => String([kind.value, ...kind.make().slice(1)]);
const operations = [
    { name: "sloppy store", prologue: "", source: "array[0] = value;", throws: false, expected: afterStore },
    { name: "strict store", prologue: '"use strict"; ', source: "array[0] = value;", throws: true, expected: afterStore },
    { name: "push", prologue: "", source: "array.push(value);", throws: true, expected: kind => String([...kind.make(), kind.value]) },
];

function makeOrdinary(kind, i) {
    const array = i % 2 ? kind.make() : kind.makeWritable();
    shouldBe($vm.indexingMode(array), i % 2 && staysCopyOnWrite ? "CopyOnWrite" + kind.mode : kind.mode);
    return array;
}

// Nothing reads an element of the array before its storage is asked for: such a read would be a site of its own.
function useOrdinary(site, kind, expected, i) {
    const array = makeOrdinary(kind, i);
    site(array, kind.value);
    shouldBe($vm.indexingMode(array), kind.mode);
    shouldBe(String(array), expected);
}

function useFrozen(site, kind, operation, tiers) {
    const array = Object.freeze(kind.make());
    const mode = $vm.indexingMode(array);
    shouldBe(mode.startsWith("CopyOnWrite"), staysCopyOnWrite);
    let error = null;
    try {
        site(array, kind.value);
    } catch (e) {
        error = e;
    }
    tiers[tierOfLastCall] = true;
    shouldBe(error instanceof TypeError, operation.throws);
    shouldBe($vm.indexingMode(array), mode);
    shouldBe(String(array), String(kind.make()));
    shouldBe(Object.isFrozen(array), true);
}

for (const kind of kinds) {
    for (const operation of operations) {
        const expected = operation.expected(kind);

        // Frozen arrays from the first call on.
        let name = `${operation.name}, ${kind.mode}`;
        let site = makeSite(operation.prologue, operation.source);
        let tiers = { };
        for (let i = 0; i < count; ++i) {
            useFrozen(site, kind, operation, tiers);
            useOrdinary(site, kind, expected, i);
        }
        shouldHaveGotFrozenArrayIn(tiers, name, "LLInt", true);
        shouldHaveGotFrozenArrayIn(tiers, name, "DFG", $vm.useDFGJIT());
        shouldHaveGotFrozenArrayIn(tiers, name, "FTL", $vm.useDFGJIT() && $vm.useFTLJIT());
        shouldNotBeCompiledRepeatedly(site, name);

        // Frozen arrays after the site was compiled for the other arrays.
        name = `${operation.name}, ${kind.mode}, frozen arrays later`;
        site = makeSite(operation.prologue, operation.source);
        tiers = { };
        for (let i = 0; i < count; ++i)
            useOrdinary(site, kind, expected, i);
        for (let i = 0; i < count; ++i) {
            useFrozen(site, kind, operation, tiers);
            useOrdinary(site, kind, expected, i);
        }
        shouldHaveGotFrozenArrayIn(tiers, name, "DFG", $vm.useDFGJIT());
        shouldHaveGotFrozenArrayIn(tiers, name, "FTL", $vm.useDFGJIT() && $vm.useFTLJIT());
        shouldNotBeCompiledRepeatedly(site, name);

        // The same site where it is never optimized.
        name = `${operation.name}, ${kind.mode}, not optimized`;
        site = makeSite(operation.prologue, operation.source);
        noDFG(site);
        tiers = { };
        for (let i = 0; i < count / 4; ++i) {
            useFrozen(site, kind, operation, tiers);
            useOrdinary(site, kind, expected, i);
        }
        shouldHaveGotFrozenArrayIn(tiers, name, "LLInt", true);
        shouldHaveGotFrozenArrayIn(tiers, name, "Baseline", $vm.useJIT());
    }
}

// The arrays of a site are not converted to the shape of a frozen array either. An array that is frozen without elements is Contiguous where it gets
// copy-on-write storage. Where it gets array storage, array-without-elements-should-not-be-converted-to-array-storage-by-frozen-array.js has it.
const frozenShapes = [
    { name: "frozen strings", make: () => Object.freeze(["a", "b", "c"]), first: "a" },
    { name: "frozen array without elements", make: () => Object.freeze([]), first: undefined },
].filter(shape => $vm.indexingMode(shape.make()).startsWith("CopyOnWrite"));

const mixedOperations = [
    { name: "read", source: "return array[0];", stores: false },
    { name: "sloppy store", source: "array[0] = value;", stores: true },
];

for (const shape of frozenShapes) {
    for (const operation of mixedOperations) {
        const name = `${operation.name}, Int32 arrays and ${shape.name}`;
        const site = makeSite("", operation.source);
        const tiers = { };
        for (let i = 0; i < count; ++i) {
            const frozen = shape.make();
            const mode = $vm.indexingMode(frozen);
            const text = String(frozen);
            shouldBe(site(frozen, 7), operation.stores ? undefined : shape.first);
            tiers[tierOfLastCall] = true;
            shouldBe($vm.indexingMode(frozen), mode);
            shouldBe(String(frozen), text);
            shouldBe(Object.isFrozen(frozen), true);

            const array = makeOrdinary(kinds[0], i);
            const modeBefore = $vm.indexingMode(array);
            shouldBe(site(array, 7), operation.stores ? undefined : 1);
            shouldBe($vm.indexingMode(array), operation.stores ? "ArrayWithInt32" : modeBefore);
            shouldBe(String(array), operation.stores ? "7,2,3" : "1,2,3");
        }
        shouldHaveGotFrozenArrayIn(tiers, name, "LLInt", true);
        shouldHaveGotFrozenArrayIn(tiers, name, "DFG", $vm.useDFGJIT());
        shouldHaveGotFrozenArrayIn(tiers, name, "FTL", $vm.useDFGJIT() && $vm.useFTLJIT());
        shouldNotBeCompiledRepeatedly(site, name);
    }
}

// A literal has copy-on-write storage as well, and can be made writable. A site that got frozen arrays in its first tiers only is compiled for its
// other arrays, literals among them, as if no frozen array had come. The sites below say after their access once more in which tier they are:
// where optimized code does not take an array, the call goes on in Baseline code.
var tierAfterAccess;
function makeReadSite(expression = "array[0]") {
    return makeSite("", `const result = ${expression}; tierAfterAccess = ${tierExpression}; return result;`);
}

function makeStoreSite() {
    return makeSite("", `array[0] = value; tierAfterAccess = ${tierExpression};`);
}

const isOptimized = tier => tier === "DFG" || tier === "FTL";

// A collection makes a site record the array that it got last. The first time a site has recorded arrays of two modes it forgets all but the last,
// so the callers show each kind of array twice.
function showInFirstTiers(site, name, array, expected, value) {
    shouldBe(site(array, value), expected);
    if (isOptimized(tierOfLastCall))
        throw new Error(`${name}: optimized before it had seen its arrays`);
    gc();
}

if (staysCopyOnWrite) {
    // Writable Int32 arrays and Double literals. The code is compiled once, for both: it makes the Int32 arrays Double, as the code of a site that
    // no frozen array came to does (the literals are the reason, not the frozen array), and no array leaves it. The Int32 arrays are made at a
    // site of this test's own: a site that makes arrays learns from what becomes of them, and makes Double arrays in time.
    {
        const name = "read, writable Int32 arrays, Double literals and frozen Int32 arrays in the first tiers";
        const makeWritableInt32 = () => { const array = []; array.push(1, 2, 3); return array; };
        const site = makeReadSite();
        for (let round = 0; round < 2; ++round) {
            showInFirstTiers(site, name, makeWritableInt32(), 1);
            showInFirstTiers(site, name, kinds[1].make(), 1.5);
            showInFirstTiers(site, name, Object.freeze(kinds[0].make()), 1);
        }
        let converted = 0;
        for (let i = 0; i < count; ++i) {
            const array = makeWritableInt32();
            const modeBefore = $vm.indexingMode(array);
            shouldBe(site(array), 1);
            shouldBe(tierAfterAccess, tierOfLastCall);
            shouldBe($vm.indexingMode(array), isOptimized(tierOfLastCall) ? "ArrayWithDouble" : modeBefore);
            converted += modeBefore === "ArrayWithInt32" && $vm.indexingMode(array) === "ArrayWithDouble";

            const literal = kinds[1].make();
            shouldBe(site(literal), 1.5);
            shouldBe(tierAfterAccess, tierOfLastCall);
            shouldBe($vm.indexingMode(literal), "CopyOnWriteArrayWithDouble");
        }
        if ($vm.useDFGJIT()) {
            shouldBe(converted > 0, true);
            shouldBe(numberOfDFGCompiles(site), 1);
        }
    }

    // The same arrays at a site that stores an integer. The code is compiled once here too: it makes the Int32 arrays Double and the literals
    // writable, stores into both, and no array leaves it.
    {
        const name = "sloppy store, writable Int32 arrays, Double literals and frozen Int32 arrays in the first tiers";
        const makeWritableInt32 = () => { const array = []; array.push(1, 2, 3); return array; };
        const site = makeStoreSite();
        for (let round = 0; round < 2; ++round) {
            showInFirstTiers(site, name, makeWritableInt32(), undefined, 7);
            showInFirstTiers(site, name, kinds[1].make(), undefined, 7);
            const frozen = Object.freeze(kinds[0].make());
            showInFirstTiers(site, name, frozen, undefined, 7);
            shouldBe(String(frozen), "1,2,3");
        }
        let converted = 0;
        for (let i = 0; i < count; ++i) {
            const array = makeWritableInt32();
            const modeBefore = $vm.indexingMode(array);
            site(array, 7);
            shouldBe(tierAfterAccess, tierOfLastCall);
            shouldBe($vm.indexingMode(array), isOptimized(tierOfLastCall) ? "ArrayWithDouble" : modeBefore);
            shouldBe(String(array), "7,2,3");
            converted += modeBefore === "ArrayWithInt32" && $vm.indexingMode(array) === "ArrayWithDouble";

            const literal = kinds[1].make();
            site(literal, 7);
            shouldBe(tierAfterAccess, tierOfLastCall);
            shouldBe($vm.indexingMode(literal), "ArrayWithDouble");
            shouldBe(String(literal), "7,2.5,3.5");
        }
        if ($vm.useDFGJIT()) {
            shouldBe(converted > 0, true);
            shouldBe(numberOfDFGCompiles(site), 1);
        }
    }

    // Literals of one shape, and frozen arrays of another shape in the first tiers. The code is for the literals alone. It has no path for the shape
    // of the frozen arrays, and converts nothing to the shape of the literals: a writable array of the frozen arrays' shape leaves it, as it is.
    // A site that reads the length is compiled from what it has seen in the same way. Generic code would leave the length to an inline cache,
    // which takes every array.
    for (const read of [{ name: "read", expression: "array[0]", readsElement: true }, { name: "length", expression: "array.length", readsElement: false }]) {
        for (const kind of kinds) {
            for (const frozenKind of kinds) {
                if (kind === frozenKind)
                    continue;
                const name = `${read.name}, ${kind.mode} literals and frozen ${frozenKind.mode} in the first tiers`;
                const site = makeReadSite(read.expression);
                const expected = read.readsElement ? kind.make()[0] : 3;
                const expectedOfFrozenKind = read.readsElement ? frozenKind.make()[0] : 3;
                for (let round = 0; round < 2; ++round) {
                    showInFirstTiers(site, name, kind.make(), expected);
                    showInFirstTiers(site, name, Object.freeze(frozenKind.make()), expectedOfFrozenKind);
                }
                for (let i = 0; i < count; ++i) {
                    const literal = kind.make();
                    shouldBe(site(literal), expected);
                    shouldBe(tierAfterAccess, tierOfLastCall);
                    shouldBe($vm.indexingMode(literal), "CopyOnWrite" + kind.mode);
                }
                if ($vm.useDFGJIT()) {
                    shouldBe(isOptimized(tierOfLastCall), true);
                    shouldBe(numberOfDFGCompiles(site), 1);

                    const array = frozenKind.makeWritable();
                    shouldBe(site(array), expectedOfFrozenKind);
                    shouldBe(tierAfterAccess, "Baseline");
                    shouldBe($vm.indexingMode(array), frozenKind.mode);

                    shouldBe(site(kind.make()), expected);
                    shouldBe(isOptimized(tierAfterAccess), true);
                    shouldBe(numberOfDFGCompiles(site), 1);
                }
            }
        }
    }

    // Literals that come after the site was compiled for its Int32 arrays fail that code. The site is compiled once more, for them too, and is
    // not generic: the new code makes the Int32 arrays Double, and no array leaves it.
    {
        const name = "read, writable Int32 arrays and frozen strings in the first tiers, then Double literals";
        const makeWritableInt32 = () => { const array = []; array.push(1, 2, 3); return array; };
        const site = makeReadSite();
        for (let round = 0; round < 2; ++round) {
            showInFirstTiers(site, name, makeWritableInt32(), 1);
            showInFirstTiers(site, name, Object.freeze(kinds[2].make()), "a");
        }
        for (let i = 0; i < count; ++i) {
            const array = makeWritableInt32();
            shouldBe(site(array), 1);
            shouldBe(tierAfterAccess, tierOfLastCall);
            shouldBe($vm.indexingMode(array), "ArrayWithInt32");
        }
        if ($vm.useDFGJIT()) {
            shouldBe(isOptimized(tierOfLastCall), true);
            shouldBe(numberOfDFGCompiles(site), 1);
        }
        let converted = 0;
        for (let i = 0; i < count; ++i) {
            const literal = kinds[1].make();
            shouldBe(site(literal), 1.5);
            shouldBe($vm.indexingMode(literal), "CopyOnWriteArrayWithDouble");

            const array = makeWritableInt32();
            const modeBefore = $vm.indexingMode(array);
            shouldBe(site(array), 1);
            converted += modeBefore === "ArrayWithInt32" && $vm.indexingMode(array) === "ArrayWithDouble";
        }
        if ($vm.useDFGJIT()) {
            shouldBe(converted > 0, true);
            shouldBe(numberOfDFGCompiles(site), 2);
            shouldBe(isOptimized(tierOfLastCall), true);
            shouldBe(tierAfterAccess, tierOfLastCall);
        }
    }
}

// A frozen array that took a property past the check of extensibility (a captured stack, or a private field where the rule of
// WebKit/WebKit@b0be2f45a9 is off) has left copy-on-write storage: its elements are in a frozen sparse map, in array storage, as those of an array
// that is frozen by the generic steps are. A site that it shares with other arrays converts none of them to its storage, and it stays read-only.
// (Not with --keepDenseArraysDense=1: an array that was frozen in place gets slow-put storage then, JSObject::moveFrozenElementsToSparseMap().)
class ReturnsArgument {
    constructor(object) { return object; }
}

class FieldStamper extends ReturnsArgument {
    #field = 1;
    static has(object) { return #field in object; }
}

const propertiesOfFrozenArray = [
    { name: "a captured stack", add: array => { Error.captureStackTrace(array); shouldBe(typeof array.stack, "string"); } },
    { name: "a private field", add: array => { new FieldStamper(array); shouldBe(FieldStamper.has(array), true); } },
];

const freezesInPlace = $vm.hasImmutableProperties(Object.freeze([1, 2, 3]));

if (staysCopyOnWrite && !freezesInPlace) {
    for (const property of propertiesOfFrozenArray) {
        for (const operation of mixedOperations) {
            const name = `${operation.name}, Int32 arrays and frozen strings with ${property.name}`;
            const site = makeSite("", operation.source);
            const tiers = { };
            for (let i = 0; i < count; ++i) {
                const frozen = Object.freeze(["a", "b", "c"]);
                shouldBe($vm.indexingMode(frozen), "CopyOnWriteArrayWithContiguous");
                property.add(frozen);
                shouldBe($vm.indexingMode(frozen), "ArrayWithArrayStorage");
                shouldBe(site(frozen, 7), operation.stores ? undefined : "a");
                shouldBe($vm.indexingMode(frozen), "ArrayWithArrayStorage");
                shouldBe(String(frozen), "a,b,c");
                shouldBe(Object.isExtensible(frozen), false);
                shouldBe(Object.getOwnPropertyDescriptor(frozen, 0).writable, false);

                const array = makeOrdinary(kinds[0], i);
                const modeBefore = $vm.indexingMode(array);
                shouldBe(site(array, 7), operation.stores ? undefined : 1);
                tiers[tierOfLastCall] = true;
                shouldBe($vm.indexingMode(array), operation.stores ? "ArrayWithInt32" : modeBefore);
                shouldBe(String(array), operation.stores ? "7,2,3" : "1,2,3");
            }
            if ($vm.useDFGJIT() && !tiers.DFG && !tiers.FTL)
                throw new Error(`${name}: no array came in optimized code`);
        }
    }
}
