// The options are read before the bytes of a password.
import { scrypt } from "node:crypto";

for (const change of [bytes => bytes.fill(2), bytes => bytes.length && bytes.buffer.transfer()]) {
  const bytes = new Uint8Array(8).fill(1);
  const inherited = {
    get cost() {
      return (change(bytes), 4);
    },
  };
  try {
    const hash = await Bun.password.hash(bytes, { __proto__: inherited, algorithm: "bcrypt" });
    console.log(Bun.password.verifySync(bytes, hash));
  } catch (error) {
    console.log(error.message);
  }
}

const words = new Uint16Array(8).fill(1);
const detaching = {
  get N() {
    return (words.length && words.buffer.transfer(), 2);
  },
};
scrypt(words, "salt", 8, Object.create(detaching), (error, key) => console.log(error, key.toString("hex")));

// Only the real size counts.
const claiming = (size, value) => Object.defineProperty(Buffer.alloc(size, "a"), "byteLength", { value });
const cheap = { algorithm: "bcrypt", cost: 4 };
console.log(Bun.password.verifySync(claiming(1, 0), Bun.password.hashSync("a", cheap)));
try {
  console.log(await Bun.password.hash(claiming(0, 1), cheap));
} catch (error) {
  console.log(error.message);
}
