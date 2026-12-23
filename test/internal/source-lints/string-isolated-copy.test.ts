import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

// WTF::String::isolatedCopy() and the free function WTF::isolatedCopy(), which takes a StringImpl, still compile.
// The process has one atom table and every StringImpl is counted atomically, so both return the same string and
// copy nothing. A caller that wanted its own characters does not get them: an addon's external string then leaves
// the addon's thread, and a slice keeps the longer string alive.
//
// A real copy is Bun::copyCharacters() (src/jsc/bindings/BunString.h). A string that needs none is passed as it is.
//
// Bun has methods of the same name: the parameter structs of webcrypto. Under src/ they are only defined. Their
// caller is WTF's crossThreadCopy(), in the engine's headers. So a call under src/ is a string's, with a receiver
// (`x.isolatedCopy()`, `x->isolatedCopy()`) or without one (`isolatedCopy(impl)`), and a definition
// (`Type isolatedCopy(..)`) is not a call. A member call on one of those structs would be reported as well: write
// crossThreadCopy(value), as their callers do.
//
// The lint reads text, not types. It does not see crossThreadCopy() of a string, which shares the string too, a
// pointer to the member (`&String::isolatedCopy`), a call that a macro of the engine makes, or generated C++.

const statementKeywords = new Set(["return", "co_return", "co_yield", "co_await", "throw", "else", "do", "case"]);

// A comment, or a literal: a `//` or a `/*` inside a literal starts no comment. A `'` after a digit separates digits.
const commentOrLiteral =
  /\/\/.*$|\/\*[^]*?\*\/|R"([^()\\\s]*)\([^]*?\)\1"|"(?:[^"\\\n]|\\.)*"|(?<![0-9a-fA-F])'(?:[^'\\\n]|\\.)*'/gm;

/** The line of each call of isolatedCopy() in `source`. A declaration or a definition is not one. */
function callsOfIsolatedCopy(source: string): number[] {
  // A comment becomes a space and keeps its newlines. A literal stays: the codegen files hold C++ in theirs.
  const code = source.replace(commentOrLiteral, text => (text.startsWith("/") ? text.replace(/[^\n]+/g, " ") : text));
  const calls: number[] = [];
  for (const match of code.matchAll(/\bisolatedCopy\s*\(/g)) {
    // What stands in front of the name, without the namespaces and classes that qualify it.
    const before = code
      .slice(Math.max(0, match.index - 200), match.index)
      .replace(/(?:\w+\s*::\s*)+$/, "")
      .trimEnd();
    const hasReceiver = before.endsWith(".") || before.endsWith("->");
    // A return type declares it: a word or the `>` of a template, and the `&` or `*` that clang-format attaches to
    // it. An operator stands apart, `a && isolatedCopy(b)` or `*isolatedCopy(b)`, in code that clang-format formats.
    const type = before.match(/(\w+|\S>)[&*]*$/)?.[1];
    const declares = !hasReceiver && type !== undefined && !statementKeywords.has(type);
    if (!declares) calls.push(code.slice(0, match.index).split("\n").length);
  }
  return calls;
}

test("a call of isolatedCopy() is told from a declaration", () => {
  const source = `struct Params {
        Params isolatedCopy() const { return *this; }
    };
    Exception isolatedCopy(Exception&&);
    inline ExceptionOr<void> isolatedCopy(ExceptionOr<void>&& value)
    {
        return isolatedCopy(value.releaseException());
    }
    Params Params::isolatedCopy() const;
    Params&& isolatedCopy(Params&&);
    const Params* isolatedCopy(const Params*);
    // String::isolatedCopy() copies nothing, and neither does name.isolatedCopy().
    /* names.append(name.isolatedCopy()); */
    names.append(name.isolatedCopy());
    auto message = WTF::move(text)
        .isolatedCopy();
    auto impl = string->impl()->isolatedCopy();
    RefPtr copy = WTF::isolatedCopy(impl);
    use(isolatedCopy(impl), other);
    if (impl && isolatedCopy(impl)) use(*isolatedCopy(impl));
    auto accept = "*/*"_s; names.append(accept.isolatedCopy()); /* the end of a comment */
    auto url = "http://"_s; names.append(url.isolatedCopy());`;
  expect(callsOfIsolatedCopy(source)).toEqual([7, 14, 16, 17, 18, 19, 20, 20, 21, 22]);
});

test("no C++ source calls isolatedCopy() on a string", async () => {
  const src = path.resolve(import.meta.dir, "..", "..", "..", "src");
  // The codegen templates too: what they emit is compiled.
  const globs = [new Glob("**/*.{h,cpp}"), new Glob("codegen/**/*.ts")];
  const violations: string[] = [];
  let scanned = 0;
  for (const glob of globs) {
    for await (const rel of glob.scan({ cwd: src })) {
      scanned++;
      const file = path.join("src", rel).replaceAll("\\", "/");
      const source = readFileSync(path.join(src, rel), "utf8");
      if (!source.includes("isolatedCopy")) continue;
      for (const line of callsOfIsolatedCopy(source)) violations.push(`${file}:${line}`);
    }
  }
  // The globs found the tree.
  expect(scanned).toBeGreaterThan(500);
  expect(violations.sort()).toEqual([]);
});
