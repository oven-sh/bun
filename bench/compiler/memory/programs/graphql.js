// A service with state: a catalog in memory, and a cache of rendered pages whose entries keep being replaced.
import { buildSchema, graphql } from "graphql";
import { createElement as h } from "react";
import { renderToString } from "react-dom/server";

const schema = buildSchema(`
  type Review { author: String! stars: Int! body: String! }
  type Product { id: Int! title: String! price: Float! tags: [String!]! reviews: [Review!]! }
  type Query { products(from: Int!): [Product!]! }`);
const row = id => ({
  id,
  title: `Product number ${id}`,
  price: id * 1.25,
  tags: [`tag-${id % 50}`, `brand-${id % 300}`],
  reviews: [1, 2, 3].map(n => ({ author: `user${(id * n) % 9000}`, stars: n, body: `Review ${n} of product ${id}.` })),
});
const products = Array.from({ length: 50_000 }, (_, id) => JSON.parse(JSON.stringify(row(id))));
const rootValue = { products: ({ from }) => products.slice(from, from + 10) };
const source = "query($from: Int!) { products(from: $from) { id title price tags reviews { author stars body } } }";
const Product = ({ title, reviews }) =>
  h("li", null, h("h2", null, title), ...reviews.map(review => h("p", { title: review.author }, review.body)));

const cache = new Map();
let requests = 0;
Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT),
  async fetch(request) {
    const from = request.url.endsWith("/first") ? 0 : (requests++ * 7919) % products.length;
    const { data } = await graphql({ schema, source, rootValue, variableValues: { from } });
    const html = renderToString(h("ul", null, ...data.products.map(product => h(Product, product))));
    cache.set(from, { data, html });
    if (cache.size > 1000) cache.delete(cache.keys().next().value);
    return new Response(html);
  },
});
