// A chat in a terminal: answers stream in as JSON events, are validated, parsed as Markdown, highlighted and drawn.
import hljs from "highlight.js";
import { Box, render, Static, Text } from "ink";
import { marked } from "marked";
import { Writable } from "node:stream";
import { createElement as h } from "react";
import { z } from "zod";
import { sources } from "./sources.js";

const Event = z.object({ type: z.literal("delta"), index: z.number().int(), text: z.string() });

function Block({ token }) {
  if (token.type !== "code") return h(Text, { bold: token.type === "heading" }, token.raw.trim());
  const pieces = hljs.highlight(token.text, { language: "typescript" }).value.split(/<\/?span[^>]*>/);
  const colored = pieces.map((piece, key) => h(Text, { key, color: key % 2 ? "cyan" : undefined }, piece));
  return h(Box, { borderStyle: "round" }, h(Text, null, colored));
}

function Message({ text }) {
  const blocks = marked.lexer(text).map((token, key) => h(Block, { key, token }));
  return h(Box, { flexDirection: "column" }, blocks);
}

function Chat({ history, text }) {
  const earlier = h(Static, { items: history }, (text, key) => h(Message, { key, text }));
  return h(Box, { flexDirection: "column" }, earlier, h(Message, { text }));
}

let lastFrame = "";
const stdout = new Writable({
  decodeStrings: false,
  write(chunk, _, done) {
    lastFrame = chunk;
    done();
  },
});
stdout.columns = 120;

let history = [];
const app = render(h(Chat, { history, text: "" }), { stdout, debug: true, patchConsole: false });
for (const [path, code] of sources("node_modules/rxjs/src/internal/observable", ".ts")) {
  const answer = `# ${path}\n\nThis is how the file **ends**:\n\n~~~ts\n${code.slice(-1200)}\n~~~\n`;
  let text = "";
  for (let index = 0; index < answer.length; index += 200) {
    const line = JSON.stringify({ type: "delta", index, text: answer.slice(index, index + 200) });
    text += Event.parse(JSON.parse(line)).text;
    app.rerender(h(Chat, { history, text }));
    await new Promise(setImmediate);
  }
  history = [...history, text];
}
console.log(history.length, Bun.hash(lastFrame));
console.log("waiting");
setInterval(() => {}, 1000);
