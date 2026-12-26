// DOMException, in an open program.
// Spelled, without the system library: \bDOMException\b

/** By their codes. */
const NAMES =
  ",IndexSize,,HierarchyRequest,WrongDocument,InvalidCharacter,,NoModificationAllowed,NotFound,NotSupported,InUseAttribute,InvalidState,Syntax,InvalidModification,Namespace,InvalidAccess,,TypeMismatch,Security,Network,Abort,URLMismatch,QuotaExceeded,Timeout,InvalidNodeType,DataClone"
    .split(",")
    .map(name => name && `${name}Error`);
function makeReal() {
  return adoptReal(engine("new", Exception, this.$$complaint, this.$$kindOfException), this);
}
function Exception(message = "", name = "Error") {
  if (new.target !== Exception || $is(name, "object"))
    return (
      $runtimeOnly(),
      new.target ? engine("construct", new.target, Exception, message, name) : forward(Exception, undefined)
    );
  describeAs(this, `${message}`, `${name}`);
  makeSlot(this, makeReal);
}
const describeAs = (o, message, name) =>
  Object.defineProperties(o, { $$complaint: { value: message }, $$kindOfException: { value: name } });
__native(describeAs, (o, message, name) => void ([o.$$complaint, o.$$kindOfException] = [message, name]));
const member = (key, read) => {
  const get = function () {
    return this?.$$kindOfException === undefined ? ($runtimeOnly(), forward(get, this)) : read(this);
  };
  Object.defineProperty((HOST["DOMException.prototype"] ??= {}), key, { get, enumerable: true, configurable: true });
};
if (__open) {
  HOST.DOMException = Exception;
  member("code", o => Math.max(NAMES.indexOf(o.$$kindOfException), 0));
  member("name", o => o.$$kindOfException);
  member("message", o => o.$$complaint);
}
