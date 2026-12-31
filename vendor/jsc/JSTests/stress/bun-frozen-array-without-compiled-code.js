// Without ahead-of-time compiled code (and without --keepDenseArraysDense=1) Object.freeze treats an array as upstream does.
function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`expected ${String(expected)} but got ${String(actual)}`);
}

function messageOf(operation) {
    try {
        operation();
    } catch (error) {
        shouldBe(error instanceof TypeError, true);
        return error.message;
    }
    return "did not throw";
}

let sum = 0;
Object.defineProperty(Array.prototype, "throughSetter", { set(value) { sum += value; }, configurable: true });

const factories = [
    () => [1, 2, 3],
    () => [1.5, 2.5],
    () => ["a", { }],
    () => {
        const array = [];
        array.push(1);
        return array;
    },
];

for (const create of factories) {
    const array = Object.freeze(create());
    shouldBe(Object.isFrozen(array), true);
    // JSObject::freeze() leaves the elements in copy-on-write storage too, except under --alwaysHaveABadTime=true (lockdown mode), where every array has slow-put array storage.
    shouldBe($vm.indexingMode(array).startsWith("CopyOnWrite"), !$vm.isHavingABadTime());
    // Only an array that is frozen in place (JSObject::tryFreezeArrayInPlace()) has immutable properties.
    shouldBe($vm.hasImmutableProperties(array), false);
    shouldBe(messageOf(() => { "use strict"; array.extra = 5; }), "Attempting to define property on object that is not extensible.");
    shouldBe(messageOf(() => Object.setPrototypeOf(array, null)), "Attempted to assign to readonly property.");
    shouldBe(messageOf(() => { array.__proto__ = null; }) === "did not throw", false);
    array.throughSetter = 1;
}
shouldBe(sum, factories.length);

// A frozen array leaves copy-on-write storage when native code defines a property on it without asking whether it is extensible, and when
// its properties are made immutable. Its elements go to a frozen sparse map and stay read-only.
function checkElementsStayReadOnly(array, change) {
    const original = array.slice();
    change(Object.freeze(array));
    shouldBe(Object.isExtensible(array), false);
    const descriptor = Object.getOwnPropertyDescriptor(array, 0);
    shouldBe(descriptor.writable, false);
    shouldBe(descriptor.configurable, false);
    shouldBe(messageOf(() => { "use strict"; array[0] = 9; }) === "did not throw", false);
    shouldBe(messageOf(() => { "use strict"; array.length = 0; }) === "did not throw", false);
    shouldBe(messageOf(() => array.push(9)) === "did not throw", false);
    shouldBe(array.length, original.length);
    for (let i = 0; i < original.length; ++i)
        shouldBe(array[i], original[i]);
}

for (const create of factories) {
    // Both arrays first: the site that allocated an array which has left copy-on-write storage may allocate array storage from then on.
    const arrays = [create(), create()];
    checkElementsStayReadOnly(arrays[0], array => {
        Error.captureStackTrace(array);
        shouldBe(typeof array.stack, "string");
    });
    checkElementsStayReadOnly(arrays[1], array => {
        shouldBe($vm.makePropertiesImmutable(array), array);
        shouldBe($vm.hasImmutableProperties(array), true);
        shouldBe($vm.indexingMode(array).startsWith("CopyOnWrite"), false);
        shouldBe(Object.isFrozen(array), true);
    });
}
