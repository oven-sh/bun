// Flags: --define=LEVEL=config.level
// Reference: bun build --compile
/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
declare const LEVEL: string;
const h = (tag: unknown, props: unknown, ...children: unknown[]): any => children;
const Fragment = () => null;
const Item = () => null;
function before(config: { level: string }) {
  return LEVEL;
}
function inside(config: { level: string }) {
  return [LEVEL, <Item>{LEVEL}</Item>, LEVEL, <>{LEVEL}</>, LEVEL];
}
function after(config: { level: string }) {
  return LEVEL;
}
console.log(before({ level: "before" }), JSON.stringify(inside({ level: "inside" })), after({ level: "after" }));
export {};
