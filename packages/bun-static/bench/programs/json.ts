// Data whose shape is not known at compile time.
function main(rounds: number) {
  const users = Array.from({ length: 2000 }, (_, id) => ({
    id,
    name: `user ${id}`,
    active: id % 3 === 0,
    tags: ["a", "b"],
  }));
  let text = JSON.stringify(users);
  for (let n = 0; n < rounds; n++) {
    const parsed: typeof users = JSON.parse(text);
    text = JSON.stringify(parsed.map(user => ({ ...user, id: user.id + 1 })));
  }
  console.log(text.length, text.slice(0, 60));
}

main(Number(process.argv[2]));
