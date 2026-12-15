// `require()` of a file of data asks what an import has made of the file: the forms under a type first, those under "json" last, and then the file itself, which answers where the
// loader holds none of them. The file and a form under its own type answer their value, the default export. A form under another type answers its namespace object, and so does a file
// that only a require() names beside such a form. A member of the value is read off the object: a store through what `require()` answers shows there. What no `require()` names keeps
// its one answer.

// RUN(SHAPE): lower
// SHAPE: [[first]] = RequireModule module=[[m1]] referrer=[[main]] specifier="./data.json" [onlyIfImported]
// SHAPE-NEXT: [[isFirstAbsent]] = TypeTest [[first]] testedType=undefined
// SHAPE-NEXT: Branch [[isFirstAbsent]] -> taken [[next]](), notTaken [[done]]([[first]])
// SHAPE-NEXT: [[next]]():
// SHAPE-NEXT: [[second]] = RequireModule module=[[m2]] referrer=[[main]] specifier="./data.json" [onlyIfImported]
// SHAPE-NEXT: [[isSecondAbsent]] = TypeTest [[second]] testedType=undefined
// SHAPE-NEXT: Branch [[isSecondAbsent]] -> taken [[last]](), notTaken [[done]]([[second]])
// SHAPE-NEXT: [[last]]():
// SHAPE-NEXT: [[read]] = RequireModule module=[[m3]] referrer=[[main]] specifier="./data.json"
// SHAPE-NOT: onlyIfImported
// SHAPE: Jump -> next [[done]]([[read]])
// SHAPE-NEXT: [[done]]([[answer]]):

// RUN(TEXT): link
// TEXT: module [[text]] path="{{*}}data.json?text" displayPath={{*}}requireResult=NamespaceIfImported
// TEXT-NOT: = RequireModule {{*}}specifier="./data.json"
// TEXT: = RequireModule module=[[text]] {{*}}specifier="./data.json" [onlyIfImported]

// RUN(JSON): link
// JSON: module [[json]] path="{{*}}data.json?json" displayPath={{*}}requireResult=DefaultExport {{*}}exports=[{name="a"{{*}}{name="default"{{*}}{name="list"
// JSON: = RequireModule {{*}}specifier="./data.json" [onlyIfImported]
// JSON: = RequireModule module=[[json]] {{*}}specifier="./data.json" [onlyIfImported]

// RUN(ITSELF): link
// ITSELF: module [[file]] path="{{*}}data.json" displayPath={{*}}requireResult=NamespaceIfImported {{*}}exports=[{name="a" variable=[[a]]}, {name="default" variable=[[whole]]}, {name="list" variable=[[list]]}]
// ITSELF-COUNT-2: specifier="./data.json" [onlyIfImported]
// ITSELF: = RequireModule module=[[file]] {{*}}specifier="./data.json"

// RUN(UNTYPED): link
// UNTYPED: module [[plain]] path="{{*}}plain.json" displayPath={{*}}requireResult=DefaultExport {{*}}exports=[{name="a" variable=[[a]]}, {name="default" variable=[[whole]]}]
// UNTYPED: module [[typed]] path="{{*}}plain.json?json" displayPath={{*}}requireResult=DefaultExport
// UNTYPED-NOT: = RequireModule {{*}}specifier="./plain.json"
// UNTYPED: = RequireModule module=[[typed]] {{*}}specifier="./plain.json" [onlyIfImported]
// UNTYPED: = RequireModule module=[[plain]] {{*}}specifier="./plain.json"
// UNTYPED-NOT: onlyIfImported

// RUN(ALONE): link
// ALONE: module {{*}}path="{{*}}alone.json" displayPath={{*}}requireResult=DefaultExport
// ALONE-NOT: name="sign"

// RUN(MEMBERS): lower
// MEMBERS-NOT: string="of the held file"
// MEMBERS: = PropGet {{*}}key="mark"
// MEMBERS-NOT: key="sign"
// MEMBERS: = String string="of the file alone"
// MEMBERS-NOT: key="sign"
// MEMBERS-NOT: string="of the held file"

// FILE: main.mjs
import typed from "./data.json" with { type: "json" };
import text from "./data.json" with { type: "text" };
import held from "./held.json" with { type: "json" };
import plain from "./plain.json";
import plainTyped from "./plain.json" with { type: "json" };
import alone from "./alone.json" with { type: "json" };
export const imported = [typed, text, plain, plainTyped];
export const required = [require("./data.json"), require("./held.json"), require("./plain.json"), require("./required.json")];
export const members = [held.mark, alone.sign];

// FILE: data.json
{ "a": 1, "list": [1, 2] }

// FILE: held.json
{ "mark": "of the held file" }

// FILE: plain.json
{ "a": 1 }

// FILE: required.json
{ "a": 1 }

// FILE: alone.json
{ "sign": "of the file alone" }
