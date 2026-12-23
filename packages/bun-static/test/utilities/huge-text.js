import { StringDecoder } from "node:string_decoder";

// Its pages are never written.
const bytes = Buffer.allocUnsafe(2 ** 31);
for (const method of ["write", "end"])
  try {
    new StringDecoder("hex")[method](bytes);
  } catch (error) {
    console.log(error.code);
  }
