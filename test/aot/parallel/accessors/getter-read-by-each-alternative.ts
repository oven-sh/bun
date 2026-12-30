// `a.kind === 1 || a.kind === 2 || ..` runs the getter for every comparison, also where the getter answers with a field of the same name.
class Token {
  kind: number;
  text: string;
  next: Token = this;
  constructor(kind: number, text: string) {
    this.kind = kind;
    this.text = text;
  }
}
class Cursor {
  reads = 0;
  token: Token;
  constructor(token: Token) {
    this.token = token;
  }
  get kind() {
    this.reads++;
    return this.token.kind;
  }
  get text() {
    this.token = this.token.next;
    return this.token.text;
  }
}
function isOneOf(cursor: Cursor) {
  return cursor.kind === 1 || cursor.kind === 2 || cursor.kind === 3 || cursor.kind === 7;
}
function isNoneOf(cursor: Cursor) {
  return cursor.text !== "a" && cursor.text !== "b" && cursor.text !== "c";
}
const cursors: Cursor[] = [];
for (let kind = 0; kind < 9; kind++) cursors.push(new Cursor(new Token(kind, "xabcxxcba".charAt(kind))));
for (let place = 1; place < cursors.length; place++) cursors[place - 1]!.token.next = cursors[place]!.token;
for (const cursor of cursors) console.log(isOneOf(cursor), cursor.reads, isNoneOf(cursor), cursor.token.kind);
