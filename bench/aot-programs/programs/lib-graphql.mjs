import { rand, pick, vocabulary, start, done } from "../harness.mjs";
import { buildSchema, graphqlSync } from "graphql";
const words = vocabulary(2000);
const record = id => ({
  id,
  name: pick(words) + " " + pick(words),
  age: rand(90),
  score: rand(10000) / 100,
  tags: [pick(words), pick(words)],
  address: { city: words[rand(50)], zip: rand(99999) },
  active: rand(2) === 0,
});
const schema = buildSchema(
    "type A { city: String zip: Int } type U { id: Int name: String age: Int score: Float tags: [String] address: A } type Query { users(n: Int): [U] }",
  ),
  data = Array.from({ length: 100 }, (_, i) => record(i));
start();
let n = 0;
for (let i = 0; i < 2000; i++)
  n += graphqlSync({
    schema,
    source: `{ users(n: ${rand(100)}) { id name age score tags address { city zip } } }`,
    rootValue: { users: ({ n }) => data.slice(0, n) },
  }).data.users.length;
done(n);
