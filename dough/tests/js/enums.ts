// The members of an enum are known before its declaration.
export const early = { kind: Tag.B, other: Plain.Y, text: Names.First, sum: Later.Both };
export const enum Tag { A, B = A + 5, C }
enum Plain { X = 1 << 2, Y, Z = "abc".length }
enum Names { First = "first", Second = `${First}!` }
enum Later { Both = Tag.C | Plain.X }
console.log(JSON.stringify(early), Plain.Z, Plain[4], Names.Second);

function inside() {
  const before = Local.Two;
  enum Local { One = 1, Two }
  {
    const nested = Inner.A + Local.One;
    enum Inner { A = 40 }
    return [before, nested, Inner[40], Local[2]].join();
  }
}
console.log(inside());

switch (early.kind as number) {
  case 5:
    console.log(InCase.Q);
    enum InCase { P = 7, Q }
}

namespace Space {
  export const first = Kind.Two;
  export enum Kind { One = 1, Two }
}
console.log(Space.first, Space.Kind.One);

enum Merged { A = 1 }
console.log(Merged.B);
enum Merged { B = A + 1 }

try {
  console.log(Computed.Unknown);
} catch (e) {
  console.log((e as Error).name);
}
enum Computed { Unknown = Math.max(1, 2) }
console.log(Computed.Unknown);
enum Shelved {
  On = 1,
}
class Shelf {
  static held = Shelved.On;
}
class MovedUp {}
class Under extends Shelf {}
console.log(Under.held, typeof MovedUp);
