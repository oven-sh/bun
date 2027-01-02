// Lets a subscriber change the headers of a request that the engine makes.

const isStaticList = x => !$prelude.isHost(x) && Array.isArray(x);
const realList = x => (isStaticList(x) ? $prelude.engine("list", ...x) : x);
let hasAdapted = false;
/** For "undici:request:create" of the engine's fetch, which only takes its own arrays as lists of headers or of values. */
function publishRequest(channel, message) {
  const request = $prelude.isHost(message) && message.request;
  const shared = $prelude.isHost(request) && Object.getPrototypeOf(request);
  if (!shared?.addHeader) return channel?.publish(message);
  if (!hasAdapted) {
    const add = shared.addHeader;
    shared.addHeader = function addHeader(key, value) {
      return Reflect.apply(add, this, [key, realList(value)]);
    };
    hasAdapted = true;
  }
  channel?.publish(message);
  const { headers } = request;
  const items = Array.isArray(headers) ? [...headers] : [];
  if (isStaticList(headers) || items.some(isStaticList)) request.headers = realList(items.map(realList));
}

module.exports = { publishRequest };
