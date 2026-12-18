// Intrinsics for the classes of the web. Each test is set when its class is loaded, since there is no object of it before.

var $hasBlobBrand;
var $readableStateOf;
var $writableStateOf;
var $hasTransformBrand;
function $isEngineInstance(x, name) {
  return $prelude.isHost(x) && $prelude.engine("instanceof", x, $prelude.original(name));
}
function $inheritsBlob(x) {
  return !!$hasBlobBrand?.(x) || $isEngineInstance(x, "Blob");
}
function $inheritsReadableStream(x) {
  return !!$readableStateOf?.(x) || $isEngineInstance(x, "ReadableStream");
}
function $inheritsWritableStream(x) {
  return !!$writableStateOf?.(x) || $isEngineInstance(x, "WritableStream");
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
