// PerformanceObserver, for marks and measures. An observer of the engine takes over for any other kind of entry that Bun has.
// Spelled: \bPerformanceObserver\b

const marks = require("./marks");

/** Bun has no entries for collections. */
const OWN_TYPES = ["mark", "measure", "gc"];

class EntryList {
  #entries;
  constructor(entries) {
    this.#entries = entries.sort((a, b) => a.startTime - b.startTime);
  }
  getEntries() {
    return [...this.#entries];
  }
  getEntriesByType(type) {
    if (!arguments.length) throw missingArgument();
    return this.#entries.filter(entry => entry.entryType === `${type}`);
  }
  getEntriesByName(name, type = undefined) {
    if (!arguments.length) throw missingArgument();
    return (type === undefined ? this.#entries : this.getEntriesByType(type)).filter(entry => entry.name === `${name}`);
  }
}
delete Object.setPrototypeOf(EntryList.prototype, PerformanceObserverEntryList.prototype).constructor;
const missingArgument = () => require("./errors").codedError(TypeError, "ERR_MISSING_ARGS", "Not enough arguments");

/** The types that it is to observe from now on, if they are all among ours. */
function typesAfter(options, earlier) {
  if (!$isObject(options) || $prelude.kindToPrint(options) !== "Object") return;
  const { entryTypes, type, buffered } = $optionsIn(options);
  const isList = entryTypes !== undefined;
  if (isList ? type !== undefined || !Array.isArray(entryTypes) || !entryTypes.length : type === undefined) return;
  const given = isList ? [...entryTypes] : [type];
  if (!given.every(type => OWN_TYPES.includes(type)) || (earlier && earlier.isList !== isList)) return;
  const types = given.filter(type => type !== "gc");
  return {
    isList,
    types: earlier && !(isList && types.length) ? [...new Set([...earlier.types, ...types])] : types,
    bufferedType: buffered && !isList && types[0],
  };
}

function observerClass(key) {
  class PerformanceObserver {
    #callback;
    #observed;
    #entries = [];
    #real;
    /** For the entries of Node's modules in the library. */
    #ofModules;
    /** It belongs to the Bun.ModuleGraph that has made it, whoever makes the entries. */
    #context = $optional("./module-graphs")?.firstContextOf($sys.context());
    constructor(callback) {
      if (typeof callback !== "function") return Reflect.construct($inEngine(key), arguments);
      this.#callback = callback;
    }
    static get supportedEntryTypes() {
      return key === "PerformanceObserver"
        ? Object.freeze($data.entryTypes)
        : [...$data.entryTypes, "dns", "function", "http", "http2", "net", "quic"].sort();
    }

    #add = entry => {
      if (this.#observed.types.includes(entry.entryType) && this.#entries.push(entry) === 1)
        $prelude.soon(() => this.#deliver());
    };
    #deliver() {
      if (!this.#entries.length) return;
      const graphs = $optional("./module-graphs");
      if (this.#context && graphs.isDisposed(this.#context)) return this.disconnect();
      const call = () => this.#callback(new EntryList(this.#entries.splice(0)), this);
      graphs ? graphs.inGraphOf(this.#context, call) : call();
    }
    #moveToEngine() {
      const real = new ($inEngine(key))(list => this.#callback(list, this));
      if (this.#observed?.isList) real.observe({ entryTypes: this.#observed.types });
      else for (const type of this.#observed?.types ?? []) real.observe({ type });
      marks.observers.delete(this.#add);
      return real;
    }

    observe(options = undefined) {
      if ($prelude.isHost(this)) return $inEngine(key).prototype.observe.call(this, options);
      const observed = !this.#real && typesAfter(options, this.#observed);
      // Code in the engine makes its marks there. The engine lacks the earlier ones, though.
      if (!observed || ($prelude.isHost(this.#callback) && !observed.bufferedType)) {
        $prelude.engine("noteObserver", (this.#real ??= this.#moveToEngine()));
        this.#real.observe(options);
        if (key === "PerformanceObserver") return;
        const { entryTypes, type } = options;
        const { NodeEntryObserver, PerformanceNodeEntry } = require("internal/shared");
        Object.setPrototypeOf(PerformanceNodeEntry.prototype, PerformanceEntry.prototype);
        Object.setPrototypeOf(PerformanceNodeEntry, PerformanceEntry);
        this.#ofModules ??= new NodeEntryObserver(this.#callback, this);
        return this.#ofModules.observe(Array.isArray(entryTypes) ? entryTypes : [...this.#ofModules.types, type]);
      }
      if (!observed.types.length) return;
      this.#observed = observed;
      marks.observers.add(this.#add);
      if (!observed.bufferedType) return;
      this.#entries = this.#entries.concat(marks.ofType(observed.bufferedType));
      try {
        this.#deliver();
      } catch (error) {
        $prelude.report(error);
      }
    }
    disconnect() {
      if ($prelude.isHost(this)) return $inEngine(key).prototype.disconnect.call(this);
      marks.observers.delete(this.#add);
      [this.#observed, this.#entries] = [undefined, []];
      this.#real?.disconnect();
      this.#ofModules?.disconnect();
    }
    takeRecords() {
      return [...this.#entries.splice(0), ...(this.#real?.takeRecords() ?? [])];
    }
  }
  const tag = { value: "PerformanceObserver", configurable: true };
  Object.defineProperty(PerformanceObserver.prototype, Symbol.toStringTag, tag);
  return $standsFor(PerformanceObserver, key);
}
$provideLazily("PerformanceObserver", () => observerClass("PerformanceObserver"));
$provideLazily("node:perf_hooks.PerformanceObserver", () => {
  const [C, Base] = [observerClass("node:perf_hooks.PerformanceObserver"), $provided("PerformanceObserver")];
  Object.setPrototypeOf(C.prototype, Base.prototype);
  return Object.setPrototypeOf(C, Base);
});
