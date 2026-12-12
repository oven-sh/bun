//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// Every kind of change to indexed storage at once. Whatever is read has to be something that was stored.
const rounds = globalThis.elementsRounds ?? 15000;
// The bits of the double are those of a pointer.
const values = [7, 7, 7, 7, 7, 7, 1.2345e-310, 1.2345e-310, "string", NaN];

function check(value) {
    assert(value === undefined || values.includes(value) || value.tag === 42, "read a value that was never stored");
}

const makers = [
    () => [],
    () => [7, 7, 7, 7],
    () => [1.2345e-310, 7],
    () => new Array(200),
    () => new Array(200).fill(7),
    () => new Array(3000).fill(7),
    () => { const array = new Array(200).fill(7); ensureArrayStorage(array); return array; },
    () => ({ __proto__: Array.prototype, length: 0 }),
];

const common = [
    (array, i) => check(array[i]),
    (array, i) => check(array[i & 3]),
    (array, i) => check(array[array.length - 1]),
    (array, i) => check(array[i * 4096]),
    (array, i) => check(Reflect.get(array, i)),
    (array, i) => check(Object.getOwnPropertyDescriptor(array, i)?.value),
    (array, i) => i in array,
    (array, i) => check(array.name),
    (array, i) => assert(array.length < 20000, "impossible length"),
    (array, i, value) => array[i] = value,
    (array, i, value) => array[i & 3] = value,
    (array, i, value) => array.push(value),
    (array, i) => check(array.pop()),
    (array, i) => {
        for (const value of array) {
            check(value);
            if (!(i-- & 7))
                break;
        }
    },
];

const rare = [
    (array, i) => array.length = i,
    (array, i) => array.length = i * 16,
    (array, i) => delete array[i],
    (array, i) => array.length < 400 && check(array.shift()),
    (array, i, value) => array.length < 400 && array.unshift(value),
    (array, i, value) => array[i + 5000] = value,
    (array, i, value) => array.name = value,
    (array, i, value) => array[`p${i & 15}`] = value,
    (array, i, value) => Reflect.defineProperty(array, i, { value, writable: true, enumerable: true, configurable: true }),
    (array, i, value) => array.length < 400 && Reflect.defineProperty(array, i, { get: () => value, set() { this.length = 1; }, configurable: true }),
    (array, i) => array.length < 400 && Reflect.ownKeys(array),
    (array, i) => array.length < 400 && [Object.freeze, Object.seal, Object.preventExtensions, array => Reflect.defineProperty(array, "length", { writable: false })][i & 3](array),
];

const shared = { array: [] };
inParallel(4, id => {
    let state = id + 1;
    function random(limit) {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 12) % limit;
    }
    for (let round = 0; round < rounds; ++round) {
        if (!random(100))
            shared.array = makers[random(makers.length)]();
        const operations = random(10) ? common : rare;
        try {
            operations[random(operations.length)](shared.array, random(256), random(16) ? values[random(values.length)] : { tag: 42 });
        } catch (error) {
            // The array is frozen, or the like.
            if (!(error instanceof TypeError))
                throw error;
        }
    }
});
