# Prettier's tests

`bun fmt` prints what [Prettier](https://github.com/prettier/prettier) prints. `bundle.zst` holds the inputs in Prettier's `tests/format`, unchanged, and the checks that Prettier makes on them. One file after the other, compressed with zstd: see `../bundle.ts`. `sync.ts` writes it, and `version.json` says from which commit. Prettier is under the MIT license: `LICENSE`.

`sync.ts` runs every `format.test.js` with Prettier's own runner, in which a check takes a note instead of running. For each input and set of options it writes `<directory>/__snapshots__/<number>.case`, with tabs between the fields:

```
title	comment.js - {"semi":false}
input	js/arrows/comment.js
filepath	js/arrows/comment.js
option	semi	false
check	snapshot	babel
check	same output, other parser	typescript
check	must reject	acorn
check	second format	babel

<the expected output>
```

`filepath` is missing where Prettier passes none. `plugin` names the language of a plugin that the test loads: the runner goes without it, and `format.test.ts` runs these cases with it. An input that is not a file of Prettier is in `<directory>/snippets`. One check is our own: `inferred parser` formats the input without `parser`, where Prettier would infer the snapshot's. One of Prettier's is left out: `ast compare` reads the input and the output with Prettier's parsers, so it passes whenever the output is Prettier's.

```sh
# The files, to look at them or to run them from a directory
bun test/cli/format/prettier/sync.ts --extract "" /tmp/prettier-fixtures
bun test/cli/format/prettier/sync.ts --extract js/arrows /tmp/prettier-fixtures
# Another version of Prettier
bun test/cli/format/prettier/sync.ts <path to a checkout at the tag, after `yarn install` in it>
# In a debug or a canary build of Bun: all of Prettier's checks on all of them
zstd -dc test/cli/format/prettier/bundle.zst > /tmp/prettier.txt
bun bd format --run-prettier-tests /tmp/prettier.txt [--languages=js,jsx,..] [--filter=text] [--table] [--report=dir]
bun bd test test/cli/format/conformance.test.ts
```

The runner is the crate `bun_format_conformance` (`src/format/conformance`): it says what is checked, and what is left out and why.

`expected.txt` is what it printed when the file was last written: the checks that fail, the totals, and what is not run and why. The test is red if a check fails that is not in it, or if what is not run is not what it says. A check that needs the output for a snapshot that has none counts as failed and has no line. A check that is in it and passes by now is no reason to be red, so a fix need not come with the file. To write it again:

```sh
bun bd format --run-prettier-tests /tmp/prettier.txt > test/cli/format/prettier/expected.txt
```
