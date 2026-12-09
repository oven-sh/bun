import { Window } from "happy-dom";
import { marked } from "marked";
import { digest, filesOf, printDigest, read } from "./inputs.js";

for (const file of filesOf("bun-types/docs", /\.mdx$/)) {
  const window = new Window({ settings: { disableCSSFileLoading: true, disableIframePageLoading: true } });
  window.document.body.innerHTML = marked.parse(read(file));
  for (const element of window.document.querySelectorAll("h2, a[href], li > code")) element.classList.add("seen");
  digest(window.document.body.innerHTML);
  await window.happyDOM.close();
}
printDigest();
