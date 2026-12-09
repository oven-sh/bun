declare function $atomOf(name): i32;

/** All its properties are in a record, and so is its prototype. */
export class Error {
  readonly $more: $Record<unknown> = new $Record<unknown>(6);

  constructor(message?: string, options?) {
    this.$more.$parent = $prototypeOfErrors(this.$home());
    if (message !== undefined) $isUnknown(message) ? this.$more.$withhold("message") : this.$more.$hide("message", message);
    if (options !== undefined && "cause" in options) this.$more.$hide("cause", options.cause);
  }

  /** What `super` does */
  $start(message: unknown, options: unknown, more: unknown): void {
    if (message !== undefined) this.$more.$hide("message", $textOf(message));
    if (options instanceof $Record && options.$has("cause")) this.$more.$hide("cause", options.$get("cause"));
  }

  get name(): string {
    return $textOf(this.$more.$readFor($atomOf("name"), this) ?? "Error");
  }

  get message(): string {
    return $textOf(this.$more.$readFor($atomOf("message"), this) ?? "");
  }

  set message(text: string) {
    this.$add("message", text);
  }

  get cause(): unknown {
    return this.$more.$getFor("cause", this);
  }

  get $hasCause(): boolean {
    return this.$more.$hasOwn("cause");
  }

  /** The places are not known. */
  get stack(): string | undefined {
    this.$place();
    return this.$more.$getFor("stack", this) as string | undefined;
  }

  private $isPlaced = false;

  /** JavaScript adds them when they are first asked for. */
  $place(): void {
    if (this.$isPlaced) return;
    this.$isPlaced = true;
    if (this.$more.$isOpen) for (const key of ["originalLine", "originalColumn", "line", "column", "sourceURL"]) this.$more.$blur(key);
    this.$more.$settle("stack", $stackFor(this, this.$head()));
  }

  $isPlace<K>(key: K): boolean {
    return key === "stack" || isPlace(key);
  }

  set stack(text: string | undefined) {
    this.$add("stack", text);
  }

  $nameIt(name: string): void {
    this.$more.$hide("name", name);
  }

  $inheritsName(): void {}

  $added(name: string): unknown {
    return this.$addedBy(name);
  }

  $addedBy<K>(key: K): unknown {
    if (key === "stack") return this.stack;
    check(!isPlace(key) || this.$more.$has(key));
    return this.$more.$getFor(key, this);
  }

  $add<K>(key: K, value: unknown): void {
    if (this.$isPlace(key)) this.$place(), this.$more.$unveil($textOf(key));
    this.$more.$setFor(key, value, this);
  }

  $remove<K>(key: K): boolean {
    if (this.$isPlace(key)) this.$place();
    return this.$more.$delete(key);
  }

  $hasAdded<K>(key: K): boolean {
    if (this.$isPlace(key)) this.$place();
    return this.$more.$has(key);
  }

  $eachAdded(visit): void {
    for (const key of this.$more.$keys()) visit(key, this.$more.$getFor(key, this));
  }

  static captureStackTrace(target, above?): void {
    $$noteStack(target);
  }

  static isError<T>(x: T): boolean {
    return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Error && $classNameOf(it) !== "DOMException");
  }

  $kind(): string {
    return "Error";
  }

  $home(): string {
    return this.$kind();
  }

  $head(): string {
    const { name, message } = this;
    return message === "" || name === "" ? name + message : name + ": " + message;
  }

  toString(): string {
    return $textOf($call0(this.$more.$readFor($atomOf("toString"), this), this));
  }
}

export class SuppressedError extends Error {
  constructor(error: unknown, suppressed: unknown, message?: string) {
    super(message);
    this.$more.$hide("error", error);
    this.$more.$hide("suppressed", suppressed);
  }

  $start(error: unknown, suppressed: unknown, message: unknown): void {
    super.$start(message, undefined, undefined);
    this.$more.$hide("error", error);
    this.$more.$hide("suppressed", suppressed);
  }

  $kind(): string {
    return "SuppressedError";
  }
}

export class AggregateError extends Error {
  constructor(errors: Each<unknown>, message?: string, options?) {
    super(message, options);
    const all: $Placed<unknown[]> = [...errors];
    this.$more.$hide("errors", all);
  }

  $start(errors: unknown, message: unknown, options: unknown): void {
    super.$start(message, options, undefined);
    const all: $Placed<unknown[]> = [...errors];
    this.$more.$hide("errors", all);
  }

  get errors(): unknown {
    return this.$more.$getFor("errors", this);
  }

  $kind(): string {
    return "AggregateError";
  }
}

function isPlace<K>(key: K): boolean {
  return key === "line" || key === "column" || key === "sourceURL" || key === "originalLine" || key === "originalColumn";
}
