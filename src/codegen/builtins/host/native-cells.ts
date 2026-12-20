export const timerCallbackCell = "Timeout.callback";
export const timerArgumentsCell = "Timeout.arguments";
export const timerFieldsCell = "Timeout.fields";
export const functionOfTimersPromisesCell = (timer: string) => `TimersPromises.${timer}`;
export const lockManagerCell = "navigator.locks";
export const serverOptionsCell = "Server.options";
export const requestHandlerCell = "Server.fetch";
export const socketOptionsCell = "Socket.options";
export const filesOfFormsCell = "FormData.files";
export const detailsOfEventsCell = "CustomEvent.detail";
export const errorsOfEventsCell = "ErrorEvent.error";
export const cookiesOfRequestsCell = "BunRequest.cookies";
export const parametersOfRequestsCell = "BunRequest.params";
export const parametersOfRoutesWithoutAnyCell = "BunRequest.paramsOfRouteWithoutAny";
export const socketsCell = "Socket.instances";
export const socketDataCell = "Socket.data";
export const webSocketsCell = "ServerWebSocket.instances";
export const webSocketDataCell = "ServerWebSocket.data";
export const webSocketHandlerCell = (handler: string) => `ServerWebSocket.${handler}`;
export const responseHandlerCell = (handler: string) => `NodeHTTPResponse.${handler}`;
export const overriddenMainCell = "VirtualMachine.overriddenMain";
export const inspectCell = "GlobalObject.utilInspectFunction";
export const stylizeWithColorCell = "GlobalObject.utilInspectStylizeColorFunction";
export const stylizeWithNoColorCell = "GlobalObject.utilInspectStylizeNoColorFunction";
export const inspectOptionsCell = "GlobalObject.utilInspectOptions";
export const nextTickQueueCell = "GlobalObject.nextTickQueue";
export const drainMicrotasksCell = "Process.drainMicrotasks";
export const tickShownToHooksCell = "Process.pushWithInitHooks";
export const onWarningCell = "Process.onWarning";
export const setModuleWrapperCell = "NodeModule.setWrapperItem";
export const writeWarningCell = "Process.writeWarning";
export const disabledWarningsCell = "Process.disabledWarnings";
export const standardErrorCell = "Process.stderr";
export const standardInputCell = "Process.stdin";
export const standardOutputCell = "Process.stdout";
export const needsWholeInputStreamCell = "Process.needsWholeInputStream";
export const needsWholeOutputStreamCell = "Process.needsWholeOutputStream";
export const readsWindowSizeCell = "Process.readsWindowSize";
export const writesToStandardSinkCell = "Process.writesToStandardSink";
export const argumentsCell = "Process.argv";
export const runtimeArgumentsCell = "Process.execArgv";
export const closedPromiseOfStreamCell = "WebStream.closedPromise";
export const moduleGraphsCell = "ModuleGraph.graphs";
export const linkAboveNativeEmitterCell = "EventEmitter.prototype.link";
export const framesOfModuleGraphsCell = "ModuleGraph.frames";
export const asyncContextCell = "GlobalObject.asyncContext";
export const nodePerformanceCells = {
  eventLoopUtilization: "Performance.eventLoopUtilization",
  nodeTiming: "Performance.nodeTiming",
  timerify: "Performance.timerify",
};
export const performanceTimingCell = "Performance.timing";
export const timelineHandlerCell = "Performance.onresourcetimingbufferfull";
// What dispatchEvent() was called on and what a listener was added to: an event answers it as its target.
export const targetsOfEventsCell = "Event.target";
export const builtinModulesCell = "NodeModule.builtinModules";
// The warnings that native code emits: the errors that it makes for them, and the errors that process.emitWarning was handed.
export const madeWarningsCell = "Process.madeWarnings";
export const handedWarningsCell = "Process.handedWarnings";
export const emitsWarningCell = "Process.emitsWarning";
export const throwsWarningCell = "Process.throwsWarning";
export const printsErrorWithCodeCell = "ErrorWithCode.toString";
// The function that a read of Error.prepareStackTrace answers until the program stores one of its own.
export const formatsStackCell = "Error.formatsStack";
// Functions of native code's own that it queues with process.nextTick.
export const reportsExceptionCell = "EventListener.reportsException";
export const flushesDirectStreamCell = "DirectStreamController.flushesAtEndOfTick";
export const emitsProcessEventCell = "Process.emitsEvent";
// The callbacks that crypto.randomInt was handed, which it queues with process.nextTick.
export const randomIntCallbackCell = "NodeCrypto.randomIntCallback";
// The functions that process.send and process.disconnect hold in a process that was started with a channel.
export const sendsOverChannelCell = "Process.send";
export const closesChannelCell = "Process.disconnect";
// What send() of `process` and of a Subprocess was handed, which native code hands on to serialize() of builtins/Ipc.
export const sentMessagesCell = "Channel.sentMessages";
export const sentHandlesCell = "Channel.sentHandles";
export const sentOptionsCell = "Channel.sentOptions";
// What is stored under a name of a native object, which native code calls for each event.
export const keptHandlerCell = (path: string) => `Handler.${path}`;
// The one object that process.env, Bun.env and import.meta.env answer.
export const environmentCell = "GlobalObject.processEnvironment";
// On Windows that object is a Proxy of the library over an ordinary object that native code has filled, and these are what native code hands the function that makes it.
export const windowsEnvironmentStorageCell = "GlobalObject.windowsEnvironmentStorage";
export const windowsEnvironmentNamesCell = "GlobalObject.windowsEnvironmentNames";
export const editsWindowsEnvironmentCell = "GlobalObject.editsWindowsEnvironment";
export const coercesEnvironmentValueCell = "GlobalObject.coercesEnvironmentValue";
export const resetsEnvironmentValueCell = "GlobalObject.resetsEnvironmentValue";
// Ordinary objects that native code fills at the first read of process.versions, process.release and process.features.
export const versionsCell = "Process.versions";
export const releaseCell = "Process.release";
export const featuresCell = "Process.features";
// The blobs over the three standard descriptors, each made at the first read of Bun.stdin, Bun.stdout or Bun.stderr and kept by the realm.
export const standardBlobCell = (name: string) => `GlobalObject.${name}`;
// The object that `$processBindingConstants` and process.binding("constants") answer, and the objects that it holds, each by its path from there.
export const bindingConstantsCell = "GlobalObject.processBindingConstants";
export const constantsOfBindingCell = (path: string) => `${bindingConstantsCell}.${path}`;
// The dates that the getters of Stats and BigIntStats make. Native code keeps none: each lies on the object that its getter was entered with.
export const datesOfStatsCell = "Stats.dates";
// What the methods of the binding of node:fs that take a callback were handed.
export const callbacksOfFsCell = "NodeJSFS.callbacks";
// The map behind require.cache, which `$requireMap` answers.
export const requireMapCell = "GlobalObject.requireMap";
