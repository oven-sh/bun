//@ requireOptions("--useJSThreads=1")
load("./resources/harness.js", "caller relative");

// A thread fills its caches, another changes what they depend on, and the first has to notice.
function elsewhere(func) {
    new Thread(func).join();
}

let numberOfSites = 0;
function newSite(body) {
    return new Function("object", "symbol", `${body} // ${++numberOfSites}`);
}

function shouldKeepGiving(func, expected) {
    for (let i = 0; i < 5; ++i)
        shouldBe(func(), expected);
}

const symbol = Symbol();
const reads = [
    ["key", "return object.key;"],
    ["length", "return object.length;"],
    [symbol, "return object[symbol];"],
    ["key", "return { __proto__: object, read() { return super.key; } }.read();"],
    ["key", "return 'key' in object ? object.key ?? 'in' : undefined;"],
    ["value", "for (const value of { [Symbol.iterator]: () => ({ next: () => object }) }) return value;"],
];

function define(object, key, value) {
    Object.defineProperty(object, key, { value, configurable: true, writable: true });
}

for (const [key, body] of reads) {
    for (const depth of [0, 1, 3]) {
        for (const numberOfOthers of [0, 10, 200]) {
            const holder = {};
            for (let i = 0; i < numberOfOthers; ++i)
                holder["other" + i] = i;
            const chain = [holder];
            while (chain.length <= depth)
                chain.unshift(Object.create(chain[0]));
            const site = newSite(body);
            const after = (change, expected) => {
                elsewhere(change);
                shouldKeepGiving(() => site(chain[0], symbol), expected);
            };

            after(() => { }, undefined);
            after(() => { holder[key] = "added"; }, "added");
            after(() => { holder[key] = "replaced"; }, "replaced");
            after(() => Object.defineProperty(holder, key, { get: () => "getter" }), "getter");
            after(() => Object.defineProperty(holder, key, { get: () => "other getter" }), "other getter");
            after(() => define(holder, key, "value"), "value");
            after(() => { delete holder[key]; holder.inSameSlot = 1; }, undefined);
            after(() => Object.setPrototypeOf(holder, { [key]: "inherited" }), "inherited");
            after(() => Object.setPrototypeOf(holder, { [key]: "other prototype" }), "other prototype");
            after(() => define(chain[depth >> 1], key, "shadowed"), "shadowed");
        }
    }
}

{
    const read = () => "text".added;
    shouldKeepGiving(read, undefined);
    elsewhere(() => { String.prototype.added = 1; });
    shouldKeepGiving(read, 1);
    elsewhere(() => Object.defineProperty(String.prototype, "added", { get() { "use strict"; return this; } }));
    shouldKeepGiving(read, "text");
}

{
    const view = new Int8Array(3);
    const read = () => view.length;
    shouldKeepGiving(read, 3);
    elsewhere(() => view.buffer.transfer());
    shouldKeepGiving(read, 0);
    elsewhere(() => Object.defineProperty(Int8Array.prototype, "length", { get: () => 7 }));
    shouldKeepGiving(read, 7);
}

{
    const root = {};
    const prototypes = [Object.create(root), Object.create(root)];
    const countAdded = () => prototypes.filter(prototype => {
        const object = Object.create(prototype);
        object.key = 1;
        return Object.hasOwn(object, "key");
    }).length;
    shouldKeepGiving(countAdded, 2);
    elsewhere(() => Object.defineProperty(root, "key", { set() { } }));
    shouldKeepGiving(countAdded, 0);
}

{
    const holder = { set key(value) { this.seen = value; } };
    const object = { __proto__: Object.create(holder), seen: 0 };
    const store = () => {
        "use strict";
        object.seen = 0;
        object.key = 1;
        return object.seen;
    };
    shouldKeepGiving(store, 1);
    shouldKeepGiving(() => ({ __proto__: object.__proto__, seen: 0, key: 1 }).seen, 0);
    elsewhere(() => Object.defineProperty(holder, "key", { set(value) { this.seen = -value; } }));
    shouldKeepGiving(store, -1);
    elsewhere(() => Object.defineProperty(holder, "key", { set: undefined }));
    shouldKeepGiving(() => shouldThrow(store, TypeError).name, "TypeError");
    elsewhere(() => define(object.__proto__, "key", 0));
    shouldKeepGiving(store, 0);
}

{
    function Constructor() { }
    const read = () => new Constructor().key;
    shouldKeepGiving(read, undefined);
    elsewhere(() => { Constructor.prototype = { key: 1 }; });
    shouldKeepGiving(read, 1);
}
