// Bun: six built-ins make 40 of their methods when they are made themselves. Upstream has these methods as rows of the
// built-ins' static tables (WebKit/WebKit@fe29e6680e). Section A17 of JSTests/BUN-TEST-DIFFERENCES.md has the reason.
//
// A row is no property of its holder until something reads it, and a program sees that in the own keys. The keys of the
// rows are listed in front of the keys that the holder was made with. A copy of the holder's properties adds every row
// that is left: Object.entries() below, and Object.assign() or a spread alike. From then on the rows are listed behind
// those keys: first the ones that were read, in the order of their first reads, then the rest. So with one of the 40 as
// a row, the first lists below have it in another place, and the keys behind a copy depend on what was read.

// The 40, in the order in which finishCreation() of their holder makes them.
const methods = {
    Array: ["of", "isArray", "fromAsync"],
    Number: ["isInteger"],
    Object: ["hasOwn", "groupBy"],
    Promise: ["try"],
    RegExp: ["escape"],
    "String.prototype": [
        "toString", "valueOf", "charAt", "charCodeAt", "codePointAt", "concat", "indexOf", "lastIndexOf", "replace", "replaceAll", "repeat",
        "padStart", "padEnd", "slice", "substr", "at", "toLowerCase", "toUpperCase", "localeCompare", "toLocaleLowerCase", "toLocaleUpperCase",
        "trim", "startsWith", "endsWith", "includes", "match", "search", "matchAll", "split", "normalize", "isWellFormed", "toWellFormed",
    ],
};

// What Reflect.ownKeys() lists in a realm where nothing was read. The members that are rows on the fork's main too stand
// in front, behind at most length and name: from, isFinite, getPrototypeOf, resolve, input, anchor and their neighbours.
const keysWhenMade = {
    Array: ["from", "length", "name", "prototype", "of", "isArray", "fromAsync", "Symbol(Symbol.species)"],
    Number: [
        "length", "name", "isFinite", "isNaN", "isSafeInteger", "prototype", "EPSILON", "MAX_VALUE", "MIN_VALUE", "MAX_SAFE_INTEGER",
        "MIN_SAFE_INTEGER", "NEGATIVE_INFINITY", "POSITIVE_INFINITY", "NaN", "parseInt", "parseFloat", "isInteger",
    ],
    Object: [
        "getPrototypeOf", "setPrototypeOf", "getOwnPropertyDescriptor", "getOwnPropertyDescriptors", "getOwnPropertyNames",
        "getOwnPropertySymbols", "keys", "defineProperty", "defineProperties", "create", "seal", "freeze", "preventExtensions", "isSealed",
        "isFrozen", "isExtensible", "is", "assign", "values", "entries", "fromEntries", "length", "name", "prototype", "hasOwn", "groupBy",
    ],
    Promise: [
        "length", "name", "resolve", "reject", "race", "all", "allSettled", "any", "withResolvers", "prototype", "try",
        "Symbol(Symbol.species)",
    ],
    RegExp: [
        "input", "$_", "multiline", "$*", "lastMatch", "$&", "lastParen", "$+", "leftContext", "$`", "rightContext", "$'", "$1", "$2", "$3",
        "$4", "$5", "$6", "$7", "$8", "$9", "length", "name", "prototype", "escape", "Symbol(Symbol.species)",
    ],
    "String.prototype": [
        "length", "anchor", "big", "bold", "blink", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup",
        "toString", "valueOf", "charAt", "charCodeAt", "codePointAt", "concat", "indexOf", "lastIndexOf", "replace", "replaceAll", "repeat",
        "padStart", "padEnd", "slice", "substr", "at", "substring", "toLowerCase", "toUpperCase", "localeCompare", "toLocaleLowerCase",
        "toLocaleUpperCase", "trim", "startsWith", "endsWith", "includes", "match", "search", "matchAll", "split", "normalize", "trimStart",
        "trimLeft", "trimEnd", "trimRight", "isWellFormed", "toWellFormed", "constructor", "Symbol(Symbol.iterator)",
    ],
};

