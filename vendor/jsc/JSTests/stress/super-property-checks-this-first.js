function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

let events = [];
function log(value) {
    events.push("evaluated");
    return value;
}

class Base { }
Base.prototype.x = 1;
Base.prototype.y = 2;

const classes = [
    class extends Base { constructor() { super[log("x")] = 1; super(); } },
    class extends Base { constructor() { super.x = log(1); super(); } },
    class extends Base { constructor() { super[log("x")] += 1; super(); } },
    class extends Base { constructor() { super[log("x")] ??= 1; super(); } },
    class extends Base { constructor() { super[log("x")]++; super(); } },
    class extends Base { constructor() { ++super[log("x")]; super(); } },
    class extends Base { constructor() { super[super()] = 1; } },
    class extends Base { constructor() { super.x = super(); } },
    class extends Base { constructor() { (() => { super[super()] = 1; })(); } },
    class extends Base { constructor() { [super[log("x")]] = [1]; super(); } },
    class extends Base { constructor() { for (super[log("x")] of [1]); super(); } },
    class extends Base { constructor() { delete super[log("x")]; super(); } },
];

const working = class extends Base {
    constructor() {
        super();
        super.x = 1;
        super[log("y")] = 2;
        super.x++;
        (() => { super.y += 1; })();
        let error;
        try {
            delete super.x;
        } catch (caught) {
            error = caught;
        }
        shouldBe(error instanceof ReferenceError, true);
    }
};

for (let i = 0; i < testLoopCount; ++i) {
    const constructor = classes[i % classes.length];
    events = [];
    let error;
    try {
        new constructor;
    } catch (caught) {
        error = caught;
    }
    shouldBe(error instanceof ReferenceError, true);
    shouldBe(events.length, 0);

    const object = new working;
    shouldBe(object.x, 2);
    shouldBe(object.y, 3);
}
