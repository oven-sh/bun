"use strict";
namespace N {
  export let x = 1;
  export function drop() {
    try {
      // @ts-ignore
      return delete x;
    } catch (e) {
      return (e as Error).name;
    }
  }
}
Object.freeze(N);
console.log(N.drop(), "x" in N);
