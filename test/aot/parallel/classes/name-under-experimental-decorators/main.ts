// In its body, the name of a class is the class as written until its experimental decorators return another.
const wrap = (Class: any): any => {
  console.log("while decorating", Class.read());
  return class extends Class {
    static tag = "decorated";
    kind(): string {
      return "decorated";
    }
  };
};

@wrap
class Foo {
  static tag = "written";
  static early = Foo.tag;
  static read = (): string => Foo.tag;
  field = Foo.tag;
  static make(): Foo {
    return new Foo();
  }
  kind(): string {
    return "written";
  }
}
console.log(Foo.early, Foo.read(), Foo.make() instanceof Foo, Foo.make().kind(), Foo.make().field);

function inLoop() {
  const classes = [];
  for (let i = 0; i < 2; i++) {
    @wrap
    class Each {
      static tag = "written";
      static read = (): string => Each.tag;
      static self(): unknown {
        return Each;
      }
    }
    classes.push(Each);
  }
  return classes.map(Class => [Class.self() === Class, Class.read()]);
}
console.log(inLoop());

// @ts-ignore
@wrap
class Hidden {
  static #tag = "hidden";
  static read = (): string => Hidden.#tag;
}
console.log(Hidden.read());
