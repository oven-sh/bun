//@ requireOptions("--useSourcePhaseImports=0")
import source from "./source-phase/source.js";
import * as assert from '../assert.js';

assert.eq(source, "source");
function isModuleSyntaxError(code) {
    try {
        checkModuleSyntax(code);
        return false;
    } catch (error) {
        return String(error).startsWith("SyntaxError");
    }
}

for (let code of [`import source x from "mod";`, `import source from from "mod";`, `import.source("mod")`])
    assert.truthy(isModuleSyntaxError(code));
assert.eq(Object.getPrototypeOf(WebAssembly.Module), Function.prototype);
assert.eq(Object.getPrototypeOf(WebAssembly.Module.prototype), Object.prototype);
