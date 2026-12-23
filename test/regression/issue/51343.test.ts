// https://github.com/oven-sh/bun/issues/51343
import { YAML } from "bun";
import { expect, test } from "bun:test";

test("YAML.parse SyntaxError says where in the document parsing failed", () => {
  expect(() => YAML.parse("a: 1\nb: [1, 2\nc: 3\n")).toThrow(
    new SyntaxError("YAML Parse error: Unexpected token at line 3, column 1"),
  );
});

test("YAML.parse SyntaxError position follows the reason", () => {
  let error: unknown;
  try {
    YAML.parse("{ key: value");
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(SyntaxError);
  expect((error as SyntaxError).message).toMatch(/^YAML Parse error: .+ at line \d+, column \d+$/);
});
