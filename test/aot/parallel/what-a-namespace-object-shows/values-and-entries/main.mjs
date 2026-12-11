// Object.values and Object.entries list the exports by name with their present values, and throw for one that is not initialized.
import * as kinds from "./kinds.mjs";
import * as self from "./main.mjs";
function show(namespace) {
  const walked = () => {
    let text = "";
    for (const [name, value] of Object.entries(namespace)) text += `${name}=${typeof value} `;
    return text;
  };
  for (const list of [() => Object.values(namespace), () => Object.entries(namespace), walked]) {
    try {
      console.log(JSON.stringify(list()));
    } catch (error) {
      console.log(error.name);
    }
  }
}
show(kinds);
kinds.step();
show(kinds);
show(self);
export let late = 1;
export * from "./kinds.mjs";
show(self);
