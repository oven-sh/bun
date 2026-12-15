import katex from "katex";
const job = s => katex.renderToString(s);
const consume = s => Buffer.from(s).length;
