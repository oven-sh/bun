// A field that is declared an optional string is undefined, and the prototype holds a number under its name.
interface Shown {
  field?: string;
}
function Made(this: Shown) {}
Made.prototype.field = 7;
function make(value: any) {
  const object: any = new (Made as any)();
  object.other = 0;
  object.field = value;
  return object;
}
const list: any[] = [make(undefined), make(undefined)];
for (const object of list) console.log((object as Shown).field);

interface Numbered {
  field?: string;
}
function Bare(this: Numbered) {}
Bare.prototype.field = 7.5;
const others: any[] = [new (Bare as any)(), new (Bare as any)()];
others[1].field = null;
for (const object of others) console.log((object as Numbered).field);
