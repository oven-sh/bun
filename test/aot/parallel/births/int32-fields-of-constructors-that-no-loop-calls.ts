// The walk proves that limit() is an int32. A guard on new.target would have the build go by its written type, and refuse the program.
import type { int32 } from "bun";
function limit(): number {
  return 64;
}
class InBody {
  size: int32;
  used = 0;
  constructor() {
    this.size = limit();
  }
}
class InInitializer {
  size: int32 = limit();
  used = 0;
  age: number;
  constructor() {
    this.age = 1;
  }
}
const routes = JSON.parse("{}");
routes.classes = [InBody, InInitializer];
routes.make = () => [new InBody(), new InInitializer()];
console.log(JSON.stringify(routes.make()), JSON.stringify([new routes.classes[0](), new routes.classes[1]()]));
