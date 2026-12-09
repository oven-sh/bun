import { $observeEntries, PerformanceEntry } from "./marks.ts";
import { $asTask } from "./timers.ts";

type Entries = $Shared<PerformanceEntry[]>;

const TYPES = "dns function http http2 mark measure net quic resource".split(" "), observers = new Set<PerformanceObserver>();

export class PerformanceObserverEntryList {
  readonly #all: Entries;

  constructor(all: Entries) {
    this.#all = all.toSorted((a, b) => a.startTime - b.startTime);
  }

  private $hasMore(): void {}

  getEntries(): Entries {
    return this.#all.slice();
  }

  getEntriesByType(type: string): Entries {
    return this.#all.filter(it => it.entryType === type);
  }

  getEntriesByName(name: string, type?: string): Entries {
    return this.#all.filter(it => it.name === name && (type === undefined || it.entryType === type));
  }
}

function called<A>(f, ...args: A): void {
  $calledLoosely(f, args);
}

export class PerformanceObserver {
  readonly #tell: (list: PerformanceObserverEntryList, observer: PerformanceObserver) => void;
  readonly #types = new Set<string>();
  readonly #held: PerformanceEntry[] = [];

  constructor(tell) {
    if ($isDynamic(tell)) $leaveClosed("This is there for programs without types");
    this.#tell = (list, observer) => called(tell, list, observer);
  }

  private $hasMore(): void {}

  static get supportedEntryTypes(): $Shared<string[]> {
    return Object.freeze(TYPES.slice());
  }

  #hand(entries: PerformanceEntry[]): void {
    const wasEmpty = this.#held.length === 0;
    this.#held.push(...entries);
    if (wasEmpty && entries.length > 0) $asTask(() => void (this.#held.length > 0 && this.#tell(new PerformanceObserverEntryList(this.takeRecords()), this)));
  }

  $note(entry: PerformanceEntry): void {
    if (this.#types.has(entry.entryType)) this.#hand([entry]);
  }

  observe(options): void {
    if ($isDynamic(options) || "type" in options === "entryTypes" in options) $leaveClosed("This is there for programs without types");
    if ("entryTypes" in options) this.#types.clear();
    for (const it of "entryTypes" in options ? options.entryTypes : [options.type]) this.#types.add(it);
    for (const it of this.#types) check(["function", "mark", "measure"].includes(it) || !TYPES.includes(it));
    observers.add(this);
    if ("type" in options && "buffered" in options && options.buffered) this.#hand(performance.getEntriesByType(options.type));
  }

  takeRecords(): Entries {
    return this.#held.splice(0);
  }

  disconnect(): void {
    this.#held.length = 0;
    this.#types.clear();
    observers.delete(this);
  }
}

$observeEntries(entry => {
  for (const it of observers) it.$note(entry);
});
