Thirteen small applications, each written in JavaScript (`x/e-<name>.mjs`) and ported to Go (`go/<name>/main.go`), to compare a compiled Bun program with tuned Go on one core.

- Run one in JavaScript from this folder: `bun x/e-btree.mjs`. It prints `{ ms, rss, sum }` for the timed region.
- `go/build.sh [name...]` profiles each Go program and builds it with PGO and `GOAMD64=v3`; `go/measure.py` runs the builds with `GOMAXPROCS=1` and writes `go/results.txt`, checking that every sum matches the JavaScript one (`BUN` names the Bun to run).
- lzw, matrix and trie read `data/code.js` (about 246 KB of JavaScript source); trie also reads `data/a.html` (1.5 MB of HTML). They are not included: any text of that size gives comparable work, but other sums. The Go programs read them from `$APPS_DIR/data`.
