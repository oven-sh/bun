/**
 * Lending seeds to members: storage, events and the rules of the library.
 * The function `legacyImport` at the end holds three deliberate type errors.
 */
import Allotment, { Circle, Feature, Geometry, Square, drainage, type Plot } from "./shapes";
import * as types from "./types";
import { LOG_LEVELS, describeLoan, err, groupBy, isStatus, memberId, ok, pluck, seedId } from "./types";
import type {
  DeepPartial,
  Draft,
  Entity,
  EventName,
  Handlers,
  Loan,
  LogLevel,
  Logger,
  Member,
  MemberId,
  Predicate,
  Result,
  Seed,
  SeedId,
  Wire,
} from "./types";

export type { Loan, Member, Seed };
export type { Point as Position } from "./shapes";
export { Facing, Soil } from "./shapes";
export * as shapes from "./shapes";

declare module "./types" {
  interface EventMap {
    "plot:assigned": { plot: Plot; member: MemberId };
  }
}

declare const console: { log(...values: unknown[]): void };
declare function setTimeout(callback: () => void, ms: number): unknown;

const config = {
  maxGrams: 50,
  holdDays: 14,
  pageSize: 20,
  level: "info",
} satisfies { level: LogLevel; [setting: string]: number | string };

export class LibraryError extends Error {
  override readonly name = "LibraryError";

  constructor(
    readonly code: "NOT_FOUND" | "OUT_OF_STOCK" | "LIMIT",
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }

  override toString(): string {
    return `${this.code}: ${this.message}`;
  }
}

export function createLogger(scope: string, level: LogLevel = config.level): Logger {
  const log = (message: string, ...details: unknown[]) => {
    if (LOG_LEVELS.indexOf(logger.level) <= LOG_LEVELS.indexOf("info")) {
      console.log(`[${scope}] ${message}`, ...details);
    }
  };
  const logger: Logger = Object.assign(log, {
    level,
    child: (name: string) => createLogger(`${scope}/${name}`, logger.level),
  });
  return logger;
}

export interface Repository<T extends Entity<unknown>> {
  find(id: T["id"]): Promise<T | undefined>;
  save(record: T): Promise<T>;
  where(test: Predicate<T>): AsyncIterable<T>;
}

export class MemoryRepository<T extends Entity<unknown>> implements Repository<T> {
  private readonly records = new Map<T["id"], T>();

  constructor(private readonly latency = 0) {}

  private wait(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, this.latency));
  }

  async find(id: T["id"]): Promise<T | undefined> {
    await this.wait();
    return this.records.get(id);
  }

  async save(record: T): Promise<T> {
    await this.wait();
    this.records.set(record.id, record);
    return record;
  }

  async *where(test: Predicate<T>): AsyncGenerator<T, void, undefined> {
    let index = 0;
    for (const record of this.records.values()) {
      if (test(record, index++)) yield record;
    }
  }
}

class Events {
  private handlers: Handlers[] = [];

  subscribe(handlers: Handlers): () => void {
    this.handlers.push(handlers);
    return () => {
      this.handlers = this.handlers.filter((other) => other !== handlers);
    };
  }

  async publish<Name extends EventName>(name: Name, event: types.EventMap[Name]): Promise<void> {
    await Promise.all(this.handlers.map((handlers) => handlers[name]?.(event)));
  }
}

function merge<T extends object>(base: T, patch: DeepPartial<T>): T {
  const result = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch as object)) {
    const current = result[key];
    const nested = typeof current === "object" && current !== null && !Array.isArray(current);
    result[key] = nested ? merge(current as object, value) : value;
  }
  return result as T;
}

export class LibraryService {
  readonly events = new Events();
  private loans: Loan[] = [];

  constructor(
    private readonly seeds: Repository<Seed>,
    private readonly members: Repository<Member>,
    protected readonly log: Logger = createLogger("library"),
  ) {}

  async addSeed({ id, tags = [], ...draft }: Draft): Promise<Seed> {
    const seed = await this.seeds.save({
      ...draft,
      id: id ?? seedId(draft.name.replace(/\s+/g, "-")),
      tags: [...new Set(tags)],
      createdAt: new Date(0),
    });
    await this.events.publish("seed:added", { seed });
    return seed;
  }

