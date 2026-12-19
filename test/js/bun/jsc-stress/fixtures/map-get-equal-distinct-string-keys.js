// @bun
// Map.prototype.get, Map.prototype.has and Set.prototype.has with a string key that has the characters of a stored
// key but is another string. DFG and FTL compare the two strings in their walk of the chain, and call the operation
// for the pairs that they do not compare.

function shouldBe(actual, expected, message) {
    if (actual !== expected)
        throw new Error('bad value: ' + actual + ' expected: ' + expected + ' ' + message);
}

function mapGet(map, key) { return map.get(key); }
noInline(mapGet);
function mapHas(map, key) { return map.has(key); }
noInline(mapHas);
function setHas(set, key) { return set.has(key); }
noInline(setHas);

// The same three with a key that is not always a string: the Cell and the Untyped case of the compilers.
function mapGetAnyCell(map, key) { return map.get(key); }
noInline(mapGetAnyCell);
function mapGetAny(map, key) { return map.get(key); }
noInline(mapGetAny);
function setHasAnyCell(set, key) { return set.has(key); }
noInline(setHasAnyCell);
function setHasAny(set, key) { return set.has(key); }
noInline(setHasAny);

// A string with the same characters in a StringImpl of its own, which is no rope and has no hash yet.
function copy(string) {
    const codes = [];
    for (let i = 0; i < string.length; ++i)
        codes.push(string.charCodeAt(i));
    return String.fromCharCode.apply(null, codes);
}

// The same characters as a part of a 16-bit string. Such a part keeps the 16-bit buffer if it is longer than 12
// characters. The read of the last character resolves the rope, so that slice() takes a part of one 16-bit string.
function wide(string) {
    const longer = '\u0100' + string;
    if (longer.charCodeAt(longer.length - 1) !== string.charCodeAt(string.length - 1))
        throw new Error('bad character');
    return longer.slice(1);
}

function withCharacterAt(string, index, character) {
    return string.slice(0, index) + character + string.slice(index + 1);
}

const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
function latin1OfLength(length, seed) {
    let result = '';
    for (let i = 0; i < length; ++i)
        result += alphabet[(seed + i * 7) % alphabet.length];
    return result;
}

function utf16OfLength(length, seed) {
    let result = '';
    for (let i = 0; i < length; ++i)
        result += String.fromCharCode(0x3042 + (seed + i * 7) % 80);
    return result;
}

const lengths = [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 15, 16, 17, 23, 24, 25, 31, 32, 33, 64, 100, 1024];

const stored = [];
for (const length of lengths) {
    for (let seed = 0; seed < 3; ++seed) {
        stored.push(latin1OfLength(length, seed));
        stored.push(utf16OfLength(length, seed));
    }
}
// 5 buckets of 8: the chains are long, and a walk passes other strings before it ends.
const filler = [];
for (let i = 0; i < 40; ++i)
    filler.push('filler-' + i);

const symbol = Symbol('key');
const object = { };

function makeMap() {
    const map = new Map();
    for (let i = 0; i < stored.length; ++i)
        map.set(stored[i], i);
    for (const key of filler)
        map.set(key, key);
    map.set(symbol, 'symbol');
    map.set(object, 'object');
    map.set(42, 'number');
    map.set(10n, 'bigint');
    return map;
}

function makeSet() {
    const set = new Set();
    for (const key of stored)
        set.add(key);
    for (const key of filler)
        set.add(key);
    set.add(symbol);
    set.add(object);
    set.add(42);
    set.add(10n);
    return set;
}

const map = makeMap();
const set = makeSet();

