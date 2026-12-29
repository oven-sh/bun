const sloppy = `globalThis.seen = (function () { return typeof this; })();\n`;

/** Files without a word of either module system, below a package.json of that type: what `import *` of them finds, and whether their code is sloppy. */
export const cases: [type: string | undefined, file: string, output: string][] = [];
for (const type of ["commonjs", "module", undefined]) {
  for (const extension of ["mjs", "mts"]) cases.push([type, `file.${extension}`, "[] undefined"]);
}

export const filesOf = (type: string | undefined, file: string) => ({
  "package.json": JSON.stringify({ type }),
  [file]: sloppy,
  "main.js": `import(${JSON.stringify("./" + file)}).then(it => console.log(JSON.stringify(Object.keys(it)), globalThis.seen));\n`,
  "static.mjs": `import * as it from ${JSON.stringify("./" + file)};\nconsole.log(JSON.stringify(Object.keys(it)), globalThis.seen);\n`,
});
