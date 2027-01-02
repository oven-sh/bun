import fs, { existsSync, lstatSync, statSync } from "node:fs";
import module from "node:module";

const sync = module.syncBuiltinESMExports;
fs.existsSync = () => "replaced";
Object.setPrototypeOf(fs, { statSync: fs.statSync.bind(fs) });
delete fs.statSync;
sync();
console.log(existsSync("/"), typeof statSync);
Object.defineProperty(fs, "lstatSync", {
  get() {
    throw new Error("read");
  },
});
try {
  sync();
} catch (error) {
  console.log(error.message, typeof lstatSync);
}
