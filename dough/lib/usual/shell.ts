import { Blob } from "./bodies.ts";
import { Buffer } from "./bytes.ts";
import { Script } from "./node-bun-shell-script.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";

export { braces, escape } from "./node-bun-shell-script.ts";

type Environment = $Shared<$Record<string | undefined>>;

class ShellOutput {
  constructor(
    public stdout: Buffer,
    public stderr: Buffer,
    public exitCode: number,
  ) {}

  $show(p): void {
    const all = new $Record<unknown>();
    all.$set("stdout", this.stdout);
    all.$set("stderr", this.stderr);
    all.$set("exitCode", this.exitCode);
    for (const name of ["text", "json", "arrayBuffer", "bytes", "blob"]) all.$set(name, $verbatim("[Function: " + name + "]"));
    p.shownAs(all, "ShellOutput");
  }

  text(encoding?: string): string {
    return this.stdout.toString(encoding);
  }

  json<T = unknown>(): $Shared<T> {
    return JSON.parse<$Shared<T>>(this.stdout.toString());
  }

  arrayBuffer(): ArrayBuffer {
    return this.stdout.buffer;
  }

  bytes(): $Uint8Array {
    return new $Uint8Array(this.stdout.buffer);
  }

  blob(): Blob {
    return new Blob([this.stdout]);
  }
}

/** It has a `toJSON` of its own. */
class $Buffer extends Buffer {
  $besides(): string {
    return ", toJSON: [Function: lazyBufferToHumanReadableString]";
  }
}

export class ShellError extends Error {
  exitCode: number;
  stdout: Buffer;
  stderr: Buffer;

  constructor(private readonly $output: ShellOutput) {
    super("Failed with exit code " + $output.exitCode);
    this.exitCode = $output.exitCode;
    this.stdout = $output.stdout;
    this.stderr = $output.stderr;
    this.name = "ShellError";
  }

  get info(): $Placed<{ exitCode: number; stderr: Buffer; stdout: Buffer }> {
    return { exitCode: this.$output.exitCode, stderr: this.$output.stderr, stdout: this.$output.stdout };
  }

  $eachOwn(visit): void {
    visit("exitCode", this.exitCode);
    visit("stdout", this.stdout);
    visit("stderr", this.stderr);
  }

  $show(p): void {
    p.headOf(this);
    p.add(p.around("\n ", "exitCode", "<r><d>:<r> ")), p.value(this.exitCode);
    p.add(p.around("<d>,<r>\n   ", "stdout", "<r><d>:<r> ") + JSON.stringify(this.stdout.toString()));
    p.add(p.around("<d>,<r>\n   ", "stderr", "<r><d>:<r> ") + JSON.stringify(this.stderr.toString()) + p.around("<d>,<r>", "", ""));
  }

  text(encoding?: string): string {
    return this.$output.text(encoding);
  }

  json<T = unknown>(): $Shared<T> {
    return this.$output.json<T>();
  }

  arrayBuffer(): ArrayBuffer {
    return this.$output.arrayBuffer();
  }

  bytes(): $Uint8Array {
    return this.$output.bytes();
  }

  blob(): Blob {
    return this.$output.blob();
  }
}

export class ShellPromise extends Promise<ShellOutput> {
  private hasRun = false;

  constructor(
    private readonly script: Script,
    private isStrict: boolean,
  ) {
    super();
  }

  $isHeir(): boolean {
    return true;
  }

  $wake(step: Own<$Step>): void {
    this.run();
    super.$wake(step);
  }

  private end(code: int, stdout: Buffer, stderr: Buffer): void {
    if (this.isStrict && code !== 0) this.$fail(new ShellError(new ShellOutput(new $Buffer(stdout.$items), new $Buffer(stderr.$items), code)));
    else this.$accept(new ShellOutput(stdout, stderr, code));
  }

  private unstarted(): Script {
    if (this.hasRun) throw new Error("Shell is already running");
    return this.script;
  }

  run(): this {
    if (this.hasRun) return this;
    this.hasRun = true;
    try {
      this.script.run((code, stdout, stderr) => this.end(code, stdout, stderr), reason => this.$fail(reason));
    } catch (e) {
      this.$fail(e);
    }
    return this;
  }

  cwd(path?: string): this {
    this.unstarted().setCwd(placeFor(path ?? ""));
    return this;
  }

  env<T>(given?: T): this {
    if (given === undefined) this.unstarted().setEnv(process.env);
    else this.unstarted().setEnv(given);
    return this;
  }

  quiet(isQuiet: boolean = true): this {
    this.unstarted().isQuiet = isQuiet;
    return this;
  }

  nothrow(): this {
    return this.throws(false);
  }

  throws(isStrict?: boolean): this {
    this.isStrict = isStrict === true;
    return this;
  }

  async text(encoding?: string): Promise<string> {
    return (await this.quiet()).text(encoding);
  }

  async json<T = unknown>(): Promise<$Shared<T>> {
    return (await this.quiet()).json<T>();
  }

  async *lines(): AsyncGenerator<string> {
    for (const line of (await this.quiet()).text().split("\n")) yield line;
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    return (await this.quiet()).arrayBuffer();
  }

  async bytes(): Promise<$Uint8Array> {
    return new $Uint8Array(await this.arrayBuffer());
  }

  async blob(): Promise<Blob> {
    return (await this.quiet()).blob();
  }
}

function placeFor(path: string): string {
  return path === "." || path === "" || path === "./" ? process.cwd() : path;
}

let place: string | undefined;
let environment: Environment | null = null;
let isStrict = true;

function start<S, A>(strings: S, ...values: A): ShellPromise {
  if (strings == null || !("raw" in strings)) throw new Error("Please use '$' as a tagged template function: $`cmd arg1 arg2`");
  const script = new Script();
  script.read(strings.raw, values);
  if (place !== undefined) script.setCwd(place);
  script.setEnv(environment ?? process.env);
  return new ShellPromise(script, isStrict);
}

export { start as $call };

export function cwd(path?: string): void {
  place = path === undefined ? path : placeFor(path);
}

export function env<T>(given?: T): void {
  if (given === undefined || $isSameObject(given, process.env)) return void (environment = null);
  if (!given) throw new TypeError("env must be an object or undefined");
  const made: Environment = new $Record<string | undefined>();
  for (const [name, value] of Object.entries(given)) made.$set(name, value === undefined ? value : $textOf(value));
  environment = made;
}

export function nothrow(): void {
  isStrict = false;
}

export function throws(yes?: boolean): void {
  isStrict = yes === true;
}
