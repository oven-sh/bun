// require() answers the value of a file of data: its default export, the one value that the file has for every import and every require(). Where both name the file, every key of it stays an export.
// A form of the file under its own type has that value too. A form under another type is asked of the loader: require() answers its namespace object once an import has loaded it.
// A file that stands for a string answers `{ default }`, held or not.
// RUN(BOTH): link
// BOTH: module {{*}}both.json" kind=Data requireResult=DefaultExport {{*}}exports=[{name="a" variable=[[a]]}, {name="default"
// RUN(CALL): link
// CALL: module {{*}}later.toml" kind=Data requireResult=DefaultExport
// RUN(TYPED): link
// TYPED: module {{*}}typed.json" kind=Data requireResult=DefaultExport {{*}}exports=[{name="a" variable=[[a]]}, {name="default"
// RUN(FORM): link
// FORM: module {{*}}typed.json?text" displayPath="typed.json" kind=Data flags=[LoaderReturnsNamespace] requireResult=NamespaceIfImported
// RUN(OWN): link
// OWN: module {{*}}own.json" displayPath="own.json" kind=Data requireResult=DefaultExport
// OWN: module {{*}}own.json?json" displayPath="own.json" kind=Data requireResult=DefaultExport
// RUN(TEXT): link
// TEXT: module {{*}}note.txt" kind=Data body=
// RUN(IMPORTED): link
// IMPORTED: module {{*}}imported.json" kind=Data requireResult=DefaultExport {{*}}exports=[{name="a" variable=[[whole]] isOmitted=true}, {name="default" variable=[[whole]]}]
// RUN(REQUIRED): link
// REQUIRED: module {{*}}required.json" kind=Data requireResult=DefaultExport {{*}}exports=[{name="a" variable=[[whole]] isOmitted=true}, {name="default" variable=[[whole]]}]

// FILE: main.mjs
import both from "./both.json";
import imported from "./imported.json";
import note from "./note.txt";
import typed from "./typed.json";
import typedAsText from "./typed.json" with { type: "text" };
import own from "./own.json";
import ownTyped from "./own.json" with { type: "json" };
export const all = [both, imported, note, require("./both.json"), require("./required.json"), require("./note.txt")];
export const underTwoTypes = [typed, typedAsText, require("./typed.json")];
export const underItsOwnType = [own, ownTyped, require("./own.json")];
export const later = () => [import("./later.toml"), require("./later.toml")];

// FILE: both.json
{ "a": 1 }

// FILE: typed.json
{ "a": 1 }

// FILE: own.json
{ "a": 1 }

// FILE: imported.json
{ "a": 1 }

// FILE: required.json
{ "a": 1 }

// FILE: later.toml
a = 1

// FILE: note.txt
text
