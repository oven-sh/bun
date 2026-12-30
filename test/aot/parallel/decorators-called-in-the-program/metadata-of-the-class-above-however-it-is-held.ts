// What a decorated class finds as the metadata of the class above it, however that class holds it. A getter or a proxy there is asked as plain Bun asks it.
const key: any = (Symbol as any).metadata ?? Symbol.for("Symbol.metadata");
function tag(n: number) {
  return (target: Function, context: ClassDecoratorContext): void => {
    (context.metadata as any)["k" + n] = n;
  };
}
class Plain {
  v = 1;
}
@tag(1)
class BelowPlain extends Plain {}
class Between extends BelowPlain {
  m = 1;
}
@tag(2)
class BelowDecorated extends Between {}
class Holder {
  static [key] = { written: 1 };
  o = 1;
}
@tag(3)
class BelowField extends Holder {}
class Getter {
  static base = 7;
  static get [key](): any {
    return { got: this.base };
  }
  g = 1;
}
class BelowGetter extends Getter {
  static override base = 8;
}
@tag(4)
class BelowBelowGetter extends BelowGetter {}
class Assigned {
  z = 1;
}
(Assigned as any)[key] = { assigned: 1 };
@tag(5)
class BelowAssigned extends Assigned {}
class Defined {
  y = 1;
}
Object.defineProperty(Defined, key, {
  get() {
    return { defined: this.name };
  },
});
@tag(6)
class BelowDefined extends Defined {}
@tag(7)
class BelowNull extends (null as any) {}
const proxy = new Proxy(Plain, {
  get: (target, name, receiver) => (name === key ? { proxied: 1 } : Reflect.get(target, name, receiver)),
});
@tag(8)
class BelowProxy extends proxy {}
const decorated = [BelowPlain, BelowDecorated, BelowField, BelowBelowGetter, BelowAssigned, BelowDefined, BelowNull];
for (const one of [...decorated, BelowProxy]) {
  const found: string[] = [];
  for (const name in (one as any)[key]) found.push(name + "=" + (one as any)[key][name]);
  console.log(one.name, found.join(), Object.hasOwn(one, key), Object.keys(one).length);
}
console.log(new BelowDecorated().v + new BelowDecorated().m, new BelowField().o, new BelowBelowGetter().g);
console.log(new BelowAssigned().z, new BelowDefined().y, new BelowProxy().v, Object.hasOwn(Plain, key));
export {};
