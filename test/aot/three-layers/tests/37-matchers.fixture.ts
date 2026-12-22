import { expect } from "bun:test";
import { check } from "../src/show";
import { Shape, Circle, makePoint, makeWide, PkgError, range, Stack, Bytes, secret } from "fake-shapes";
import { Vec2, Option, makeItem, Dog, Temperature, tree } from "fake-typed";
import { Square, Vec3, makeUser, AppError, Pile, Packet } from "../src/models";
const F = "37";
const outcome = (f: () => void) => {
  try {
    f();
    return "passes";
  } catch (e) {
    return (
      "fails: " +
      String((e as Error).message)
        .replace(/\x1b\[[0-9;]*m/g, "")
        .split("\n")
        .filter(Boolean)
        .slice(0, 6)
        .join(" / ")
        .slice(0, 300)
    );
  }
};
check(F, "toEqual", () => [
  outcome(() => expect(new Vec2(1, 2)).toEqual(new Vec2(1, 2))),
  outcome(() => expect(new Vec2(1, 2)).toEqual({ x: 1, y: 2 } as any)),
  outcome(() => expect(new Vec3(1, 2, 3)).toEqual(new Vec2(1, 2) as any)),
  outcome(() => expect(makeUser(3)).toEqual(makeUser(3))),
  outcome(() => expect(makeUser(3)).toEqual(makeUser(6))),
  outcome(() => expect(makePoint(1, 2)).toEqual({ y: 2, x: 1 })),
  outcome(() => expect(makeWide(1)).toEqual({ ...makeWide(1), g: undefined })),
  outcome(() =>
    expect([makeItem(0), makeItem(1)]).toEqual([
      { kind: "a", a: 0 },
      { kind: "b", b: "b" },
    ]),
  ),
  outcome(() => expect(new Square("s", 1)).toEqual(new Square("s", 1))),
  outcome(() => expect(new Square("s", 1)).toEqual(new Square("s", 2))),
]);
check(F, "toStrictEqual", () => [
  outcome(() => expect(new Vec2(1, 2)).toStrictEqual(new Vec2(1, 2))),
  outcome(() => expect(new Vec2(1, 2)).toStrictEqual({ x: 1, y: 2 } as any)),
  outcome(() => expect(makeWide(1)).toStrictEqual(makeWide(1))),
  outcome(() => expect({ a: undefined, b: 1 }).toStrictEqual({ b: 1 } as any)),
  outcome(() => expect(Pile.from([1])).toStrictEqual([1] as any)),
  outcome(() => expect(new Packet([1])).toStrictEqual(new Bytes([1]) as any)),
]);
check(F, "objects, arrays, sets", () => [
  outcome(() => expect(makeUser(3)).toMatchObject({ address: { city: "c3" }, roles: ["admin", "dev"] })),
  outcome(() => expect(new Square("s", 2)).toMatchObject({ side: 2, name: "s" })),
  outcome(() => expect(new Square("s", 2)).toHaveProperty("side", 2)),
  outcome(() => expect(makeUser(3)).toHaveProperty("address.city")),
  outcome(() => expect(new Vec2(1, 2)).toHaveProperty("length")),
  outcome(() => expect([new Vec2(1, 2)]).toContainEqual(new Vec2(1, 2))),
  outcome(() => expect([...range(0, 3)]).toEqual(expect.arrayContaining([2, 0]))),
  outcome(() =>
    expect(makeUser(1)).toEqual(
      expect.objectContaining({ id: expect.any(Number), name: expect.stringMatching(/^user/) }),
    ),
  ),
  outcome(() =>
    expect(new Map([[makePoint(1, 1), new Vec2(0, 0)]])).toEqual(new Map([[makePoint(1, 1), new Vec2(0, 0)]])),
  ),
  outcome(() => expect(new Set([makeUser(1)])).toEqual(new Set([makeUser(1)]))),
  outcome(() => expect(new Stack(1, 2)).toHaveLength(2)),
  outcome(() => expect({ [secret]: 1 }).toEqual({ [secret]: 1 })),
  outcome(() => expect({ [secret]: 1 }).toEqual({ [secret]: 2 })),
]);
check(F, "classes and errors", () => [
  outcome(() => expect(new Square("s", 1)).toBeInstanceOf(Shape)),
  outcome(() => expect(new Square("s", 1)).toBeInstanceOf(Circle)),
  outcome(() => expect(new Dog("d")).toEqual(expect.any(Dog))),
  outcome(() =>
    expect(() => {
      throw new AppError("boom", { at: "x" });
    }).toThrow(PkgError),
  ),
  outcome(() =>
    expect(() => {
      throw new AppError("boom", { at: "x" });
    }).toThrow("boom"),
  ),
  outcome(() =>
    expect(() => {
      throw new AppError("boom", { at: "x" });
    }).toThrow(RangeError),
  ),
  outcome(() => expect(new AppError("a", { at: "x" })).toEqual(new AppError("a", { at: "x" }))),
  outcome(() => expect(new AppError("a", { at: "x" })).toEqual(new AppError("b", { at: "x" }))),
  outcome(() => expect(Option.some(1)).toEqual(Option.some(1))),
  outcome(() => expect(Option.some(1)).toEqual(Option.some(2))),
  outcome(() => expect(new Temperature(1)).toEqual(new Temperature(2))),
]);
check(F, "snapshots", () => [
  outcome(() =>
    expect({
      v: new Vec3(1, 2, 3),
      s: new Square("s", 2),
      u: makeUser(3),
      t: tree(1, tree(2)),
      e: new AppError("snap", { at: "y" }),
      m: new Map([[1, makePoint(1, 2)]]),
      p: new Packet([1, 2]),
      o: Option.some("x"),
      f: Square,
      c: new Circle("c", 1),
    }).toMatchSnapshot(),
  ),
]);
