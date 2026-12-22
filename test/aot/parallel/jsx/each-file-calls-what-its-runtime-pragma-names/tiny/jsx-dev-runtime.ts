export function jsxDEV(
  tag: unknown,
  props: unknown,
  key?: unknown,
  isStatic?: boolean,
  source?: unknown,
  self?: unknown,
): string {
  return "jsxDEV:" + String(tag) + ":" + arguments.length;
}
export const Fragment = "fragment-of-jsx-dev-runtime";
export namespace JSX {
  export type Element = string;
  export interface IntrinsicElements {
    [name: string]: any;
  }
}
