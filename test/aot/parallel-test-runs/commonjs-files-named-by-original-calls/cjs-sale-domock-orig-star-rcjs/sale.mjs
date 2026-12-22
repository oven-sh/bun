import * as tax from "./m.cjs";
console.log("SAID sale runs");
const read = () => {
  try {
    return tax.v + "," + tax.n + " " + JSON.stringify(tax.default);
  } catch (error) {
    return error.name;
  }
};
export const sold = () => read();
