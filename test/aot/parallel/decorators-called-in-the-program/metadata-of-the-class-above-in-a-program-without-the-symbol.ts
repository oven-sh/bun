// Nothing here names the symbol of the metadata. What a decorator of the class above wrote is still found through the metadata of the class below.
const lines: string[] = [];
function mark(name: string) {
  return (target: Function, context: ClassDecoratorContext): void => {
    lines.push(`${name}: ${Object.keys(context.metadata).join()} / ${context.metadata.first} / ${"second" in context.metadata}`);
    context.metadata[name] = name.length;
  };
}
function column(value: undefined, context: ClassFieldDecoratorContext): void {
  ((context.metadata.columns ??= []) as string[]).push(String(context.name));
}
@mark("first")
class First {
  @column id = 1;
}
class Between extends First {
  total(): number {
    return this.id + 1;
  }
}
@mark("second")
class Second extends Between {
  @column title = "t";
}
@mark("third")
class Third extends Second {}
@mark("alone")
class Alone {}
const list = (target: Function, context: ClassDecoratorContext): void => {
  lines.push((context.metadata.columns as string[]).join());
};
@list
class Last extends Third {}
console.log(lines.join("\n"));
console.log(new Last().total(), new Second().title, new Alone() instanceof First);
export {};
