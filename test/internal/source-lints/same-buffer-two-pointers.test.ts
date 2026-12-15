import { file } from "bun";
import { expect, test } from "bun:test";
import { realpathSync } from "fs";
import path from "path";
import { globAllSources } from "../../../scripts/glob-sources.ts";

// `f(buf.as_mut_ptr(), buf.as_ptr())` passes one buffer to a call as two
// pointers.
//
// The callee usually declares the pair as `restrict` (`HWY_RESTRICT`,
// `noalias`), or hands it to `memcpy`. Both promise that the two ranges do not
// overlap, and the compiler may rely on that whatever order the source loads
// and stores in.
//
// `bun_highway::fill_with_skip_mask_inplace` did this for WebSocket text that a
// client sent: it called a kernel whose `output` and `input` are both
// `HWY_RESTRICT`, and on an all-zero mask that kernel ran
// `memcpy(output, input, length)` on one range.
//
// In Rust the two pointers come from a shared and a unique reborrow of one
// buffer. Under Tree Borrows a read through the `as_ptr()` pointer is undefined
// once that byte was written through the `as_mut_ptr()` pointer. A callee that
// loads each byte before it stores it passes, and nothing in its signature
// keeps it that way.
//
// A callee that works in place takes one pointer (`highway_bswap16`), or is
// safe Rust over one slice (`bun_websocket::reader::unmask`). For an
// overlapping copy inside one buffer use `copy_within`.
//
// The scan reads text, not types. It follows a pointer through one `let` in
// the same block. It does not see a pointer that passes through a field, a
// cast chain or another function, and it does not look at `buf[a..b]`: two
// ranges of one buffer can be apart.

const root = path.resolve(import.meta.dir, "..", "..", "..");
const rustSources = globAllSources().rust.filter(p => p.endsWith(".rs"));

// Only scan files tracked in HEAD. Same guard as frozen-nonnull-reborrow.test.ts.
const tracked: Set<string> | null = (() => {
  const r = Bun.spawnSync({
    cmd: ["git", "-C", root, "ls-tree", "-r", "--name-only", "-z", "HEAD"],
    stdout: "pipe",
    stderr: "ignore",
  });
  if (!r.success) return null;
  return new Set(r.stdout.toString().split("\0").filter(Boolean));
})();

const RECEIVER = String.raw`((?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*)`;
const MUT_PTR = new RegExp(String.raw`${RECEIVER}\.as_mut_ptr\(\)`, "g");
// `let p = buf.as_mut_ptr();` or `let p = buf.as_ptr();`, with a type or one cast.
const LET_PTR = new RegExp(
  String.raw`\blet\s+(?:mut\s+)?([A-Za-z_]\w*)\s*(?::[^=;]+)?=\s*${RECEIVER}\.as_(mut_)?ptr\(\)` +
    String.raw`\s*(?:\.cast(?:::<[^>]*>)?\(\)\s*|as\s+\*(?:mut|const)\s+[\w:]+\s*)?;`,
  "g",
);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// `name` as a whole path: not a field of something else, and not the start of a longer name.
const whole = (name: string, flags = "") => new RegExp(String.raw`(?<![\w.])${escaped(name)}(?![\w(])`, flags);
const pointerOf = (receiver: string, mutable: boolean) => whole(`${receiver}.as_${mutable ? "mut_" : ""}ptr()`);

// The argument list that encloses the text at `at`: from its `(` to its `)`.
function enclosingCall(source: string, at: number): string | null {
  let depth = 0;
  let open = -1;
  for (let i = at - 1; i >= 0; i--) {
    const c = source[i];
    if (c === ")") depth++;
    else if (c === "(" && depth-- === 0) {
      open = i;
      break;
    } else if (c === ";" || c === "{" || c === "}") return null;
  }
  if (open === -1) return null;
  depth = 0;
  for (let i = open + 1; i < source.length; i++) {
    const c = source[i];
    if (c === "(") depth++;
    else if (c === ")" && depth-- === 0) return source.slice(open, i + 1);
  }
  return null;
}

