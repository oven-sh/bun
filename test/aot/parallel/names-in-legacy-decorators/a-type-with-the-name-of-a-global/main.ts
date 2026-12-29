// With emitDecoratorMetadata, a name that is only a type in the file is Object, not the global of that name.
import type { Request } from "./types";
import { type Request as Response } from "./types";
import type Headers from "./types";
import type * as Intl from "./types";

const expected: Record<string, string> = {
  imported: "Object,Object,Object,Object",
  declared: "Object,Object,Object,Object",
  global: "Blob,FormData,URL,Module,RegExp,Number",
  hoisted: "WeakSet",
  nested: "Object,Request",
  script: "Date",
};
(Reflect as any).metadata = (key: string, types: any) => (_target: object, member: string) => {
  if (key !== "design:paramtypes") return;
  const names = types.map((type: any) => type.name).join();
  if (names !== expected[member]) throw new Error(`${member}: ${names}`);
  console.log(member, names);
};
function dec(..._: any[]) {}

export interface Event { a: 1 }
type File = { a: 1 };
type Number = number;
interface WebAssembly { a: 1 }
interface Blob { a: 1 }
declare var Blob: new () => Blob;
interface FormData { a: 1 }
declare class FormData {}
interface Hoisted { a: 1 }
try { var Hoisted = WeakSet; } catch {}
declare global { interface URL { added?: 1 } }

class A<Map> {
  @dec imported(a: Request, b: Response, c: Headers, d: Intl.Locale) {}
  @dec declared(a: Event, b: File, c: Map, d: Set) {}
  @dec global(a: Blob, b: FormData, c: URL, d: WebAssembly.Module, e: RegExp, f: Number) {}
  @dec hoisted(a: Hoisted) {}
}
interface Set { a: 1 }

(() => {
  interface RegExp { a: 1 }
  class Request {}
  class B { @dec nested(a: RegExp, b: Request) {} }
})();

require("./script");
