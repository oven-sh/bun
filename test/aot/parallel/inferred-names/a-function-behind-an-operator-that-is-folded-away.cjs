const said = [];
const say = value => said.push(JSON.stringify(value.name));
const first = true && function () {};
const second = false || (() => {});
const third = null ?? class {};
const fourth = 1 ? function () {} : 0;
const fifth = "" || (true && function () {});
let sixth;
sixth = true ? () => {} : 0;
const { seventh = true && function () {} } = {};
class Holder {
  field = 1 ? () => {} : 0;
}
const record = { member: 1 ? class {} : 0 };
[first, second, third, fourth, fifth, sixth, seventh, new Holder().field, record.member].forEach(say);
console.log(said.join(" "));
