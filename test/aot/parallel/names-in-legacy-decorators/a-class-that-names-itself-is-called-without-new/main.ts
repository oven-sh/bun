// With "experimentalDecorators" a class that names itself in its body has no name of its own: the error of a call without `new` leaves the name out, and `name` still has it.
function seen(_target: any) {}
const told = (call: () => unknown) => { try { return String(call()); } catch (error) { return (error as Error).message; } };
@seen
class InBody {
  who() { return InBody; }
}
@seen
class InStaticInitializer {
  static self = InStaticInitializer;
}
@seen
class InDecorators {
  @((_target: any, _key: string) => void InDecorators) field: any;
  @((_target: any, _key: string) => void InDecorators) static moved = () => InDecorators;
  grow(@((_target: any, _key: any, _index: number) => void InDecorators) by: number) { return by; }
}
@seen
class Nowhere {
  who() { return 1; }
}
class Undecorated {
  who() { return Undecorated; }
}
for (const made of [InBody, InStaticInitializer, InDecorators, Nowhere, Undecorated]) {
  console.log(made.name, "|", told(() => (made as any)()));
}
