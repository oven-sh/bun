// The newest cycle through both heaps goes like any other. Only then does the rewriter give up on its handler.
let failures = 0;
function start() {
  const rewriter = new HTMLRewriter().on("p", { element: () => new Promise(() => {}) });
  const body = new ReadableStream({
    pull: controller => pause().then(() => (controller.enqueue("<p>"), controller.close())),
  });
  rewriter
    .transform(new Response(body))
    .text()
    .catch(() => failures++);
}
const pause = () => new Promise(resolve => setTimeout(resolve, 1));
async function main() {
  for (let count = 1; count < 6; count++) {
    failures = 0;
    for (let n = 0; n < count; n++) await pause().then(start);
    for (let n = 0; n < 50 && failures < count; n++) (await pause(), Bun.gc(true));
    console.log(failures);
  }
}
main();
