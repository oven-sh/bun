import * as assert from '../assert.js';

// The message of a parse error quotes a name whole, with the NULs in it (FailureHelper::makeString, wasm/WasmParser.h).
// An import's module and field reach the message as String, an export's name as AtomString.

const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

const importOfMissingType = new Uint8Array([
    ...header,
    0x02, 0x0b, 0x01, // Import section: one import
    0x03, 0x61, 0x00, 0x62, // module "a\0b"
    0x03, 0x63, 0x00, 0x64, // field "c\0d"
    0x00, 0x00, // a function of type 0, which the module does not have
]);
assert.throws(() => new WebAssembly.Module(importOfMissingType), WebAssembly.CompileError,
    "invalid function signature for 0th Import, 0 is out of range of 0 in module 'a\u0000b' field 'c\u0000d'");

const duplicateExport = new Uint8Array([
    ...header,
    0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // Type section: (func)
    0x03, 0x02, 0x01, 0x00, // Function section: one function of type 0
    0x07, 0x0d, 0x02, // Export section: two exports
    0x03, 0x61, 0x00, 0x62, 0x00, 0x00, // "a\0b": function 0
    0x03, 0x61, 0x00, 0x62, 0x00, 0x00, // "a\0b" again
]);
assert.throws(() => new WebAssembly.Module(duplicateExport), WebAssembly.CompileError,
    "duplicate export: 'a\u0000b'");
