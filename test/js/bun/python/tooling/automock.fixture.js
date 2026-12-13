import { expect, test, vi } from "vitest";
import { Base } from "./subject.py";
import { evaluate } from "./user.py";

vi.mock("./subject.py");

test.each([
  ["add(1, 2)", undefined],
  ["Base().m()", undefined],
  ["Base().p", undefined],
  ["Base.s()", undefined],
  ["Base.LIMIT", 3],
  ["Derived().n()", undefined],
  ["instance.m()", undefined],
  ["Base().co().close()", undefined],
  ["Color.RED.value", 1],
  ["Box[int].__args__ == (int,)", true],
  ["Derived.__mro__[1] == subject.Base", true],
  ["Failure.__mro__[1] is Exception", true],
])("subject.%s", (text, expected) => expect(evaluate("subject." + text)).toBe(expected));

test("a mocked class is a class", () => {
  Base.prototype.m.mockReturnValue(7);
  const text = "isinstance(subject.Derived(), subject.Base), type('C', (subject.Base,), {})().m(), len(subject.Base())";
  expect(evaluate(text)).toEqual([true, 7, 0]);
});
