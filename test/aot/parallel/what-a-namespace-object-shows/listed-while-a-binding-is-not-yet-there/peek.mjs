import { tools } from "./barrel.mjs";
try {
  console.log(Object.keys(tools).join());
} catch (e) {
  console.log(e.name);
}
