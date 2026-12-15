import MarkdownIt from "markdown-it";
const md = new MarkdownIt();
const job = s => md.render(s);
const consume = s => Buffer.from(s).length;
