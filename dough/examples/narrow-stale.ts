"use dough";
import "dough";

let name: string | null = Math.random() < 2 ? "dough" : null;
const clear = () => {
  name = null;
};

if (name !== null) {
  clear();
  console.log(name.length);
}
