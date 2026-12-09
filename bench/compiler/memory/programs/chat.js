// A terminal chat: answers stream in as Markdown, the transcript is kept, and then it waits at its prompt.
import hljs from "highlight.js";
import { Box, render, Static, Text } from "ink";
import { marked } from "marked";
import { Writable } from "node:stream";
import { createElement as h } from "react";
import { z } from "zod";
import { digest, filesOf, printDigest, read } from "./inputs.js";

const Delta = z.object({ type: z.literal("delta"), index: z.number(), text: z.string() });
const show = token =>
  token.type === "code" ? hljs.highlight(token.text, { language: "typescript" }).value : token.raw;
const Message = ({ tokens }) =>
  h(
    Box,
    { flexDirection: "column", borderStyle: "round" },
    tokens.map((token, key) => h(Text, { key, bold: token.type === "heading" }, show(token))),
  );
const App = ({ transcript, tokens }) =>
  h(
    Box,
    { flexDirection: "column" },
    h(Static, { items: transcript }, (message, key) => h(Message, { key, tokens: message.tokens })),
    h(Message, { tokens: tokens.slice(-6) }),
  );

const stdout = Object.assign(new Writable({ write: (chunk, encoding, done) => done() }), { columns: 120, rows: 50 });
let transcript = [];
const app = render(h(App, { transcript, tokens: [] }), { stdout, patchConsole: false, debug: true });
for (const file of filesOf("bun-types/docs/runtime", /\.mdx$/).slice(0, 30)) {
  const answer = read(file).slice(0, 6000);
  let text = "";
  for (let index = 0; index < answer.length; index += 400) {
    const event = JSON.stringify({ type: "delta", index, text: answer.slice(index, index + 400) });
    text += Delta.parse(JSON.parse(event)).text;
    app.rerender(h(App, { transcript, tokens: marked.lexer(text) }));
    await new Promise(setImmediate);
  }
  transcript = [...transcript, { text, tokens: marked.lexer(text) }];
  digest(JSON.stringify(transcript));
}
printDigest();
setInterval(() => {}, 500);
process.on("SIGUSR2", () => {
  app.rerender(h(App, { transcript, tokens: marked.lexer("# One more") }));
  digest(JSON.stringify(transcript));
  printDigest();
});
