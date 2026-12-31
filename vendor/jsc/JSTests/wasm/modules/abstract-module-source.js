//@ requireOptions("--useSourcePhaseImports=1")
import * as assert from '../assert.js';

const AbstractModuleSource = Object.getPrototypeOf(WebAssembly.Module);
assert.eq(globalThis.AbstractModuleSource, undefined);
assert.eq(AbstractModuleSource.name, "AbstractModuleSource");
assert.eq(AbstractModuleSource.length, 0);
assert.eq(Object.getPrototypeOf(AbstractModuleSource), Function.prototype);
assert.eq(Object.getPrototypeOf(WebAssembly.Module.prototype), AbstractModuleSource.prototype);
assert.eq(Object.getPrototypeOf(AbstractModuleSource.prototype), Object.prototype);
assert.eq(AbstractModuleSource.prototype.constructor, AbstractModuleSource);
assert.throws(() => AbstractModuleSource(), TypeError, "%AbstractModuleSource% should not be called directly");
assert.throws(() => new AbstractModuleSource, TypeError, "%AbstractModuleSource% should not be called directly");
assert.throws(() => Reflect.construct(AbstractModuleSource, [], Array), TypeError, "%AbstractModuleSource% should not be called directly");

const { get, set } = Object.getOwnPropertyDescriptor(AbstractModuleSource.prototype, Symbol.toStringTag);
assert.eq(set, undefined);
assert.eq(get.name, "get [Symbol.toStringTag]");
const module = new WebAssembly.Module(read("./sum.wasm", "binary"));
assert.eq(get.call(module), "WebAssembly.Module");
assert.truthy(module instanceof AbstractModuleSource);
for (let value of [undefined, null, 1, "string", {}, WebAssembly.Module.prototype, AbstractModuleSource.prototype, new WebAssembly.Instance(module)])
    assert.eq(get.call(value), undefined);

const other = createGlobalObject();
assert.truthy(Object.getPrototypeOf(other.WebAssembly.Module) !== AbstractModuleSource);
