// `#name in value` of a value that is no object, where the private name is decorated: the message quotes the test, as it does for a name without a decorator.
function tell(label: string, run: () => unknown): void {
  try {
    console.log(label + ": " + run());
  } catch (error) {
    console.log(label + ": " + (error as Error).constructor.name + ": " + (error as Error).message);
  }
}
function kept<T>(value: T, _context: unknown): T {
  return value;
}
function keptField(_value: undefined, _context: unknown): void {}
class Decorated {
  @keptField #field = 1;
  @keptField static #staticField = 1;
  @kept #method() {}
  @kept get #getter() { return 1; }
  @kept set #setter(value: number) {}
  @kept accessor #accessorField = 1;
  @kept static #staticMethod() {}
  field() { if (!(#field in this)) throw new Error("not reached"); return true; }
  static fieldOf(value: any) { return #field in value; }
  static staticFieldOf(value: any) { return #staticField in value; }
  static methodOf(value: any) { return #method in value; }
  static getterOf(value: any) { return #getter in value; }
  static setterOf(value: any) { return #setter in value; }
  static accessorFieldOf(value: any) { return #accessorField in value; }
  static staticMethodOf(value: any) { return #staticMethod in value; }
  static memberOf(holder: any) { return #method in holder.held; }
}
const values: unknown[] = [7, "text", null, undefined];
for (const value of values) {
  tell("field of this, " + String(value), () => Decorated.prototype.field.call(value as any));
  for (const name of ["fieldOf", "staticFieldOf", "methodOf", "getterOf", "setterOf", "accessorFieldOf", "staticMethodOf"] as const) {
    tell(name + ", " + String(value), () => Decorated[name](value));
  }
  tell("memberOf, " + String(value), () => Decorated.memberOf({ held: value }));
}
tell("an instance", () => [Decorated.fieldOf(new Decorated()), Decorated.methodOf(new Decorated()), Decorated.accessorFieldOf(new Decorated()), Decorated.staticFieldOf(Decorated), Decorated.staticMethodOf(Decorated)]);
tell("another object", () => [Decorated.fieldOf({}), Decorated.methodOf({}), Decorated.accessorFieldOf({}), Decorated.staticFieldOf({}), Decorated.staticMethodOf({})]);
