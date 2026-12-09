// Copies count on the members of an enum, whose numbers lead back to the names.
var State;
(function (State) { for (const [i, name] of "DATA TEXT RAW SCRIPT PLAIN OPEN CLOSE NAME A1 B1 C1 D1".split(" ").entries()) State[(State[name] = i)] = name; })(State || (State = {}));
const mixed = { size: 4, Most: 2 };
for (let i = 0; i < 4; i++) mixed[i] = i * i;
function way(s) { switch (s) { case State.DATA: return 1; case State.TEXT: return 2; case State.NAME: return 3; case State.D1: return 4; default: return 5; } }
const back = s => State[s]?.length ?? 9;
const look = i => mixed[i % mixed.size] + mixed.Most;
let sum = 0;
for (let i = 0; i < 300000; i++) {
  sum = (sum * 3 + way(i % 14) + back(i % 14) * 7 + look(i) * 11) % 1000003;
  if (i === 200000) State.NAME = 8;
  if (i === 220000) State[(State.E1 = 12)] = "E1";
  if (i === 240000) delete State[3], delete State.D1;
  if (i === 260000) (mixed.Most = 3), (mixed[1] = 50), (State[0] = "");
}
console.log(sum, Object.keys(State).join(), JSON.stringify(mixed));
