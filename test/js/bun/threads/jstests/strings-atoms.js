//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

function narrow(text) {
    const result = [...text].join("");
    result.charCodeAt(0);
    return result;
}

// Latin-1 characters in 16-bit storage.
function wide(text) {
    const result = ("あ" + text).replace(/あ(.)/, "$1");
    new Set([result]);
    assert(!is8BitString(result));
    return result;
}

// A text is one key, whichever thread made it and whatever its width.
{
    const count = 1000;
    const name = i => "a key that threads make " + i;
    const objects = inParallel(4, thread => {
        const object = { };
        for (let i = 0; i < count; ++i)
            object[thread & 1 ? wide(name(i)) : narrow(name(i))] = i;
        return object;
    });
    const keys = Array.from({ length: count }, (_, i) => i & 1 ? wide(name(i)) : narrow(name(i)));
    inParallel(4, thread => {
        for (let i = 0; i < count; ++i) {
            // One thread reads the characters while another makes the string a key.
            if (thread & 1)
                shouldBe(keys[i].toUpperCase(), name(i).toUpperCase());
            for (const object of objects) {
                shouldBe(object[keys[i]], i);
                assert(Object.hasOwn(object, keys[i]));
            }
            if (!thread && i % 400 === 0)
                edenGC();
        }
    });
}

// Atoms die and come back while other threads look them up. They are too long to become immortal.
{
    const padding = "x".repeat(600);
    inParallel(4, thread => {
        for (let round = 0; round < 4; ++round) {
            for (let i = 0; i < 500; ++i) {
                const object = Object.create(null);
                object[padding + i] = i;
                shouldBe(object[padding + i], i);
                assert(delete object[padding + i]);
            }
            if (thread === round)
                fullGC();
        }
    });
}

// One thread drops the last reference to a key while others list the keys.
{
    const padding = "k".repeat(70);
    const isKey = key => assert(key.startsWith(padding) && /^\d+$/.test(key.slice(padding.length)));
    const readers = [
        object => Object.keys(object),
        object => Object.entries(object).map(([key]) => key),
        object => Reflect.ownKeys({ ...object }),
        object => Object.keys(Object.assign({ }, object)),
        object => Object.keys(Object.getOwnPropertyDescriptors(object)),
        object => JSON.stringify([object, object]).match(/(?<=")\w+(?=":)/g) ?? [],
        object => JSON.stringify(object, (key, value) => value).match(/(?<=")\w+(?=":)/g) ?? [],
        object => { const keys = []; for (const key in object) keys.push(key); return keys; },
    ];
    const shared = { object: { }, isDone: false };
    inParallel(4, thread => {
        for (let i = thread; thread && !Atomics.load(shared, "isDone"); ++i)
            readers[i % readers.length](shared.object).forEach(isKey);
        for (let round = 0; !thread && round < 20; ++round) {
            // The keys of JSON text have no JSString, and a reviver deletes them.
            const text = `{${Array.from({ length: 150 }, (_, i) => `"${padding}${round * 150 + i}":${i}`)}}`;
            JSON.parse(text, function (key) {
                if (key)
                    shared.object = this;
            });
            if (round % 4 === 3)
                edenGC();
        }
        Atomics.store(shared, "isDone", true);
    });
}

// Threads hash a string and make it the atom of its text, all through the one reference of its cell.
{
    const name = i => "o".repeat(i & 1 ? 70 : 5) + i;
    const strings = Array.from({ length: 2000 }, (_, i) => narrow(name(i)));
    const results = inParallel(4, thread => strings.map(string => thread & 1 ? new Set([string]) : { __proto__: null, [string]: true }));
    results.forEach((holders, thread) => holders.forEach((holder, i) => assert(thread & 1 ? holder.has(name(i)) : holder[name(i)])));
}

// An array of atoms that one thread has made is searched by another.
{
    const arrays = new Thread(() => [["alpha", "beta", "gamma"], "alpha beta gamma".split(" ")]).join();
    for (const array of arrays) {
        shouldBe(array.indexOf(narrow("beta")), 1);
        shouldBe(array.indexOf(wide("gamma")), 2);
    }
}

// The characters that a built-in is reading stay, although another thread makes the string a key and collects.
for (const make of [narrow, wide, text => narrow("." + text + ".").slice(1, -1)]) {
    const text = "one, two, and " + "x".repeat(100);
    const object = { [narrow(text)]: true };
    const subject = make(text);
    const result = subject.replace(/,/g, () => new Thread(() => {
        assert(object[subject]);
        fullGC();
        Array.from({ length: 100 }, () => "y".repeat(text.length));
        return ";";
    }).join());
    shouldBe(result, text.replaceAll(",", ";"));
}

// The atom of a Latin-1 text is 8-bit, and the flat 16-bit string that it is made of keeps its width.
for (const length of [20, 3000, 70000]) {
    const text = "w".repeat(length);
    const key = wide("<" + text.toUpperCase()).toLowerCase();
    const object = { [key]: true };
    assert(is8BitString(Object.keys(object)[0]));
    assert(!is8BitString(key));
    for (const make of [() => "<" + text, () => narrow("<" + text), () => narrow("<" + text + ">").slice(0, -1)]) {
        for (const use of [string => object[string], string => string in object]) {
            const string = make();
            assert(is8BitString(string));
            assert(use(string) && use(string));
            assert(is8BitString(string));
        }
    }
}