// For each stored key: another string with its characters, the same in the other width, strings of its length
// that differ from it in the first, a middle and the last character, and a string that is one character longer.
const present = [];
const absent = [];
for (let i = 0; i < stored.length; ++i) {
    const key = stored[i];
    present.push([copy(key), i]);
    present.push([wide(copy(key)), i]);
    present.push([key, i]);
    const other = key.charCodeAt(0) < 0x100 ? 'Z' : '\u3100';
    for (const index of [0, key.length >> 1, key.length - 1]) {
        absent.push(withCharacterAt(key, index, other));
        absent.push(wide(withCharacterAt(key, index, other)));
    }
    absent.push(key + other);
}
function check(map, set) {
    for (const [key, value] of present) {
        shouldBe(mapGet(map, key), value, key);
        shouldBe(mapHas(map, key), true, key);
        shouldBe(setHas(set, key), true, key);
        shouldBe(mapGetAnyCell(map, key), value, key);
        shouldBe(mapGetAny(map, key), value, key);
        shouldBe(setHasAnyCell(set, key), true, key);
        shouldBe(setHasAny(set, key), true, key);
    }
    for (const key of absent) {
        shouldBe(mapGet(map, key), undefined, key);
        shouldBe(mapHas(map, key), false, key);
        shouldBe(setHas(set, key), false, key);
        shouldBe(mapGetAnyCell(map, key), undefined, key);
        shouldBe(mapGetAny(map, key), undefined, key);
        shouldBe(setHasAnyCell(set, key), false, key);
        shouldBe(setHasAny(set, key), false, key);
    }
    shouldBe(mapGetAnyCell(map, symbol), 'symbol');
    shouldBe(mapGetAnyCell(map, object), 'object');
    shouldBe(mapGetAnyCell(map, { }), undefined);
    shouldBe(setHasAnyCell(set, symbol), true);
    shouldBe(setHasAnyCell(set, { }), false);
    shouldBe(mapGetAny(map, 42), 'number');
    shouldBe(mapGetAny(map, 42.5), undefined);
    shouldBe(mapGetAny(map, 10n), 'bigint');
    shouldBe(mapGetAny(map, 11n), undefined);
    shouldBe(mapGetAny(map, symbol), 'symbol');
    shouldBe(mapGetAny(map, undefined), undefined);
    shouldBe(setHasAny(set, 42), true);
    shouldBe(setHasAny(set, 10n), true);
    shouldBe(setHasAny(set, object), true);
    shouldBe(setHasAny(set, null), false);
}

const rounds = Math.max(20, testLoopCount / 50);
for (let i = 0; i < rounds; ++i)
    check(map, set);

// Two strings with the same hash in one chain, stored in both orders. A script cannot read the hash of a string, so
// nothing here tells if the two no longer have one hash. To check that they do: without the comparison of the last
// word in AssemblyHelpers::compareCharactersOfStringImpls(), this part fails in a run with FTL.
for (const [first, second] of [['key-1655', 'key-3647'], ['key-3647', 'key-1655']]) {
    const sameHash = new Map([[first, 1], [second, 2]]);
    const sameHashSet = new Set([first]);
    for (let i = 0; i < testLoopCount; ++i) {
        shouldBe(mapGet(sameHash, copy(first)), 1);
        shouldBe(mapGet(sameHash, copy(second)), 2);
        shouldBe(mapHas(sameHash, copy(second)), true);
        shouldBe(setHas(sameHashSet, copy(first)), true);
        shouldBe(setHas(sameHashSet, copy(second)), false);
    }
}

// A deleted entry in the chain, and a key stored again as another string.
{
    const churn = makeMap();
    const churnSet = makeSet();
    const copies = stored.map(copy);
    for (let i = 0; i < stored.length; i += 2) {
        churn.delete(stored[i]);
        churnSet.delete(stored[i]);
    }
    for (let round = 0; round < rounds; ++round) {
        for (let i = 0; i < stored.length; ++i) {
            const key = copies[i];
            shouldBe(mapGet(churn, key), i % 2 ? i : undefined, key);
            shouldBe(mapHas(churn, key), !!(i % 2), key);
            shouldBe(setHas(churnSet, key), !!(i % 2), key);
        }
    }
    for (let i = 0; i < stored.length; i += 2) {
        churn.set(copy(stored[i]), -i);
        churnSet.add(copy(stored[i]));
    }
    for (let round = 0; round < rounds; ++round) {
        for (let i = 0; i < stored.length; ++i) {
            const key = copies[i];
            shouldBe(mapGet(churn, key), i % 2 ? i : -i, key);
            shouldBe(setHas(churnSet, key), true, key);
        }
    }
}

