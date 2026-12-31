//@ $skipModes << :lockdown
//@ requireOptions("--useNonExtensibleAppliesToPrivate=0")

function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${expected} but got ${actual}`);
}

function createWithPush() {
    let array = [];
    for (let i = 0; i < 8; ++i)
        array.push({ i });
    return array;
}

function createWithLiteral() {
    return [{}, {}, {}];
}

function createWithNewArray() {
    let array = new Array(8);
    for (let i = 0; i < 8; ++i)
        array[i] = { i };
    return array;
}

let source = createWithPush();

function createWithMap() {
    return source.map((value) => value);
}

function createWithFilter() {
    return source.filter(() => true);
}

function createInt32WithPush() {
    let array = [];
    for (let i = 0; i < 8; ++i)
        array.push(i);
    return array;
}

function createDoubleWithPush() {
    let array = [];
    for (let i = 0; i < 8; ++i)
        array.push(i + 0.5);
    return array;
}

function createInt32WithNewArray() {
    let array = new Array(8);
    for (let i = 0; i < 8; ++i)
        array[i] = i;
    return array;
}

function createInt32WithConstantLiteral() {
    return [1, 2, 3];
}

function createEmpty() {
    return [];
}

function test(create, expected) {
    for (let i = 0; i < testLoopCount; ++i) {
        let array = create();
        if (!(i % 100))
            Object.freeze(array);
    }
    fullGC();
    for (let i = 0; i < testLoopCount; ++i)
        shouldBe($vm.indexingMode(create()), expected);
}

test(createWithPush, "ArrayWithContiguous");
test(createWithLiteral, "ArrayWithContiguous");
test(createWithNewArray, "ArrayWithContiguous");
test(createWithMap, "ArrayWithContiguous");
test(createWithFilter, "ArrayWithContiguous");
test(createInt32WithPush, "ArrayWithInt32");
test(createDoubleWithPush, "ArrayWithDouble");
test(createInt32WithNewArray, "ArrayWithInt32");
test(createInt32WithConstantLiteral, "CopyOnWriteArrayWithInt32");
test(createEmpty, "ArrayWithUndecided");

// A frozen array that takes a property afterwards. A captured stack and, where the rule of WebKit/WebKit@b0be2f45a9 is off, a private field are
// defined without asking whether the array is extensible. The elements of a frozen array are in copy-on-write storage until then, and in a
// frozen sparse map from then on: the array has array storage, and its site learns nothing from it either.
class ReturnsArgument {
    constructor(object) { return object; }
}

class FieldStamper extends ReturnsArgument {
    #field = 1;
}

const propertiesOfFrozenArray = [
    array => { Error.captureStackTrace(array); },
    array => { new FieldStamper(array); },
];

// A site learns from the arrays that it makes in its first tiers, and the functions of one source share their sites: each case makes its arrays
// in a copy of the function, from source of its own.
let numberOfCopies = 0;
function copyOf(create) {
    return new Function(`return ${create} /* ${++numberOfCopies} */;`)();
}

function testWithProperty(create, expected) {
    for (const addProperty of propertiesOfFrozenArray) {
        const createCopy = copyOf(create);
        for (let i = 0; i < testLoopCount; ++i) {
            let array = createCopy();
            if (!(i % 100))
                addProperty(Object.freeze(array));
        }
        fullGC();
        for (let i = 0; i < testLoopCount; ++i)
            shouldBe($vm.indexingMode(createCopy()), expected);
    }
}

testWithProperty(createWithPush, "ArrayWithContiguous");
testWithProperty(createWithLiteral, "ArrayWithContiguous");
testWithProperty(createWithNewArray, "ArrayWithContiguous");
testWithProperty(createWithMap, "ArrayWithContiguous");
testWithProperty(createWithFilter, "ArrayWithContiguous");
testWithProperty(createInt32WithPush, "ArrayWithInt32");
testWithProperty(createDoubleWithPush, "ArrayWithDouble");
testWithProperty(createInt32WithNewArray, "ArrayWithInt32");
testWithProperty(createInt32WithConstantLiteral, "CopyOnWriteArrayWithInt32");
testWithProperty(createEmpty, "ArrayWithUndecided");
