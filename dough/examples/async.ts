"use dough";

async function step(name: string, rounds: int): Promise<int> {
  for (let i = 0; i < rounds; i++) {
    await null;
    console.log(name, i);
  }
  return rounds;
}

async function main(): Promise<void> {
  const a = step("a", 2);
  const b = step("b", 1);
  console.log("done", (await a) + (await b));
}

main();
console.log("sync");
