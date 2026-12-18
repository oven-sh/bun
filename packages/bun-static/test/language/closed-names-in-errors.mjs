import { join } from "node:path";

function plain() {}
class Kind {}
const renamed = name => Object.defineProperty(function original() {}, "name", { value: name });
for (const f of [plain, renamed("given" + process.argv.length), Kind, () => {}])
  for (const use of [() => join(f), () => Buffer.alloc(f)])
    try {
      use();
    } catch (error) {
      console.log(error.message);
    }