  async lend(id: SeedId, to: MemberId, grams: number): Promise<Result<types.Status<"lent">, LibraryError>> {
    const [seed, member] = await Promise.all([this.seeds.find(id), this.members.find(to)]);
    if (!seed || !member) {
      return err(new LibraryError("NOT_FOUND", `No ${seed ? "member" : "seed"} of that id`));
    }
    if (seed.stock * seed.grams < grams) {
      return err(new LibraryError("OUT_OF_STOCK", `${seed.name} is out of stock`));
    }
    const held = this.loans.filter(isStatus("lent")).filter((loan) => loan.member === to);
    if (pluck(held, "grams").reduce((a, b) => a + b, grams) > config.maxGrams) {
      return err(new LibraryError("LIMIT", `More than ${config.maxGrams} g`));
    }
    const loan = { status: "lent", seed: id, member: to, grams } as const;
    this.loans.push(loan);
    seed.stock -= Math.ceil(grams / seed.grams);
    await this.events.publish("seed:lent", loan);
    return ok(loan);
  }

  async updateSettings(id: MemberId, patch: DeepPartial<Member["settings"]>): Promise<Member> {
    try {
      const member = await this.members.find(id);
      types.assert(member, "Unknown member");
      const settings = merge<Member["settings"]>(member.settings, patch);
      return await this.members.save({ ...member, settings });
    } catch (cause: unknown) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new LibraryError("NOT_FOUND", detail, { cause });
    } finally {
      this.log("settings touched", id);
    }
  }

  async assign(allotment: Allotment, member: Member): Promise<Plot | null> {
    const free = [...allotment].filter((plot) => plot.tenant === undefined);
    const nearest = free.sort((a, b) => Geometry.distance(a.origin) - Geometry.distance(b.origin))[0];
    if (!nearest) return null;
    nearest.tenant = member.id;
    member.plot = nearest;
    await this.events.publish("plot:assigned", { plot: nearest, member: member.id });
    return nearest;
  }

  async sowable(month: number): Promise<Wire.Page<Seed>> {
    types.assertMonth(month);
    const items: Wire.Encoded<Seed>[] = [];
    for await (const seed of this.seeds.where(({ sow: [from, to] }) => from <= month && month <= to)) {
      items.push({ ...seed, createdAt: seed.createdAt.toISOString() });
      if (items.length === config.pageSize) return { items, next: seed.id };
    }
    return { items, next: null };
  }

  summary(): string[] {
    const groups = groupBy(this.loans, (loan) => loan.status);
    return (Object.keys(groups) as (keyof typeof groups)[]).flatMap((status) => groups[status]!.map(describeLoan));
  }
}

export async function main(): Promise<number> {
  const members = new MemoryRepository<Member>();
  const service = new LibraryService(new MemoryRepository<Seed>(1), members);
  const log = createLogger("demo").child("events");
  const stop = service.events.subscribe({
    "seed:lent": ({ seed, grams }) => log(`${grams} g of ${seed}`),
    "plot:assigned": async ({ plot }) => log(`${plot}`, drainage(plot.soil), plot.has(Feature.Tap)),
  });

  const member = await members.save({
    id: memberId(7),
    createdAt: types.toDate(2024, 3),
    email: "member@example.com",
    settings: { newsletter: true, reminders: { daysBefore: 3, channels: ["mail"] } },
  });
  const draft = { name: "Runner bean", family: "legume", sow: [5, 7], grams: 20, stock: 4 } satisfies Draft;
  const bean = await service.addSeed(draft);
  const results = [await service.lend(bean.id, member.id, 30), await service.lend(bean.id, member.id, 30)];
  for (const result of results) {
    log(result.ok ? result.value.status : result.error.code);
  }

  const plot = await service.assign(new Allotment<Plot>([new Circle({ x: 9, y: 4 }, 2), new Square(3)]), member);
  log("fits", plot?.plant("legume").capacity("legume", 3), plot?.isRound() ? plot.radius : "angular");
  await service.updateSettings(member.id, { reminders: { daysBefore: 5 } });
  void service.events.publish("seed:returned", { seed: bean.id, member: member.id });
  stop();

  // @ts-expect-error a seed id is not a member id
  await service.lend(bean.id, bean.id, 1);
  return service.summary().length + (await service.sowable(6)).items.length;
}

export function legacyImport(rows: string[][], lookup: Map<string, Seed>): Draft[] {
  return rows.map(([name, grams, parent]) => {
    const weight: number = grams;
    const family = lookup.get(parent).family;
    return { name, family, grams: weight, sow: [3, 13], stock: 0 };
  });
}
