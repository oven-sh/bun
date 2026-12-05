import { total } from "./till.cjs";
console.log("the body of the receipt");
export const receipt = () => "receipt with " + total();
