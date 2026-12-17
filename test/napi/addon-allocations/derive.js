// bun derive.js
// A later argument collects a string that only the call has. The call has borrowed the bytes of a buffer by the time it could let go of it.
const addon = require(process.env.ADDON);
const { pbkdf2, pbkdf2Sync, scrypt, scryptSync } = require("crypto");

let isArmed = false;
let interrupted = 0;
const boxed = toString => Object.assign(new String(), { toString });
const lent = text => boxed(() => addon.createExternalStringThatCalls(text, () => (interrupted += isArmed)));
function collect(value) {
  isArmed = false;
  Bun.gc(true);
  isArmed = true;
  return value;
}
const salt = boxed(() => collect("salt"));
const options = {
  get N() {
    return collect(16);
  },
};

for (let round = 0; round < 10; round++) {
  for (const text of ["only ASCII", "not only ASCII: \xe9"]) {
    scryptSync(Buffer.alloc(16), lent(text), 8, options);
    scryptSync(lent(text), Buffer.alloc(16), 8, options);
    scrypt(lent(text), Buffer.alloc(16), 8, options, () => {});
    pbkdf2Sync(lent(text), salt, 1, 8, "sha1");
    pbkdf2(lent(text), salt, 1, 8, "sha1", () => {});
    isArmed = false;
  }
}
console.log(interrupted);