// The rest of the block that `at` is in.
function restOfBlock(source: string, at: number): string {
  let depth = 0;
  for (let i = at; i < source.length; i++) {
    const c = source[i];
    if (c === "{") depth++;
    else if (c === "}" && depth-- === 0) return source.slice(at, i);
  }
  return source.slice(at);
}

function offendersIn(source: string): string[] {
  // Drop full-line comments so that prose does not count.
  const stripped = source.replace(/^\s*\/\/.*$/gm, "");
  const found = new Set<string>();
  const check = (text: string, at: number, others: RegExp[]) => {
    const call = enclosingCall(text, at);
    if (call !== null && others.some(other => other.test(call))) found.add(call.replace(/\s+/g, " "));
  };

  // f(buf.as_mut_ptr(), buf.as_ptr())
  for (const match of stripped.matchAll(MUT_PTR)) {
    check(stripped, match.index, [pointerOf(match[1], false)]);
  }

  // let p = buf.as_mut_ptr(); f(p, buf.as_ptr())
  for (const binding of stripped.matchAll(LET_PTR)) {
    const [statement, name, receiver, mut] = binding;
    const scope = restOfBlock(stripped, binding.index + statement.length);
    // The other kind of pointer to the same buffer: direct, or through a `let` of its own.
    const others = [pointerOf(receiver, !mut)];
    for (const other of scope.matchAll(LET_PTR)) {
      if (other[2] === receiver && !other[3] !== !mut) others.push(whole(other[1]));
    }
    for (const use of scope.matchAll(whole(name, "g"))) check(scope, use.index, others);
  }
  return [...found];
}

const offenders: string[] = [];
let scanned = 0;
for (const abs of rustSources) {
  const source = path.relative(root, abs).replaceAll(path.sep, "/");
  // `src/cli` is a symlink into `src/runtime/cli`. Count each file once.
  if (path.relative(root, realpathSync(abs)).replaceAll(path.sep, "/") !== source) continue;
  if (tracked !== null && !tracked.has(source)) continue;
  scanned++;
  const content = await file(abs).text();
  if (!content.includes(".as_mut_ptr()")) continue;
  for (const call of offendersIn(content)) offenders.push(`${source}: ${call}`);
}

test("scans a non-empty set of tracked Rust sources", () => {
  expect(scanned).toBeGreaterThan(0);
});

test("the scan finds the pattern it looks for", () => {
  expect(
    offendersIn("unsafe {\n    f(\n        buf.as_mut_ptr(),\n        buf.as_ptr(),\n        buf.len(),\n    );\n}"),
  ).toEqual(["( buf.as_mut_ptr(), buf.as_ptr(), buf.len(), )"]);
  expect(offendersIn("g(self.out.as_ptr().add(1), self.out.as_mut_ptr(), n);")).toHaveLength(1);
  expect(offendersIn("let p = buf.as_mut_ptr();\nf(p, buf.as_ptr());")).toEqual(["(p, buf.as_ptr())"]);
  expect(offendersIn("let src = buf.as_ptr();\nlet dst: *mut u8 = buf.as_mut_ptr().cast();\nf(dst, src, n);")).toEqual([
    "(dst, src, n)",
  ]);
  expect(offendersIn("f(dst.as_mut_ptr(), src.as_ptr(), src.len());")).toEqual([]);
  expect(offendersIn("let p = buf.as_mut_ptr();\nf(p, p.add(1), buf.len());")).toEqual([]);
  expect(offendersIn("{\n    let p = buf.as_mut_ptr();\n    g(p);\n}\nf(q, buf.as_ptr());")).toEqual([]);
});

test("no call takes as_mut_ptr() and as_ptr() of the same buffer", () => {
  expect(offenders).toEqual([]);
});
