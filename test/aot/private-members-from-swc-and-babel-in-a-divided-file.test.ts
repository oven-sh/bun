// The compiler divides a JavaScript file of 4 MB or more into parts, which threads compile at the same time. `--aot-testing=LowersInParts`
// makes it divide every file. A private field that SWC or Babel 7.14 to 7.23 has compiled is read and stored by helpers that can be in
// another part than the class.
import { describe, expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { slot, spawned, unsupported } from "./harness/commands";
import { test } from "./harness/default-timeout";
import { withoutDebugInformation } from "./harness/without-debug-information";

const env = { ...bunEnv, NO_COLOR: "1" };

const helpers = `
function _checkPrivateRedeclaration(obj, privateCollection) { if (privateCollection.has(obj)) { throw new TypeError("Cannot initialize the same private elements twice on an object"); } }
function _classApplyDescriptorGet(receiver, descriptor) { if (descriptor.get) { return descriptor.get.call(receiver); } return descriptor.value; }
function _classApplyDescriptorSet(receiver, descriptor, value) { if (descriptor.set) { descriptor.set.call(receiver, value); } else { if (!descriptor.writable) { throw new TypeError("attempted to set read only private field"); } descriptor.value = value; } }
function _classExtractFieldDescriptor(receiver, privateMap, action) { if (!privateMap.has(receiver)) { throw new TypeError("attempted to " + action + " private field on non-instance"); } return privateMap.get(receiver); }
function _classPrivateFieldGet(receiver, privateMap) { var descriptor = _classExtractFieldDescriptor(receiver, privateMap, "get"); return _classApplyDescriptorGet(receiver, descriptor); }
function _classPrivateFieldSet(receiver, privateMap, value) { var descriptor = _classExtractFieldDescriptor(receiver, privateMap, "set"); _classApplyDescriptorSet(receiver, descriptor, value); return value; }
function _classPrivateFieldInitSpec(obj, privateMap, value) { _checkPrivateRedeclaration(obj, privateMap); privateMap.set(obj, value); }
function _classPrivateMethodInitSpec(obj, privateSet) { _checkPrivateRedeclaration(obj, privateSet); privateSet.add(obj); }
function _classPrivateMethodGet(receiver, privateSet, fn) { if (!privateSet.has(receiver)) { throw new TypeError("attempted to get private field on non-instance"); } return fn; }
function _classCheckPrivateStaticAccess(receiver, classConstructor) { if (receiver !== classConstructor) { throw new TypeError("Private static access of wrong provenance"); } }
function _classCheckPrivateStaticFieldDescriptor(descriptor, action) { if (descriptor === undefined) { throw new TypeError("attempted to " + action + " private static field before its declaration"); } }
function _classStaticPrivateFieldSpecGet(receiver, classConstructor, descriptor) { _classCheckPrivateStaticAccess(receiver, classConstructor); _classCheckPrivateStaticFieldDescriptor(descriptor, "get"); return _classApplyDescriptorGet(receiver, descriptor); }
`;

const classOf = (name: string) => `
var _field${name} = new WeakMap(), _accessor${name} = new WeakMap(), _method${name} = new WeakSet();
class ${name} {
  constructor(value) {
    _classPrivateMethodInitSpec(this, _method${name});
    _classPrivateFieldInitSpec(this, _accessor${name}, { get: get${name}, set: set${name} });
    _classPrivateFieldInitSpec(this, _field${name}, { writable: true, value: void 0 });
    _classPrivateFieldSet(this, _field${name}, value);
  }
  read() { return _classPrivateFieldGet(this, _field${name}); }
  add(value) { _classPrivateFieldSet(this, _field${name}, _classPrivateFieldGet(this, _field${name}) + value); return this; }
  step() { var _this$field; return _classPrivateFieldSet(this, _field${name}, (_this$field = _classPrivateFieldGet(this, _field${name}), ++_this$field)), _this$field; }
  call(value) { return _classPrivateMethodGet(this, _method${name}, method${name}).call(this, value); }
  access(value) { _classPrivateFieldSet(this, _accessor${name}, value); return _classPrivateFieldGet(this, _accessor${name}); }
  static made() { return _classStaticPrivateFieldSpecGet(${name}, ${name}, _static${name}); }
}
var _static${name} = { writable: true, value: "${name}" };
function method${name}(value) { return _classPrivateFieldGet(this, _field${name}) * value; }
function get${name}() { return _classPrivateFieldGet(this, _field${name}) + 100; }
function set${name}(value) { _classPrivateFieldSet(this, _field${name}, value); }
`;

const names = ["A", "B", "C", "D", "E", "F"];
const uses = names
  .map(
    name =>
      `one = new ${name}(1); console.log(one.read(), one.add(2).read(), one.step(), one.call(5), one.access(7), ${name}.made());`,
  )
  .join("\n");
const stdout = names.map(name => `1 3 4 20 107 ${name}\n`).join("");

// SWC writes the same helpers under other names.
const toNamesOfSwc = (text: string) =>
  text.replace(/\b_c[a-zA-Z]+\b/g, name => name.replace(/[A-Z]/g, letter => "_" + letter.toLowerCase()));

describe.skipIf(!!unsupported)("private members of a file that is compiled in parts", () => {
  for (const [tool, write] of Object.entries({ Babel: (text: string) => text, SWC: toNamesOfSwc })) {
    test(`as ${tool} writes them`, () =>
      slot(async () => {
        const source = write(helpers + names.map(classOf).join("") + `var one;\n${uses}\n`);
        using dir = tempDir("aot-private-members-in-parts", { "main.js": source });
        const outfile = join(String(dir), isWindows ? "main.exe" : "main");
        const flags = ["--compile", "--aot", "--aot-testing=LowersInParts", ...withoutDebugInformation];
        const build = await spawned([bunExe(), "build", ...flags, "main.js", "--outfile", outfile], String(dir), env);
        expect({ stderr: build.stderr, exitCode: build.exitCode }).toEqual({ stderr: "", exitCode: 0 });
        const { stdout: printed, stderr, exitCode } = await spawned([outfile], String(dir), env);
        expect({ printed, stderr, exitCode }).toEqual({ printed: stdout, stderr: "", exitCode: 0 });
      }));
  }
});
