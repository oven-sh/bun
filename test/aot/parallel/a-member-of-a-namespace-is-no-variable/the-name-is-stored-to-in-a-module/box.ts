export namespace Box {
  export var size = "member";
  export function peek() {
    return size;
  }
}
export const peek = Box.peek;
export function swap() {
  // @ts-ignore
  Box = { size: "another object" };
}
