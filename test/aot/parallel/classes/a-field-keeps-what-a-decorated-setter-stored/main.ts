function observe(target: any, key: string): void {
  Object.defineProperty(target, key, { set: target[key + "Changed"] });
}
function mark(_target: unknown, _key: string): void {}
const symbol = Symbol();
class Box {
  first = 0;
  @observe size = 2;
  next!: number;
  @mark marked = 3;
  between = 0;
  ["literal"]?: number;
  [symbol]?: number;
  last!: number;
  #hidden!: number;
  constructor(public parameter: number) {}
  sizeChanged(value: number): void {
    this.next = this.between = this.last = this.#hidden = this[symbol] = value;
  }
  get hidden(): number {
    return this.#hidden;
  }
}
const box = new Box(1);
console.log(JSON.stringify(Object.entries(box)), box.hidden, box[symbol]);
export {};
