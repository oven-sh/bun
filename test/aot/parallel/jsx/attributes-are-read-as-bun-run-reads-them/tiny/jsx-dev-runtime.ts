export function jsxDEV(
  tag: unknown,
  props: unknown,
  key: unknown,
  isStatic: unknown,
  source: unknown,
  self: unknown,
): string {
  return JSON.stringify([tag, props, key, typeof self]);
}
export namespace JSX {
  export type Element = string;
  export interface IntrinsicElements {
    [name: string]: any;
  }
}
