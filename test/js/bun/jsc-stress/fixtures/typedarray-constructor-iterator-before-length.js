// @bun
function assert(actual, expected) {
    if (actual !== expected)
        throw new Error("Expected " + expected + " but got " + actual);
}

var log = [];
var obj = { length: 0 };
Object.setPrototypeOf(obj, new Proxy({}, {
    get(target, key, receiver) {
        log.push(String(key));
        if (key === Symbol.iterator)
            obj.length = 3;
        return Reflect.get(target, key, receiver);
    }
}));
var fromPrototype = new Int16Array(obj);
assert(fromPrototype.length, 3);
assert(log.join(","), "Symbol(Symbol.iterator),0,1,2");

var order = [];
var arrayLike = {
    get length() {
        order.push("length");
        return 2;
    },
    get 0() {
        order.push("0");
        return 4;
    },
    get 1() {
        order.push("1");
        return 5;
    },
};
Object.defineProperty(arrayLike, Symbol.iterator, {
    get() {
        order.push("iterator");
        return undefined;
    }
});
var fromLength = new Uint8Array(arrayLike);
assert(fromLength.length, 2);
assert(fromLength[0], 4);
assert(fromLength[1], 5);
assert(order.join(","), "iterator,length,0,1");

var iteratorOrder = [];
var iterable = {
    get length() {
        iteratorOrder.push("length");
        return 99;
    },
    [Symbol.iterator]() {
        iteratorOrder.push("iterator");
        var n = 0;
        return {
            next() {
                if (n === 2)
                    return { done: true };
                return { value: n++, done: false };
            }
        };
    }
};
var fromIterator = new Uint8Array(iterable);
assert(fromIterator.length, 2);
assert(fromIterator[0], 0);
assert(fromIterator[1], 1);
assert(iteratorOrder.join(","), "iterator");

assert(new Uint8Array([7, 8, 9]).join(","), "7,8,9");
