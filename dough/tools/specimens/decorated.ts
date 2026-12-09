// Decorators in the style that `experimentalDecorators` turns on.
import type { Family } from "./types";

type Constructor<T = object> = new (...args: any[]) => T;

const routes: { method: string; path: string; handler: string | symbol }[] = [];
const injected = new Map<Function, string[]>();
const columns = new WeakMap<object, string[]>();

function sealed(target: Function): void {
  Object.seal(target.prototype);
}

function Controller(prefix: string) {
  return <T extends Constructor>(target: T) =>
    class extends target {
      readonly prefix = prefix;
    };
}

function Column(options: { name?: string; nullable?: boolean } = {}): PropertyDecorator {
  return (target, key) => {
    columns.set(target, [...(columns.get(target) ?? []), options.name ?? String(key)]);
  };
}

function Inject(token: string): ParameterDecorator {
  return (target, _key, index) => {
    const owner = typeof target === "function" ? <Function>target : target.constructor;
    const tokens = injected.get(owner) ?? [];
    tokens[index] = token;
    injected.set(owner, tokens);
  };
}

const route = (method: string) => (path: string): MethodDecorator => (_target, handler) => {
  routes.push({ method, path, handler });
};
const http = { Get: route("GET"), Post: route("POST") };

function memoized<T>(_target: object, _key: string, descriptor: TypedPropertyDescriptor<T>): void {
  const cache = new WeakMap<object, T>();
  const read = descriptor.get!;
  descriptor.get = function (this: object) {
    if (!cache.has(this)) cache.set(this, read.call(this));
    return cache.get(this)!;
  };
}

@sealed
class SeedRow {
  @Column() id = 0;
  @Column({ name: "common_name" }) name = "";
  @Column({ nullable: true })
  family?: Family;

  @memoized
  get slug(): string {
    return this.name.toLowerCase().replace(/\W+/g, "-");
  }
}

@Controller("/seeds")
@sealed
export class SeedController {
  constructor(
    @Inject("rows") private readonly rows: SeedRow[],
    @Inject("clock") private readonly now: () => number,
  ) {}

  @http.Get("/")
  list(@Inject("query") family?: Family): SeedRow[] {
    return this.rows.filter((row) => !family || row.family === family);
  }

  @http.Post("/")
  async create(name: string): Promise<SeedRow> {
    const row = Object.assign(new SeedRow(), <Partial<SeedRow>>{ id: this.now(), name });
    this.rows.push(row);
    return row;
  }

  @http.Get("/routes") static describe() {
    return { routes, columns: columns.get(SeedRow.prototype) };
  }
}
