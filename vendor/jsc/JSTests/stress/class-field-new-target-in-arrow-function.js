function shouldBe(actual, expected) {
    if (actual !== expected)
        throw new Error(`bad value: ${String(actual)}, expected: ${String(expected)}`);
}

function shouldThrow(func, errorType) {
    let error;
    try {
        func();
    } catch (e) {
        error = e;
    }
    if (!(error instanceof errorType))
        throw new Error(`Expected ${errorType.name}, got ${String(error)}`);
}

const inArrow = () => new (class { field = new.target; })().field;
const inNestedArrow = () => (() => new (class { field = new.target; })().field)();
const ofStaticField = () => (class { static field = new.target; }).field;
const ofStaticBlock = () => { let result = 1; class C { static { result = new.target; } } return result; };
const ofArrowInStaticBlock = () => { let result = 1; class C { static { result = (() => new.target)(); } } return result; };
const ofPrivateField = () => new (class { #field = new.target; get() { return this.#field; } })().get();
const ofDerivedClass = () => { class Base { } return new (class extends Base { field = new.target; })().field; };
const ofArrowInField = () => new (class { field = () => new.target; })().field();
const ofEval = () => new (class { field = eval("new.target"); })().field;
function Constructor() { return [(() => new (class { field = new.target; })().field)(), (() => new.target)()]; }
function Computed() { return { name: (() => Object.keys(new (class { [typeof new.target] = 1; })())[0])() }; }

for (let i = 0; i < testLoopCount; ++i) {
    for (const function_ of [inArrow, inNestedArrow, ofStaticField, ofStaticBlock, ofArrowInStaticBlock, ofPrivateField, ofDerivedClass, ofArrowInField])
        shouldBe(function_(), undefined);
    const made = new Constructor();
    shouldBe(made[0], undefined);
    shouldBe(made[1], Constructor);
    shouldBe(new Computed().name, "function");
}
shouldBe(ofEval(), undefined);
