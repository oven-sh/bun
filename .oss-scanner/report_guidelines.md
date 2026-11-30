# How we would like reports written

## Layout and length

Under one page, not counting code and logs. These sections, in this order: Summary, Attacker, Reproduction, Root cause, Fix.

Start the title with the API or command, then say what happens: `Bun.serve: out-of-bounds write on a chunk size that overflows`.

## What every report should state

- **Summary**: two or three sentences. What the attacker sends, and what they get.
- **Attacker**: where they stand (remote client, remote server, package author, web page, local user), which bytes they control, and every option of the victim that is not the default.
- **Reproduction**: one self-contained `.ts` file where possible, with the victim's code and the attacker's data clearly apart, and the exact command. It runs the victim in a child process with a deadline, and prints `VULNERABLE` or `OK` as its last line.
- The result with `bun-debug` (the commit, and the ASan report or panic, cut to the frames that matter) and with `bun-canary` and the release `bun` (the `--revision` of each, and what happened).
- For a `node:*` module or a Web API, what `node` does with the same input.
- For a broken guarantee, the sentence of `docs/` or of the specification that makes it.
- **Root cause**: `file:line`, the invariant that is broken, and other places with the same pattern.
- The platforms affected, and which of them the reproducer was run on.

## Style

Markdown. Short, plain sentences. One root cause per report. Tell what was observed apart from what was inferred. No CVSS vector and no general background on the bug class.
