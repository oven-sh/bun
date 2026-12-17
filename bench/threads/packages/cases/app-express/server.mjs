import { once } from "node:events";
import express from "express";

const app = express();
app.use(express.json());
app.post("/users/:user/items/:item", (req, res) => res.json({ ...req.params, body: req.body }));
app.use((error, req, res, next) => res.status(500).send(error.message));

export async function start() {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}
