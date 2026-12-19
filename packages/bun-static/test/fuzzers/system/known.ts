// Differences that run.ts counts and does not report.

/** The first lines that differ, and Bun's log up to there and in full. */
type Difference = { mode: string; isWild: boolean; ours: string; theirs: string; before: string; all: string };
type Known = { suite: string; why: string; test(d: Difference): boolean; goesOn?: boolean; isRare?: boolean };
/** The rest of the case is not compared. */
const ends = (suite: string, why: string, test: Known["test"]): Known => ({ suite, why, test });
/** Only that part of such a line is free. */
const within = (suite: string, why: string, line: RegExp, part: RegExp): Known => ({
  suite,
  why,
  goesOn: true,
  test: d => line.test(d.theirs) && d.ours.replace(part, "") === d.theirs.replace(part, ""),
});
/** Its test is wide, so it becomes a finding if it holds in more than one run of 250. */
const rare = (...args: Parameters<typeof ends>): Known => ({ ...ends(...args), isRare: true });
const either = (d: Difference, line: RegExp) => line.test(d.ours) || line.test(d.theirs);

export const KNOWN: Known[] = [
  ends(
    "bodies",
    "as in the standard, a Request that is both input and options gives up its body",
    d => d.before.includes(">Request <Request> <Request>") && d.ours.includes("INVALID_STATE"),
  ),
  ends(
    "bodies",
    "a long body comes in one chunk",
    d => d.ours === 'drain [[],Buffer""]' && /…\d{5}.*^>reader/ms.test(d.before),
  ),
  ends(
    "sockets",
    "as in Node.js, a paused socket does not notice a close with unread input",
    d => d.theirs.startsWith("tcp error EPIPE") && d.before.includes(">pause") && d.ours.includes("WRITE_AFTER_END"),
  ),
  within("utilities", "Bun gives a sign to a zero that it stores as a double", /^YAML.stringify/, /\+(?=0)/g),
  ends(
    "endings",
    "Bun goes on after an error until a signal ends it",
    d => d.theirs.startsWith('status a null "SIG') && /^>signal.*^>throws/ms.test(d.before),
  ),
  ends(
    "files",
    "the size of a slice of a directory",
    d => /^file.size 40\d\d/.test(d.theirs) && /exists false.*file.slice/s.test(d.before),
  ),
  ends(
    "clients",
    "Bun's collector ends the link of a signal to a complete body",
    d => /Length: 3.*>wrap.*>collect.*>abort/s.test(d.before) && / rejects/.test(d.ours),
  ),
  within("bodies", "Bun respells a type that it knows", /^blob/, / ?charset=[\w-]+/),
  ends(
    "bodies",
    "as in the standard, the field and not the form gives a Blob its type",
    d =>
      /^blob.*x-www-form/.test(d.theirs) &&
      /content-type.*URLSearchParams|URLSearchParams.*content-type/is.test(d.before),
  ),
  ends(
    "servers",
    "Bun has no 431 for a request that has waited",
    d => d.ours.includes("FieldsTooLarge") && d.theirs.startsWith("bun status BadRequest"),
  ),
  ends(
    "servers",
    "each read reports the error again, and Bun's are longer",
    d => d.ours.startsWith("node clientError") && /…\d{5}.*^node clientError/ms.test(d.before),
  ),
  rare(
    "web",
    "a return behind a pending next cancels a job sooner",
    d => /^>next.*^>return/ms.test(d.before) && d.theirs.startsWith("controller."),
  ),
  ends(
    "servers",
    "Bun.serve says Continue before it refuses a method",
    d => d.ours.startsWith("bun status Continue") && d.theirs.includes("NotImplemented"),
  ),
  rare(
    "servers",
    "whether a handler has begun its answer when its body turns out malformed",
    d =>
      /^>handler \w+ "(slow|stream)".*Encoding/s.test(d.before) &&
      /^bun (status|request)/.test(d.theirs) &&
      (d.ours.includes("BadRequest") ||
        (d.theirs.startsWith("bun request") &&
          d.theirs.includes("transfer-encoding") &&
          d.ours.startsWith("bun status"))),
  ),
  ends(
    "framing",
    "Bun.serve also closes for Proxy-Connection",
    d => d.ours === "END" && /^>bun.*Proxy-Connection: close/.test(d.before.replaceAll('" "', "")),
  ),
  ends(
    "litter",
    "a dropped reader keeps its connection until that is idle or has much unread",
    d => d.ours.startsWith("kept endless") && d.before.includes("lock"),
  ),
  ends("litter", "a signal that lasts keeps a stalled pipe, which would hear of the abort", d =>
    d.before.startsWith(">largeSignal pipe"),
  ),
  ends("children", "the name of the temporary directory, in another encoding", d =>
    [d.ours, d.theirs].every(line => /"(潴汯⼠|746f6f6c202f|dG9vbCAv)/.test(line)),
  ),
  within("members", "Bun names the directory with a slash", /^chdir throws/, /\/?(?=",dest)/),
  ends(
    "holds",
    "Bun waits for an input that is destroyed",
    d => d.ours.startsWith("free input") && d.before.includes("input.destroy"),
  ),
  ends(
    "holds",
    "Bun does not wait for a second reader",
    d => d.ours.startsWith("held bunInput") && /release.*\.read(?!.*(release|cancel))/s.test(d.before),
  ),
  ends(
    "files",
    "Bun does not try to read an empty file",
    d => /^file.\w+ (\w*""|rejects Syntax)/.test(d.theirs) && d.ours.includes("EBADF"),
  ),
  ends(
    "websockets",
    "a control character in the reason of the handshake",
    d => d.ours.startsWith("open") && /101 \S*\\u00/.test(d.before),
  ),
  within("members", "as in Node.js, keys have classes of their own", /^>/, /(Private|Public)(?=KeyObject)/g),
  ends("closed", "as in Node.js, a file is in the way of a directory even behind a new one", d =>
    /^f throws EEXIST.*\.\.\//.test(d.ours),
  ),
  ends("files", "the same", d => /^mkdir.*EEXIST.*\.\.\//.test(d.ours)),
  ends("files", "Bun has no file behind an empty slice", d => /^file.stat throws TypeError/.test(d.theirs)),

  ends(
    "bodies",
    "Bun decodes UTF-16 in a body that has been a Blob",
    d =>
      /^(text|json) /.test(d.theirs) &&
      d.before.includes("ÿþ") &&
      /clone|<(Blob|Request|Response|ReadableStream)>/.test(d.before),
  ),
  ends(
    "bodies",
    "as in the standard, a chunk has to be bytes",
    d => /^(blob|readableStreamToBlob) rejects TypeError\(\)/.test(d.ours) && d.before.includes(">chunks"),
  ),
  ends(
    "events",
    "the engine takes over a target or an event that is in use",
    d =>
      d.mode.startsWith("open") &&
      /^heard.*^>(onabort|any|events\.|addAbort|aborted)/ms.test(d.before) &&
      either(d, /^(heard|past|events\.)/),
  ),
  ends(
    "events",
    "once the engine has a source, the listeners of AbortSignal.any come in another order",
    d => d.isWild && /^>any.*^>abort/ms.test(d.before) && either(d, /^heard/),
  ),
  {
    ...ends(
      "endings",
      "the origin of an error in the callback that starts the engine",
      d => d.mode.startsWith("open") && d.ours.replace("unhandledRejection", "uncaughtException") === d.theirs,
    ),
    goesOn: true,
  },
  ends("litter", "static code frees more", d => d.ours.startsWith("freed")),
  ends(
    "holds",
    "a body that nothing reads does not keep the process alive",
    d =>
      d.ours.startsWith("free fetch") && d.before.includes(">part") && !/body\.read(?!.*body\.release)/s.test(d.before),
  ),
  ends(
    "holds",
    "as in Node.js, ref() alone does not start reading",
    d =>
      d.ours.startsWith("free input") &&
      d.before.includes("input.ref") &&
      !(d.before.includes("pause") ? /on\.readable|resume|\.read/ : /on\.|resume|\.read/).test(
        d.before.split("input.ref").at(-1)!,
      ),
  ),
  within("files", "the path that an error names in a loop of links", /^(opendir|readdir).*ELOOP/, /syscall.*/),
  ends(
    "websockets",
    "the handshake is checked more strictly, and a refused one has no protocol",
    d =>
      /^error +3 ""/.test(d.ours) &&
      (d.theirs.startsWith("error") || /Accept: x|[^r]\\n/.test(/^>handshake.*/m.exec(d.before)![0])),
  ),
  ends(
    "clients",
    "a length that is wrong is always refused",
    d =>
      /InvalidContentLength|LENGTH_MISMATCH/.test(d.ours) &&
      (/rejects/.test(d.theirs) || /"HEAD |Content-Length:"/.test(d.before)),
  ),
  ends(
    "clients",
    "bytes behind the last frame of zstd are dropped",
    d => d.theirs.includes("ZstdDecompressionError") && d.ours.startsWith("fetch [["),
  ),
  within(
    "bodies",
    "the type that Bun guesses for a Blob",
    /^blob/,
    /text\/(plain|javascript);charset=utf-8|application\/javascript/,
  ),
  ends(
    "sockets",
    "impossible versions of TLS are refused a tick sooner or later",
    d => either(d, /NO_SUPPORTED_VERSIONS/) && d.all.includes("NO_SUPPORTED_VERSIONS"),
  ),
  ends(
    "servers",
    "how much of a destroyed response has been sent",
    d => d.all.includes('["destroy"]') && /^(content|node (status|closed))/.test(d.theirs),
  ),
  ends(
    "events",
    "Bun reports an earlier error for a listener without handleEvent",
    d => d.ours === "uncaught TypeError()" && d.theirs.startsWith("uncaught"),
  ),
  ends("zlib", "a chunkSize of 2 GB or more", d => /chunkSize:\d{10}/.test(d.before)),
  ends("files", "Bun ignores or misreads an encoding", d =>
    /^>readdir.*recursive:true,encoding:"(hex|latin1|buffer).*$(?!\n)|^>(write|append).*"buffer"/m.test(d.before),
  ),
  ends(
    "endings",
    "as in Node.js, a rejection is reported in its own turn",
    d =>
      /^>(rejects|catchesLate)|^in (then|input).*\n(>.*\n)*>(throws|exit.* ("x"|1.5))/m.test(d.before) &&
      (/^(status|reports|in (unhandled|onExit))/.test(d.ours) || (d.before + d.theirs).includes("in unhandled")),
  ),
  ends(
    "endings",
    "Bun leaves jobs waiting behind a callback that throws",
    d => /^in (uncaught|monitor)/m.test(d.before) && /^in (job|then|tick)/.test(d.ours),
  ),
  ends(
    "timers",
    "the number of a timer that has fired clears nothing",
    d => /^ran.*^>clearById/ms.test(d.before) && /^>clearById.*^>(refresh|unref|look)/ms.test(d.before),
  ),
  ends(
    "web",
    "a pipe reads one job later than Bun's",
    d =>
      (d.before.includes(">pipe") &&
        either(d, /^(pull|controller\.(enqueue|close|error) -?\d|pipeTo rejects "pull")/)) ||
      (d.before.includes(">pipe") && /^(sink.write|t.transform)/.test(d.theirs) && /rejects|error|signal/.test(d.all)),
  ),
  within("events", "the library's own listener on a signal that the engine has", /^state/, /-1,?|,-1/g),
  ends("events", "the same, for onabort", d => /^state.*-1/.test(d.ours) && d.before.includes(">onabort")),
  ends(
    "bodies",
    "a Request that is made of a used one",
    d =>
      /^>(reader|cancel|drain|text|json|bytes|blob|arrayBuffer|(Request|Response).*ReadableStream).*^>(Request [^\n]*<Request>|Response)/ms.test(
        d.before,
      ) && either(d, /ALREADY_USED|INVALID_STATE|^Re\w+ throws|^facts \[true|^body \[<\w+>,true/),
  ),
  within("bodies", "as in the standard, an empty slice has its type", /^slice \[0,/, /".*"/),
  ends(
    "bodies",
    "as in the standard, a body has no lone surrogates and loses only one mark of its encoding",
    d => /^(text|readableStreamToText|json) /.test(d.theirs) && /\\ud[8-f]|\ufeff|ï»¿/.test(d.before),
  ),
  within("files", "as in Node.js, an inferred program reports a path as it was given", /\ufffd/, /\ufffd|\\ud800/g),
  within("files", "as in Node.js, an inferred program leaves a long path to the kernel", /ENAMETOOLONG/, /\(.*/),
  ends(
    "files",
    "an inferred program ignores some options of a wrong type",
    d =>
      d.mode.startsWith("open") &&
      /^(l?stat|readdir|readFile|readlink|(write|append)File)\w* .*TypeError/.test(d.theirs),
  ),
  ends(
    "endings",
    "as in Node.js, nothing else runs after an error that nothing handles",
    d =>
      /reports \[|^>exit\w* ("x"|1.5)/m.test(d.all) &&
      /^(status|reports|in onExit)/.test(d.ours) &&
      !d.theirs.startsWith("status") &&
      !d.theirs.startsWith("in onExit"),
  ),
  within("files", "the system call that an error names", /^(file\.|readdir|Bun.write)/, /syscall="\w+"/),
  within("files", "which step of Bun.write fails below a broken link", /^Bun.write rejects.*(ENOENT|EEXIST)/, /\(.*/),
  ends(
    "files",
    "a slice of what is no regular file",
    d =>
      /^file\.(size|exists)/.test(d.theirs) &&
      d.before.includes("file.slice") &&
      /^file.size 0|^file.exists true/.test(d.theirs),
  ),
  within("clients", "the type that Bun guesses for a Blob", /^fetch/, /text\/plain;charset=utf-8/),
  ends(
    "clients",
    "a redirect reuses the tunnel",
    d => d.theirs.startsWith('request "CONNECT') && d.before.includes('request "CONNECT'),
  ),
  within("bodies", "which of two wrong arguments is refused", /^(Request|Response|Headers) throws/, /\w+Error\(.*/),
  within(
    "bodies",
    "Bun gives a Uint8Array for an ArrayBuffer",
    /^(arrayBuffer|readableStreamToArrayBuffer) Uint8/,
    / (Uint8Array|ArrayBuffer)(".*"(?=…))?/,
  ),
  within("bodies", "Bun encodes a type twice", /^blob/, /Ã©|é/g),
  ends(
    "bodies",
    "Bun shares the stream of a Request that serves as options",
    d => /^>Request .* <Request>$/m.test(d.before) && /^(body|facts)/.test(d.theirs),
  ),
  ends(
    "flows",
    "Bun.write makes no file of an empty stream",
    d => /^>write /m.test(d.before) && d.ours === 'result Buffer""',
  ),
  ends("events", "on a signal that the engine has, no listener resists stopImmediatePropagation", d =>
    /^heard.*"abort",2,\d+,\d+,\w+,true/.test(d.theirs),
  ),
  ends(
    "files",
    "Bun does not open a file for an empty slice",
    d =>
      /^file\.\w+ (\w*""|rejects SyntaxError.*)$/.test(d.theirs) &&
      d.ours.includes("rejects Error") &&
      d.before.includes("file.slice"),
  ),
  ends(
    "timers",
    "timeouts that are due as the engine starts wait a millisecond more",
    d => /TypeError|RangeError/.test(d.before) && d.theirs.startsWith("ran"),
  ),
  ends("timers", "Bun leaves jobs waiting behind a callback that throws", d => d.before.includes("uncaught")),
  ends(
    "timers",
    "Bun reports a rejection only behind the timeouts that are due",
    d => d.ours.startsWith("unhandled") && /timeout|interval|promis|sleep|signal/.test(d.before),
  ),
  ends(
    "bodies",
    "Bun passes some types on from one Blob to the next",
    d =>
      /^(slice|Blob) \[\d+,""\]/.test(d.ours) &&
      d.ours.split(",")[0] === d.theirs.split(",")[0] &&
      (d.ours[0] === "s" || /<Blob>.*$/.test(d.before)),
  ),
  within(
    "bodies",
    "Bun does not normalize a URL that comes with a Request for options",
    /^facts .*(A:443|é|\/c")/,
    /"http[^"]*"/,
  ),
  ends(
    "clients",
    "what has arrived can be read after a failure, and a complete body after an abort",
    d => / rejects/.test(d.theirs) && (d.all.includes(">drop") || /Length: 3.*>abort/s.test(d.all)),
  ),
  ends(
    "clients",
    "a failed body counts as used",
    d => /^>(abort|drop)/m.test(d.all) && /^state \[true|ALREADY_USED|INVALID_STATE|^wrap rejects/.test(d.ours),
  ),
  ends(
    "clients",
    "which of two faults of a body comes first",
    d => either(d, /InvalidHTTPResponse|ECONNRESET/) && either(d, /ZlibError|DecompressionError/),
  ),
  ends(
    "sockets",
    "as in Node.js, a paused socket does not notice a reset",
    d => /pauseOnConnect:(?!false|0|null|undefined)|>pause/.test(d.before) && /estroy|error/.test(d.before),
  ),
  ends(
    "endings",
    "an inferred program reports an error a few jobs sooner or later",
    d =>
      d.mode.startsWith("open") &&
      /^>(throws|rejects|catchesLate|exit\w* ("x"|1.5))/m.test(d.before) &&
      either(d, /^in /),
  ),
  rare(
    "events",
    "an odd argument gives the engine a target that is in use",
    d => (d.isWild || d.mode.startsWith("open")) && either(d, /^(heard|crowded|past|repeat|events\.once)/),
  ),
  rare(
    "bodies",
    "the engine's Request or Response does not see that its static stream is used",
    d =>
      d.isWild &&
      /^>(Request|Response).*ReadableStream/m.test(d.before) &&
      /ALREADY_USED|^(facts|reader|body|cancel)|^Re\w+ throws/.test(d.theirs),
  ),
  rare(
    "bodies",
    "a type that Bun remembers of an earlier body",
    d =>
      /^(blob \[|headers \[)/.test(d.theirs) &&
      /^>(Request|Response).*<(Request|Response|Blob|ReadableStream)>/m.test(d.before) &&
      d.ours.replace(/"[^]*|\W/g, "") === d.theirs.replace(/"[^]*|\W/g, ""),
  ),
  rare(
    "bodies",
    "a lone surrogate at the end of a long body",
    d => /^text .*😀/.test(d.theirs) && d.ours.split("/")[0] === d.theirs.split("/")[0],
  ),
  within("bodies", "which of two wrong fields is refused", /^Response.\w+ throws TypeError/, /\(.*/),
  rare("web", "which of two endings in one turn wins, since Bun saves jobs", d =>
    either(d, /^(pipeTo|return|next|read|write|closed|ready|\w+\.\w+) rejects|^(sink\.|t\.)?(abort|cancel|close) /),
  ),
  rare(
    "timers",
    "timeouts are a millisecond late when an odd delay starts the engine",
    d => d.isWild && either(d, /^ran/),
  ),
  rare(
    "clients",
    "a reply that is both malformed and cut short",
    d => either(d, /Malformed_HTTP|InvalidHTTPResponse/) && either(d, /ECONNRESET|^request/),
  ),
  rare(
    "websockets",
    "the parser of node:http reads the handshake",
    d => either(d, /^error +3 ""/) && !d.before.includes('"HTTP/1.1 101 S\\r\\n'),
  ),
  ends(
    "servers",
    "Bun.serve only continues for one expectation",
    d => d.ours.startsWith("bun status Continue") && /"expect","[^"]*,/.test(d.before),
  ),
  within("paths", "a drive letter behind dots", /\|/, /[|:]/g),
  ends(
    "holds",
    "as in Node.js, ref() alone does not go on reading",
    d => d.ours.startsWith("free input") && /input.ref\s+(>(off\..*|engine)\s*)*$/.test(d.before),
  ),
  rare(
    "servers",
    "a response ends before or after a surplus byte of a long request is read",
    d => d.theirs.startsWith("node res.close") && d.ours.startsWith("node res.close") && d.before.includes("…"),
  ),
  within("clients", "Bun encodes a type twice", /^fetch \[\[.*[ÂÃ][^"]*",\d+\]\]$/, /\["[^"]*"(?=,\d+\]\]$)/),
  within("bodies", "a type with an empty second value", /^blob/, /, (?=")/),
  rare(
    "clients",
    "compressed data that lacks its end, in a reply that lacks its own",
    d => /content-encoding/.test(d.theirs) && d.ours.includes("ECONNRESET"),
  ),
  rare("files", "where reading a Bun.file leaves its descriptor", d =>
    /^>Bun.file "fd.*^>(write|read|append)\w* "fd/ms.test(d.before),
  ),
  rare(
    "files",
    "when the open of a stream whose constructor threw fails",
    d => d.before.includes("Stream rejects TypeError") && either(d, /^uncaught/),
  ),
  rare(
    "endings",
    "the order and the origin of an error in the callback that starts the engine",
    d =>
      /^>(throws|exit\w* ("x"|1.5))/m.test(d.before) &&
      (either(d, /^in (uncaught|monitor)/) || d.mode.startsWith("open")),
  ),
  rare(
    "endings",
    "an inferred program goes on for a turn after a rejection",
    d => d.mode.startsWith("open") && /^>(rejects|catchesLate)/m.test(d.before),
  ),
  within("bodies", "a type with a second value", /^blob/, /, [^"]*/),
  rare(
    "bodies",
    "an iterator of Headers that the engine has taken meanwhile",
    d => d.theirs.startsWith("next") && /^>cursor.*^Re\w+ throws/ms.test(d.before),
  ),
  rare(
    "bodies",
    "Bun drains a short body into its first reader",
    d => d.theirs === 'drain [[],Buffer""]' && d.before.includes(">reader"),
  ),
  rare(
    "files",
    "the name of the temporary directory, in another encoding",
    d =>
      /^(read(link|dir)|realpath)/.test(d.theirs) &&
      /^>(read(link|dir)|realpath).*"(hex|base64\w*|utf-?16le|ucs-?2)"/m.test(d.before) &&
      /<cwd>|^>cp/m.test(d.before),
  ),
  rare("files", "no pieces for a bad descriptor", d => d.theirs.includes('syscall="fcntl"')),
  rare(
    "timers",
    "an interval that is refreshed in its callback is due behind a timeout made there",
    d => /^>interval.*^>refresh/ms.test(d.before) && d.theirs.startsWith("ran") && d.ours.startsWith("ran"),
  ),
  rare(
    "clients",
    "an empty line before the head on a new connection",
    d => d.ours.includes("Malformed") && d.before.includes('>reply "\\r\\n'),
  ),
  rare(
    "clients",
    "a single byte of deflate",
    d => d.theirs.includes("ZlibError") && /"deflate".*"content-length","1"/.test(d.ours),
  ),
  within("paths", "the answer of Bun depends on how the strings are stored", /^basename/, /\/+(?="$)/),
];
