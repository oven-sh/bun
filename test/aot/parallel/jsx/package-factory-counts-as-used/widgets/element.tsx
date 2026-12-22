import { h, unused } from "./h.ts";
declare global {
  namespace JSX {
    interface IntrinsicElements {
      [name: string]: any;
    }
  }
}
export const element = <p title="a">text</p>;
