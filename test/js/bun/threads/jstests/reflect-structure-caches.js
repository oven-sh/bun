//@ requireOptions("--useJSThreads=1")
load("./resources/reshaping.js", "caller relative");

// What a reader finds out about one structure is not cached for the next.
let object = {}, next = "";
race(300, round => {
    object = {};
    for (let i = 0; i < 10; ++i) {
        next = `r${round}_${i}`;
        object[next] = i;
        shouldBe(Object.keys(object).length, i + 1);
        shouldBe(Reflect.ownKeys(object).length, i + 1);
        shouldBe(Object.entries(object)[i][0], next);
    }
}, () => {
    const o = object, key = next;
    Object.hasOwn(o, key);
    Object.entries(o);
    Reflect.ownKeys(o);
    if (Object.keys(o).includes(key))
        assert(Object.hasOwn(o, key));
});

const toString = Object.prototype.toString;
race(1000, round => {
    const prototype = { ["u" + round]: 1 };
    object = Object.create(prototype);
    const holder = round & 1 ? prototype : object;
    for (const tag of ["A", "B"]) {
        holder[Symbol.toStringTag] = tag;
        shouldBe(toString.call(object), `[object ${tag}]`);
        holder.toJSON = () => tag;
        shouldBe(JSON.stringify(object), `"${tag}"`);
    }
    delete holder[Symbol.toStringTag];
    shouldBe(toString.call(object), "[object Object]");
    delete holder.toJSON;
    shouldBe(JSON.stringify(object), "{}");
}, index => index & 1 ? JSON.stringify(object) : toString.call(object));
