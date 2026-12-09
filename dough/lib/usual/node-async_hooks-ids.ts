const resource: $Shared<$Record<unknown>> = new $Record<unknown>();

export function executionAsyncId(): number {
  return 0;
}

export function triggerAsyncId(): number {
  return 0;
}

export function executionAsyncResource(): $Shared<$Record<unknown>> {
  return resource;
}
