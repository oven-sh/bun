// Groups of what may or may not be the console. The engine only prints everything once one has begun.
// Spelled, without the system library: ^(?=[^]*?\bconsole\b(?!\.\w| [\w=!]))[^]*?([."]group\b|\bgroup(Collapsed|End)\b)|\.groupEnd\?\.\(

let printInGroup;
function beginGroup(method, items) {
  $runtimeOnly();
  printInGroup = printObjects;
  showTo(method, console, ...items);
}
const printAnywhere = (fd, items) => (printInGroup ? printInGroup(fd, items) : print(fd, items));
if (__mixed)
  Object.assign(HOST.console, {
    log: (...items) => printAnywhere(1, items),
    info: (...items) => printAnywhere(1, items),
    debug: (...items) => printAnywhere(1, items),
    error: (...items) => printAnywhere(2, items),
    warn: (...items) => printAnywhere(2, items),
    group: function group(...items) {
      beginGroup(group, items);
    },
    groupCollapsed: function groupCollapsed(...items) {
      beginGroup(groupCollapsed, items);
    },
  });
