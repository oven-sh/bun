// bun Tools/Scripts/check-built-in-names-are-static-atoms.ts
//
// Fails where a built-in of Source/JavaScriptCore/runtime adds a function under a name that it gives as text:
// JSC_NATIVE_FUNCTION("name"_s, ..) and the macros beside it. Every realm that is made looks such a name up in the atom
// table of the process, under a lock of the table. A name of Identifiers:: is an address: a static atom (an entry of
// Source/WTF/wtf/text/AtomStrings.yaml), a symbol or a private name.
//
// Upstream has no such line in runtime/. This fork makes methods with their holder that upstream has as rows of static
// tables (JSTests/BUN-TEST-DIFFERENCES.md, section A17), and a row needs no name in the code: that is where one comes in.
// Needs no build.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const runtime = join(root, "Source/JavaScriptCore/runtime");

// JSC_NATIVE_FUNCTION, JSC_NATIVE_INTRINSIC_FUNCTION, JSC_NATIVE_GETTER, JSC_NATIVE_INTRINSIC_GETTER and
// JSC_BUILTIN_FUNCTION, each of them also with _WITHOUT_TRANSITION, and the first character of the name that it is given.
const addedFunction = /\bJSC_(?:NATIVE|BUILTIN)_\w+\(\s*([^\s,)])/g;

let functions = 0;
const givenAsText: string[] = [];
for (const name of readdirSync(runtime).sort()) {
  if (!/\.(?:cpp|h)$/.test(name)) continue;
  const file = join(runtime, name);
  // Without comments, and with every line where it was.
  const code = readFileSync(file, "utf8")
    .replace(/\/\*[^]*?\*\//g, comment => comment.replace(/[^\n]/g, " "))
    .replace(/\/\/.*$/gm, "");
  for (const match of code.matchAll(addedFunction)) {
    ++functions;
    if (match[1] === '"') givenAsText.push(`${relative(root, file)}:${code.slice(0, match.index).split("\n").length}`);
  }
}

for (const place of givenAsText) {
  console.log(`${place}: this name is given as text. Give it an entry in Source/WTF/wtf/text/AtomStrings.yaml and write Identifiers::<name>Atom().`);
}
console.log(`built-in names: ${functions} functions, ${givenAsText.length} with a name given as text`);
// The built-ins add several hundred functions with these macros. Next to none means that the macros have other names
// now, and that this checks nothing.
if (functions < 100) {
  console.log(`Only ${functions} functions were found in ${relative(root, runtime)}. Look at how the built-ins add their functions now.`);
  process.exit(1);
}
process.exit(givenAsText.length ? 1 : 0);
