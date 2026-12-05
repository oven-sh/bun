import util from "node:util";
import { leaf } from "./leaf";
console.log("the middle");
export const middle = (text: string) => `middle ${leaf(text)} ${typeof util?.format}`;
