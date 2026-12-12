//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// What a program can count on without locks.

class Instance { }
const kinds = [() => ({}), () => new Instance, () => Object.create(null), () => [], () => function () { }];
const keyMakers = [n => "k" + n, n => n];

// The first thread changes the object. The others check it until that one is done.
function whileChanging(change, ...checks) {
    let isDone = false;
    inParallel(1 + checks.length, index => {
        try {
            if (!index)
                return change();
            do
                checks[index - 1]();
            while (!isDone);
        } finally {
            isDone = true;
        }
    });
}

for (const create of kinds) {
    for (const keyOf of keyMakers) {
        // No addition and no deletion is lost.
        {
            const objects = Array.from({ length: 20 }, create);
            inParallel(4, index => {
                for (const object of objects) {
                    for (let n = index; n < 80; n += 4) {
                        object[keyOf(n)] = n;
                        if (!(n % 5))
                            assert(delete object[keyOf(n)]);
                    }
                }
            });
            for (const object of objects) {
                shouldBe(Object.keys(object).length, 64);
                for (let n = 0; n < 80; n++)
                    shouldBe(object[keyOf(n)], n % 5 ? n : undefined);
            }
        }

        // While the storage grows, no store is lost and no load goes back in time.
        {
            const object = create(), key = keyOf(0);
            object[key] = 0;
            let stored = 0, loaded = 0;
            whileChanging(() => {
                for (let n = 1; n < 1500; n++)
                    object[keyOf(n)] = n < 500 ? n : n < 1000 ? 0.5 : {};
            }, () => {
                shouldBe(object[key], stored);
                object[key] = ++stored;
            }, () => {
                const value = object[key];
                assert(value >= loaded, `${value} after ${loaded}`);
                loaded = value;
            });
            shouldBe(object[key], stored);
        }

        // A load never gets the value of the property that has taken over a deleted one's place.
        {
            const object = create();
            whileChanging(() => {
                for (let i = 0; i < 1000; i++) {
                    object[keyOf(i % 2)] = i % 2;
                    delete object[keyOf(i % 2)];
                }
            }, () => assert(object[keyOf(0)] !== 1 && object.k1 !== 0));
        }

        // A configuration changes as a whole.
        {
            const object = create(), key = keyOf(0);
            const descriptors = [
                { value: 0, writable: true, enumerable: true, configurable: true },
                { value: 1, writable: false, enumerable: false, configurable: true },
                { get: () => 2, set: undefined, enumerable: true, configurable: true },
                { get: () => 3, set() { }, enumerable: false, configurable: true },
            ];
            Object.defineProperty(object, key, descriptors[0]);
            whileChanging(() => {
                for (let i = 0; i < 1000; i++)
                    Object.defineProperty(object, key, descriptors[i % 4]);
            }, () => {
                const actual = Object.getOwnPropertyDescriptor(object, key);
                const expected = descriptors[actual.value ?? actual.get()];
                assert(Object.keys(expected).every(field => actual[field] === expected[field]), JSON.stringify(actual));
            }, () => assert(object[key] in descriptors));
        }

        // One of several definitions wins.
        {
            const objects = Array.from({ length: 200 }, create);
            const wins = inParallel(4, value => objects.filter(object => Reflect.defineProperty(object, keyOf(0), { value })));
            shouldBe(wins.flat().length, 200);
            wins.forEach((won, value) => won.forEach(object => shouldBe(object[keyOf(0)], value)));
        }
    }

    // The names are those of one moment: here there are always one or two.
    {
        const object = create(), keyOf = n => n % 2 ? "k" + n % 16 : 16 - n % 16;
        const numberOfHidden = Reflect.ownKeys(object).length;
        object[keyOf(0)] = 0;
        const check = count => assert(count === 1 || count === 2, `${count} names`);
        whileChanging(() => {
            for (let n = 1; n < 1000; n++) {
                object[keyOf(n)] = n;
                delete object[keyOf(n - 1)];
            }
        }, () => check(Object.keys(object).length), () => check(Reflect.ownKeys(object).length - numberOfHidden));
    }
}
