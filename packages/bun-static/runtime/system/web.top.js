// Intrinsics for the classes of the web. Each test is set when its class is loaded, since there is no object of it before.

var $hasBlobBrand;
/** Undefined also for a form whose entries the engine has taken. */
var $formEntriesOf;
var $hasReadableBrand;
/** Undefined also for a stream whose state the engine has taken. */
var $readableStateOf;
var $hasWritableBrand;
/** The same. */
var $writableStateOf;
var $hasTransformBrand;
var $hasPortBrand;
function $isEngineInstance(x, name) {
  return $prelude.isHost(x) && $prelude.engine("instanceof", x, $prelude.original(name));
}
function $inheritsBlob(x) {
  return !!$hasBlobBrand?.(x) || $isEngineInstance(x, "Blob");
}
function $inheritsReadableStream(x) {
  return !!$hasReadableBrand?.(x) || $isEngineInstance(x, "ReadableStream");
}
function $inheritsWritableStream(x) {
  return !!$hasWritableBrand?.(x) || $isEngineInstance(x, "WritableStream");
}
function $inheritsTransformStream(x) {
  return !!$hasTransformBrand?.(x) || ($prelude.isHost(x) && require("support").$inheritsTransformStream(x));
}
function $webStreamClosedPromise(x) {
  return (
    ($readableStateOf?.(x) || $writableStateOf?.(x))?.ending.promise ?? require("support").$webStreamClosedPromise(x)
  );
}
function $webStreamControllerError(x, error) {
  const stream = $readableStateOf?.(x) || $writableStateOf?.(x);
  stream ? stream.fail(error) : require("support").$webStreamControllerError(x, error);
}
