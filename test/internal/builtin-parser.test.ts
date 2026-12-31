// The preprocessor of src/js rewrites code, and has to leave what is in a literal or a comment as it is written.
import { expect, test } from "bun:test";
import { sliceSourceCode } from "../../src/codegen/builtin-parser.ts";

function preprocess(text: string) {
  const { result, rest } = sliceSourceCode(
    `{${text}}rest`,
    { debug: false, typesOnly: new Set() },
    id => `load(${id})`,
  );
  expect(rest).toBe("rest");
  return result.slice(1, -1).replaceAll("__intrinsic__", "@");
}

test.each([
  "`a \\`export default\\` \\`$a\\` b`",
  "`\\${$a}`",
  "`\\\\`",
  "`${`\\``} $a`",
  "/$a/",
  "!/[/$a]/.test(b)",
  "!!/$a/.test(b)",
  "a && /$a/",
  "a || /new TypeError/",
  "a ?? /$a/",
  "a ? /$a'/ : /$a/",
  "a + /[)}]$a/",
  "[/$a/, .../$a/.exec(b)]",
  "a(b, /$a/)",
  "{ /$a/.test(b) }",
  "() => /$a/",
  "a =\n  // b\n  /$a/",
  "a(/* b */ /$a/)",
  "/[\\]\\\\]$a/",
  "/\\/$a/",
  ...["await", "case", "else", "in", "return", "throw", "typeof", "void", "yield"].map(word => `${word} /$a/`),
  "a // $a\n",
  "/* $a ' */",
])("%j is left alone", text => {
  expect(preprocess(`${text}; $z`)).toBe(`${text}; @z`);
});

test.each([
  ...["a", "1", "a()", "a[0]", "a!", "a()!", "a++", "a--", "a.in", "returns", "'a'", "`a`", "/a/", "/a/g", "a /* b */"],
  ...["a as B<C>", "1.", "é", "this.#in", "of", "a\r\n// b\r\n"],
])("a slash behind %j divides", value => {
  expect(preprocess(`${value} / $a / b`)).toBe(`${value} / @a / b`);
});

test.each([
  ["a /$b", "a /@b"],
  ["a() /= $b", "a() /= @b"],
  ["a() /\n$b", "a() /\n@b"],
  ["/* a */$b", "/* a */@b"],
  ["if (a)$b()", "if (a)@b()"],
  ["$$a, a$b, $", "$$a, a$b, $"],
  ['require("a") / $b / c', "load(a) / @b / c"],
  ["export default /$a/", "@exports = /$a/"],
  ['$debug("a", /$b/); $c', '(IS_BUN_DEVELOPMENT?$debug_log("a", /$b/):void 0); @c'],
  ["$assert(a, /$b/); $c", '!(IS_BUN_DEVELOPMENT?$assert(a,"a", /$b/):void 0); @c'],
])("%j becomes %j", (text, expected) => {
  expect(preprocess(text)).toBe(expected);
});

test.each([
  ["if (a) /$b/.test(c)", "Cannot tell a regular expression from a division"],
  ["(a)/b", "Cannot tell a regular expression from a division"],
  ["{}\n/$a/.test(b)", "Cannot tell a regular expression from a division"],
  ["for (a of /$b/[c]()) d", "Cannot tell a regular expression from a division"],
  ["a = /b\n/", "Regular expression did not end"],
  ["a = `b", "Template did not end"],
])("%j is refused", (text, message) => {
  expect(() => preprocess(text)).toThrow(message);
});
