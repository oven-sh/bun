//@ runDefault

// The strings that name properties are in one table for the process, and the symbols of Symbol.for() in one registry.
// A key that is cut out of a long string is a flat string that shares the characters of the long one. The name that is
// made of such a key has characters of its own (AtomStringImpl::ownsCharacters()): were the key's own string the name,
// the long string would live for as long as any thread used the name. A collection counts for each string the
// characters that it holds, and a snapshot of the heap has that count for every cell. For the name it is no more than
// for a string of its text alone. A name that shared the long string would count a part of it, as the key does.

const length = 1024 * 1024;

// The bytes that a collection counts for a cell: the cell and the memory outside the heap that it holds.
function bytesCountedFor(cell) {
    const { nodes } = JSON.parse(generateHeapSnapshotForGCDebugging());
    // addressOf() answers with a number that has the bits of the address.
    const address = "0x" + new BigUint64Array(new Float64Array([addressOf(cell)]).buffer)[0].toString(16);
    // A node has seven fields. The second is the count, the sixth the address of the cell.
    for (let i = 0; i < nodes.length; i += 7) {
        if (nodes[i + 5] === address)
            return nodes[i + 1];
    }
    throw new Error("the snapshot has no cell at " + address);
}

const ways = {
    "object[key] = value": (object, key) => { object[key] = 1; },
    "object[key]": (object, key) => object[key],
    "key in object": (object, key) => key in object,
    "Object.getOwnPropertyDescriptor(object, key)": (object, key) => Object.getOwnPropertyDescriptor(object, key),
    "delete object[key]": (object, key) => delete object[key],
    "Object.defineProperty(object, key, {})": (object, key) => Object.defineProperty(object, key, { value: 1 }),
    "({ [key]: value })": (object, key) => ({ [key]: 1 }),
    "Symbol.for(key)": (object, key) => { object.symbol = Symbol.for(key); },
};

Object.keys(ways).forEach((way, index) => {
    const long = "a".repeat(length);
    // A text that no other way has, so nothing has made a name of it.
    const key = long.slice(1000, 1040 + index);
    // A Map asks for the hash of its key. That makes the key a flat string, which shares the characters of the long one.
    new Map().set(key, 0);
    if (bytesCountedFor(key) < length / 256)
        throw new Error(way + ": the key shares no long string");

    const object = {};
    ways[way](object, key);

    // The name of a property of the same text, which is made of other characters, is the string that the engine has for
    // the text. The description of the symbol is the string of the symbol.
    const text = "a".repeat(key.length);
    const name = object.symbol ? object.symbol.description : Object.keys(JSON.parse('{"' + text + '":0}'))[0];
    if (name !== text)
        throw new Error(way + ": the name is " + name);
    const bytesOfName = bytesCountedFor(name);
    const bytesOfText = bytesCountedFor(text);
    if (bytesOfName > bytesOfText)
        throw new Error(way + ": the name counts " + bytesOfName + " bytes, a string of its text alone " + bytesOfText);
});
