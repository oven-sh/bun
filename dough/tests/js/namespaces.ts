namespace Later {
  export let value: number;
}
Later.value = 1;
namespace Given {
  export declare const value: number;
}
namespace Types {
  export interface Shape {}
}
console.log(Later.value, typeof Given, typeof Types);
export default Types;
label: enum Labelled {
  A,
}
const tag = <T>(parts: TemplateStringsArray) => class Tagged {};
console.log(new tag<string>`x`().constructor.name);
