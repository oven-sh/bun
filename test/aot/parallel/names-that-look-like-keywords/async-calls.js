// `async` is an ordinary name, also in front of an argument list that looks like the parameters of an arrow function.
function async(...values) {
  return values.length === 0 ? 7 : values.join();
}

const values = [1, 2];
console.log(async(...values), async(...values, 3), async(...[4, 5]), [async(...values)]);
console.log(values ? async() : 0, values ? (values[5] ? async() : async(...values)) : async());

switch (7) {
  case async():
    console.log("case");
}

const first = async()
{
  console.log("block", first);
}

async(...values)
{
  console.log("another block");
}

const low = 1;
const high = 9;
console.log(async<low, high>(low));

const arrows = [async () => 1, async (...rest) => rest.length, async ({ a }) => a, values ? async () => 2 : async () => 3];
for (const arrow of arrows) arrow({ a: 4 }).then(console.log);