// The same behind Object.entries() of the holder, in a realm where nothing else was read: the copy has added the rows, in
// the order of their table, and the 40 are where they were. Without these lists a copy that added no row would go
// unseen, and the comparison with the realm that reads would say nothing.
const keysBehindCopy = {
    Array: ["length", "name", "prototype", "of", "isArray", "fromAsync", "from", "Symbol(Symbol.species)"],
    Number: [
        "length", "name", "prototype", "EPSILON", "MAX_VALUE", "MIN_VALUE", "MAX_SAFE_INTEGER", "MIN_SAFE_INTEGER", "NEGATIVE_INFINITY",
        "POSITIVE_INFINITY", "NaN", "parseInt", "parseFloat", "isInteger", "isFinite", "isNaN", "isSafeInteger",
    ],
    Object: [
        "length", "name", "prototype", "hasOwn", "groupBy", "getPrototypeOf", "setPrototypeOf", "getOwnPropertyDescriptor",
        "getOwnPropertyDescriptors", "getOwnPropertyNames", "getOwnPropertySymbols", "keys", "defineProperty", "defineProperties", "create",
        "seal", "freeze", "preventExtensions", "isSealed", "isFrozen", "isExtensible", "is", "assign", "values", "entries", "fromEntries",
    ],
    Promise: [
        "length", "name", "prototype", "try", "resolve", "reject", "race", "all", "allSettled", "any", "withResolvers",
        "Symbol(Symbol.species)",
    ],
    RegExp: [
        "length", "name", "prototype", "escape", "input", "$_", "multiline", "$*", "lastMatch", "$&", "lastParen", "$+", "leftContext",
        "$`", "rightContext", "$'", "$1", "$2", "$3", "$4", "$5", "$6", "$7", "$8", "$9", "Symbol(Symbol.species)",
    ],
    "String.prototype": [
        "length", "toString", "valueOf", "charAt", "charCodeAt", "codePointAt", "concat", "indexOf", "lastIndexOf", "replace", "replaceAll",
        "repeat", "padStart", "padEnd", "slice", "substr", "at", "substring", "toLowerCase", "toUpperCase", "localeCompare",
        "toLocaleLowerCase", "toLocaleUpperCase", "trim", "startsWith", "endsWith", "includes", "match", "search", "matchAll", "split",
        "normalize", "trimStart", "trimLeft", "trimEnd", "trimRight", "isWellFormed", "toWellFormed", "constructor", "anchor", "big", "bold",
        "blink", "fixed", "fontcolor", "fontsize", "italics", "link", "small", "strike", "sub", "sup", "Symbol(Symbol.iterator)",
    ],
};

// Every difference is reported, not the first alone: the lists that the engine gives are what an edit of this file needs.
const failures = [];
function shouldBe(what, actual, expected) {
    actual = JSON.stringify(actual);
    expected = JSON.stringify(expected);
    if (actual !== expected)
        failures.push(what + "\n    got      " + actual + "\n    expected " + expected);
}

// The realm of this file lists the keys and makes the copies. In the three realms that it looks at, nothing but this
// file reads, and it reads a member of a holder only where it says so.
function holdersOf(realm) {
    return {
        Array: realm.Array,
        Number: realm.Number,
        Object: realm.Object,
        Promise: realm.Promise,
        RegExp: realm.RegExp,
        "String.prototype": realm.String.prototype,
    };
}
function keysOf(holder) {
    return Reflect.ownKeys(holder).map(String);
}

const untouched = holdersOf(createGlobalObject());
let count = 0;
for (const name in methods) {
    shouldBe("the own keys of " + name + " in a realm where nothing was read", keysOf(untouched[name]), keysWhenMade[name]);
    for (const method of methods[name]) {
        ++count;
        shouldBe("whether the list for " + name + " has " + method, keysWhenMade[name].includes(method), true);
    }
}
shouldBe("the number of methods that this file reads", count, 40);

function keysBehindCopyIn(realm, readsMethodsFirst) {
    const holders = holdersOf(realm);
    const keys = { };
    for (const name in methods) {
        const holder = holders[name];
        if (readsMethodsFirst) {
            // The last one first, so that keys in the order of the reads are in no order that this file expects.
            for (const method of methods[name].toReversed())
                shouldBe("the type of " + method + " of " + name, typeof holder[method], "function");
        }
        Object.entries(holder);
        keys[name] = keysOf(holder);
    }
    return keys;
}

const copied = keysBehindCopyIn(createGlobalObject(), false);
const readAndCopied = keysBehindCopyIn(createGlobalObject(), true);
for (const name in methods) {
    shouldBe("the own keys of " + name + " behind a copy", copied[name], keysBehindCopy[name]);
    shouldBe("the own keys of " + name + " behind a read of each of its methods and a copy, against those behind a copy alone", readAndCopied[name], copied[name]);
}

if (failures.length)
    throw new Error(failures.join("\n"));
