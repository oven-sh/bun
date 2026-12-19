//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

function makeArray(length, valueAt, { hasNames, usesArrayStorage }) {
    const array = [];
    for (let i = 0; i < length; ++i)
        array.push(valueAt(i));
    if (usesArrayStorage)
        ensureArrayStorage(array);
    return hasNames ? Object.assign(array, { first: "first", second: "second" }) : array;
}

// With named properties, a short array moves its elements and a long one becomes a dictionary.
const kinds = [false, true].flatMap(usesArrayStorage => [
    { usesArrayStorage, length: 300, hasNames: false },
    { usesArrayStorage, length: 300, hasNames: true },
    { usesArrayStorage, length: 1500, hasNames: true },
]);

// shift() and unshift() move the butterfly's header. Readers must never take it for an element, or an element for it.
for (const value of [0x7ffffff0, 1e300, { }]) {
    for (const kind of kinds) {
        const { length, hasNames } = kind;
        const arrays = Array.from({ length: 15 }, () => makeArray(length, () => value, kind));
        const shared = { array: arrays[0] };
        inParallel(4, id => {
            if (!id) {
                for (const array of arrays) {
                    shared.array = array;
                    for (let i = 0; i < 100; ++i) {
                        shouldBe(array.shift(), value);
                        array.splice(0, 2);
                        array.unshift(value, value);
                        array.unshift(value);
                    }
                }
                shared.array = null;
                return;
            }
            for (let array; array = shared.array;) {
                const seen = array.length;
                assert(seen >= length - 3 && seen <= length, `length is ${seen}`);
                shouldBe(array[0], value);
                shouldBe(array[1], value);
                shouldBe(array[0x7000000], undefined);
                assert(2 in array);
                for (const element of array) {
                    shouldBe(element, value);
                    break;
                }
                if (hasNames) {
                    shouldBe(array.first, "first");
                    shouldBe(array.second, "second");
                }
            }
        });
    }
}

// The order is kept, whichever of them moves.
for (const kind of kinds) {
    const array = makeArray(kind.length, i => i, kind);
    for (let i = 0; i < 50; ++i)
        shouldBe(array.shift(), i);
    for (let i = 49; i >= -2000; --i)
        array.unshift(i);
    array.splice(3, 2);
    array.splice(3, 0, -1997, -1996);
    shouldBe(array.length, kind.length + 2000);
    for (let i = 0; i < array.length; ++i)
        shouldBe(array[i], i - 2000);
    shouldBe(array.second, kind.hasNames ? "second" : undefined);
}

// Holes, the ends and the largest lengths of such arrays.
for (const kind of kinds) {
    for (const offset of [0, 0.5, ""]) {
        const array = makeArray(kind.length, i => i - 1 + offset, kind);
        array.shift();
        delete array[5];
        const expected = i => i < 0 || i === 5 || i >= kind.length - 1 ? undefined : i + offset;
        inParallel(2, () => {
            for (let i = -2; i < kind.length + 10; ++i)
                shouldBe(array[i], expected(i));
            let count = 0;
            for (const element of array)
                shouldBe(element, expected(count++));
            shouldBe(count, kind.length - 1);
        });
        for (const length of [2 ** 31 - 1, 2 ** 31, 2 ** 32 - 1]) {
            array.length = length;
            shouldBe(array.length, length);
            shouldBe(array[2 ** 30], undefined);
        }
    }
}

// As a queue, every item is taken once.
for (const kind of kinds) {
    const count = 1500;
    const queue = makeArray(kind.length, i => i, kind);
    const taken = inParallel(4, id => {
        const items = [];
        for (let i = 0; i < count; ++i) {
            const item = kind.length + id * count + i;
            if (i & 1)
                queue.push(item);
            else
                queue.unshift(item);
            items.push(id & 1 ? queue.shift() : queue.pop());
        }
        return items;
    });
    const all = Int32Array.from(taken.flat().concat(queue)).sort();
    shouldBe(all.length, kind.length + 4 * count);
    all.forEach((item, i) => shouldBe(item, i));
}
