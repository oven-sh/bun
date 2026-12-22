interface Dial {
  first(): number;
  second(): number;
  third(): number;
  fourth(): number;
  fifth(): number;
  sixth(): number;
  seventh(): number;
  eighth(): number;
  ninth(): number;
  tenth(): number;
  eleventh(): number;
  size: number;
  twelfth(): number;
}
function makeDial(start: number): Dial {
  let at = start;
  let kept: () => number = () => -1;
  return {
    first: () => at + 0,
    second: () => at + 1,
    third: () => at + 2,
    fourth: () => at + 3,
    fifth: () => at + 4,
    sixth: () => at + 5,
    seventh: () => at + 6,
    eighth: () => at + 7,
    ninth: () => at + 8,
    tenth: (kept = () => ++at),
    eleventh: () => at + 10,
    size: kept() * 2,
    twelfth: () => at + 11,
  };
}
const dial = makeDial(10);
console.log(dial.size, dial.tenth(), dial.twelfth(), Object.keys(dial).join());
const other = makeDial(100);
console.log(other.size, other.first(), dial.first());
