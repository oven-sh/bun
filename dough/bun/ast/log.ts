export class Message implements Value {
  constructor(
    readonly text: string,
    readonly at: i32,
    readonly length: i32,
  ) {}
}

export class SourceRange implements Value {
  constructor(
    readonly loc: i32,
    readonly len: i32,
  ) {}
}

export class Log {
  /** The errors */
  readonly messages: Message[] = [];
  readonly warnings: Message[] = [];

  addError(at: i32, text: string, length: i32 = 0): void {
    this.messages.push(new Message(text, at, length));
  }

  addWarning(range: SourceRange, text: string): void {
    this.warnings.push(new Message(text, range.loc, range.len));
  }
}
