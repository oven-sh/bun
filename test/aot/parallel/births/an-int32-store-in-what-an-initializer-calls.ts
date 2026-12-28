// The walk proves that limit() is an int32. A guard on new.target in Pool would narrow `kind`, and the build would go by the written type and refuse the program.
import type { int32 } from "bun";
function limit(): number {
  return 64;
}
function scale(kind: number) {
  const size: int32 = limit();
  return kind * size;
}
class Pool {
  kind = 1;
  used = scale(this.kind);
}
const routes = JSON.parse("{}");
routes.Pool = Pool;
routes.make = () => new Pool();
console.log(JSON.stringify(routes.make()), JSON.stringify(new routes.Pool()));
