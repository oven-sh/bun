// What static_tier/outings.h needs of the event loop and of the engine.
/** As in outings.h. */
const [START_ENGINE, AWAIT_RETURN, TAKE_OFFER] = [0, 1, 2];
const [OPEN_BELL, COUNT_POSTS, RUN_POST, RUN_VISIT] = [0, 1, 2, 3];

const runPost = () => ($sys.setContext(undefined), $sys.outing(RUN_POST));

function hearPosts() {
  for (let count = $sys.outing(COUNT_POSTS); count > 0; count--) require("./mail").postOwn(runPost);
}

function serve(request, offer) {
  if (request === START_ENGINE) $inEngine("Object");
  else if (request === AWAIT_RETURN) $prelude.awaitReturn();
  else if (request === TAKE_OFFER) $prelude.engine("offered", offer);
  else hearPosts();
}

let bell;
let senders = 0;

/** Counts what other threads may post to. Returns false if the process has no descriptor left for that. */
function expectPosts(difference) {
  const { READABLE, Watch } = require("./loop");
  if (!bell) {
    const fd = $sys.outing(OPEN_BELL);
    if (fd < 0) return false;
    (bell = new Watch(fd, hearPosts).inBackground()).context = undefined;
    bell.want(READABLE);
    $prelude.hooks.takePosts = hearPosts;
  }
  if (!senders !== !(senders += difference)) $prelude.expectEvents(difference);
  return true;
}

function prepareOutings() {
  $prelude.hooks.visit = () => $sys.outing(RUN_VISIT);
  return serve;
}

module.exports = { expectPosts, prepareOutings };