// A stored key whose StringImpl has no hash yet. The compiler folds the hash of a constant key and does not store
// it in the string, so the key must be stored first by compiled code, as a constant. Each of these functions has a
// string of its own as that constant, and it runs with null in place of the map until it is compiled: a call with
// a map before that would compute the hash in C++. DFG compares the map with null as a value of any type, so the
// first call with a map stays in the compiled code.
//
// A script cannot tell if a string has a hash. To check that these keys have none: without one of the comparisons
// in compareCharactersOfStringImpls(), this part fails in a run with --useFTLJIT=0. A key that differs from the
// stored one gets to a comparison of characters only if the hash of the stored one is not there to tell them apart.
// (A string of one 8-bit character is a shared string, which has its hash.)
function setInMap(map, key, value) {
    if (map === null)
        return;
    map.set(key, value);
}
function addToSet(set, key) {
    if (set === null)
        return;
    set.add(key);
}
function makeStore(key, index) {
    const store = new Function('setInMap', 'addToSet', 'key', 'return function store' + index + '(map, set, value) { setInMap(map, key, value); addToSet(set, key); };')(setInMap, addToSet, key);
    noInline(store);
    return store;
}
{
    const unhashed = [];
    // On ARM64, 256 characters are the most that the compiled code compares.
    for (const length of [1, 2, 3, 4, 5, 7, 8, 9, 12, 15, 16, 17, 40, 64, 65, 256, 257]) {
        unhashed.push(copy(latin1OfLength(length, 5)));
        unhashed.push(copy(utf16OfLength(length, 5)));
    }
    const stores = unhashed.map(makeStore);
    const warmUpMap = new Map();
    const warmUpSet = new Set();
    for (let i = 0; i < testLoopCount; ++i) {
        setInMap(warmUpMap, i & 7, i);
        addToSet(warmUpSet, i & 7);
        for (const store of stores)
            store(null, null, i);
    }
    // A table that grows computes the hash of each of its keys: every key gets a map and a set of its own.
    const maps = unhashed.map(() => new Map());
    const sets = unhashed.map(() => new Set());
    for (let i = 0; i < unhashed.length; ++i)
        stores[i](maps[i], sets[i], i);

    // A key that is not the stored one is compared with it only if it is in its bucket. Of the keys that differ
    // from the stored one in one character, so many are in its bucket that each character of it is the one that
    // differs in some comparison. The hashes cannot tell these keys apart from the stored one: it has none.
    const others = 'ABCDEFGHIJKLMNOPQRSTUVWX';
    const differing = unhashed.map(key => {
        const keys = [];
        const other = key.charCodeAt(0) < 0x100 ? 0 : 0x3100;
        for (let index = 0; index < key.length; ++index) {
            // Of a long key: the characters at its start, at its end and around each eighth one.
            if (index > 18 && index < key.length - 18 && (index + 1) % 8 > 2)
                continue;
            // A third of the other characters are enough for a long key, which has many characters to differ in.
            for (let i = 0; i < others.length; i += key.length > 40 ? 3 : 1) {
                const differs = withCharacterAt(key, index, String.fromCharCode(other + others.charCodeAt(i)));
                keys.push(copy(differs));
                if (!(i % 8))
                    keys.push(wide(differs));
            }
        }
        keys.push(copy(key + others[0]));
        // And the keys that are the first characters of the stored one.
        for (let length = 1; length < key.length; ++length) {
            if (length < 20 || length > key.length - 20)
                keys.push(copy(key.slice(0, length)));
        }
        return keys;
    });

    // No lookup here has a stored key itself as its key: that would compute the hash of the stored key.
    for (let round = 0; round < 20; ++round) {
        for (let i = 0; i < unhashed.length; ++i) {
            const key = unhashed[i];
            shouldBe(mapGet(maps[i], copy(key)), i, key);
            shouldBe(mapGet(maps[i], wide(copy(key))), i, key);
            shouldBe(mapHas(maps[i], copy(key)), true, key);
            shouldBe(mapGetAny(maps[i], copy(key)), i, key);
            shouldBe(mapGetAnyCell(maps[i], copy(key)), i, key);
            shouldBe(setHas(sets[i], copy(key)), true, key);
            shouldBe(setHas(sets[i], wide(copy(key))), true, key);
            for (const other of differing[i]) {
                shouldBe(mapGet(maps[i], other), undefined, other);
                shouldBe(setHas(sets[i], other), false, other);
            }
        }
    }
}

// A stored key with 8-bit characters in a 16-bit buffer, and a key with the same characters in an 8-bit buffer.
{
    const wideKeys = new Map();
    const wideSet = new Set();
    const narrow = [13, 16, 17, 40, 200].map(length => latin1OfLength(length, 9));
    const wideStored = narrow.map(wide);
    for (let i = 0; i < narrow.length; ++i) {
        wideKeys.set(wideStored[i], i);
        wideSet.add(wideStored[i]);
    }
    // The jsc shell can tell the width of a string.
    if (typeof is8BitString === 'function') {
        for (const key of wideStored)
            shouldBe(is8BitString(key), false, key);
    }
    for (let round = 0; round < testLoopCount / 10; ++round) {
        for (let i = 0; i < narrow.length; ++i) {
            shouldBe(mapGet(wideKeys, copy(narrow[i])), i);
            shouldBe(setHas(wideSet, copy(narrow[i])), true);
            shouldBe(mapHas(wideKeys, copy(withCharacterAt(narrow[i], i, 'Z'))), false);
        }
    }
}

// A key that is still a rope when the lookup starts.
{
    const ropes = new Map();
    for (let i = 0; i < 100; ++i)
        ropes.set('rope-key-' + i, i);
    for (let round = 0; round < testLoopCount / 10; ++round) {
        for (let i = 0; i < 100; ++i) {
            shouldBe(mapGet(ropes, 'rope-key-' + i), i);
            shouldBe(mapHas(ropes, 'rope-kez-' + i), false);
        }
    }
}
