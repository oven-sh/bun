import { format } from "node:util";
console.log("the leaf");
export const leaf = (text: string) => `leaf ${text} ${typeof format}`;
