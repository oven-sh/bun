# Inputs of our own

Small programs on which `bun fmt` once differed from Prettier, and which no test of Prettier or of oxfmt has: most were found in real code. They are in the form of oxfmt's tests (`../oxfmt/README.md`), as plain files:

- `cases/**/<name>.input`: the input. `<name>` says what language it is. `.input` keeps everything else from taking it for code.
- `<name>.prettier.snap`: what Prettier prints, which is what `bun fmt` has to print.
- `<name>.snap`: what oxfmt prints, which is what it has to print for whoever has an `.oxfmtrc.json`. Where it does not yet, the file is called `<name>.snap.todo` and is not compared.
- Four `.snap` are oxfmt 0.75.0's, not 0.72.0's: `calls/short-regular-expression-that-is-not-ascii.ts`, `calls/short-name-that-is-not-ascii.ts`, `names/short-argument-that-is-wide.ts` and `jsdoc/type-that-is-not-ascii.js`. oxfmt counted bytes there up to 0.74. Since 0.75 it counts columns, and UTF-16 units for a type in a JSDoc comment (oxc-project/oxc#28098), and so does `bun fmt`. `sync.ts` has the list, and writes a `.snap` only with the version of oxfmt that it is of: run it once with each.
- `options.json`: the sets of options for the inputs of a directory. Each is run at `printWidth` 80 and 100 too.
- `comment-owners.txt`: the node that Prettier attaches each comment of the JavaScript and TypeScript inputs to. `comment-owners.ts` writes it, and `../conformance.test.ts` compares it with `bun fmt --debug-comments`.

To add one, write the input and run `sync.ts`, which asks both:

```sh
bun test/cli/format/own/sync.ts <directory with node_modules/prettier> <directory with node_modules/.bin/oxfmt>
```

**Nothing here fails**, so there is no list of what is expected to: `../conformance.test.ts` wants no line that starts with `FAIL`. An input comes in the commit that makes `bun fmt` print what Prettier prints for it. If the runner says `FAIL oxfmt` for it, rename its `.snap` to `.snap.todo`.

**What `bun fmt` prints differently on purpose is not here.** Where what Prettier or oxfmt prints means something else than the input, `bun fmt` prints the right thing. Such an input is a row in `../format.test.ts`, with what `bun fmt` prints and what the tool prints.
