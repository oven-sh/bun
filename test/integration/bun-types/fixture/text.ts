import { expectType } from "./utilities";

import text, * as textModule from "./notes.txt";

expectType(text).is<string>();

// `import * as` of a text file is the module namespace object, and the text is its `default`.
expectType(textModule.default).is<string>();
textModule satisfies object;
// @ts-expect-error
textModule satisfies string;

export * as notes from "./notes.txt";

declare const imported: typeof import("./notes.txt");
expectType(imported.default).is<string>();

const dynamic = await import("./notes.txt");
expectType(dynamic.default).is<string>();
