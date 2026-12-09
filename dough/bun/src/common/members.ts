"use on demand";
import { copy16, zeros } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Vec, pinned } from "../../rust/vec.ts";
import { load32, load64, store32, store64, u64 } from "dough";
import {
  AnyRouteKind,
  ContentsKind,
  ExtraPipe_2Kind,
  FileBytesKind,
  GitSubprocess,
  HtmlBundleStateKind as HtmlbundleStateKind,
  InputKind,
  IterStateKind,
  JSMySQLQuery,
  JsMySqlQueryStateKind as JsmySqlqueryStateKind,
  MaybeOwnedFileKind,
  MySQLStatement,
  OfHtmlBundleRoute,
  OfPostgresSQLConnection,
  OfRefData,
  ParseTaskStageKind,
  PathLikeKind,
  PathOrFileDescriptorKind,
  PipelineStatementPostgresSqlStatementErrorJsCellPod0r0ym as Statement,
  PlaceKind,
  PluginsKind,
  PollerKind,
  PostgresSQLQuery,
  Process,
  RootKind,
  RouteBundleDataKind as DevServerRouteBundleDataKind,
  StaticRoute,
  StepKind,
  Store,
  StoreDataKind as WebcoreTypesDataKind,
  StringOrBufferKind,
  WorkKind,
  devServerDrop,
  dropArchiveOperation,
  dropBindgenPinned,
  dropBlobAny,
  dropBuildOwner,
  dropFinalize,
  dropLoadOwner,
  dropNodeZipBindingInput,
  dropServePluginsState,
  dropSplitBundlerOptions,
  dropThreadIsolatedStringOrBuffer,
} from "../ahead.ts";
import type { Build } from "../aot/compile/lower-stage.ts";
import type { EntryWriter } from "../archive/index.ts";
import type { Input } from "../archive/input.ts";
import type { Fd } from "../bun-core/util.ts";
import type { BundleV2, Load } from "../bundler/bundle-v2.ts";
import type { ModuleMap, Table } from "../bundler/index.ts";
import type { ParseTask, ParseTaskStage, Result } from "../bundler/parse-task.ts";
import type { WorkerGuard } from "../bundler/thread-pool.ts";
import type { ArrayHashMap, StringHashMap } from "../collections/array-hash-map.ts";
import type { AutoHashContext, HashMap as ZigHashMapHashMap, OfAutoHashContext10 } from "../collections/zig-hash-map.ts";
import type { OfBytes2, OfBytes3 } from "./manuals.ts";
import { Room20U32, Room256Boolean, Room3U64, Room64U32, Room6U32 } from "./records.ts";
import type { MachoFile } from "../exe-format/macho.ts";
import type { FileBytes, MappedFile } from "../exe-format/mapped-file.ts";
import type {
  Directory,
  GlobWalker,
  GlobWalkerIteratorDirEntryAccessorFalse,
  IterState,
  SyscallAccessor,
  SyscallDirIter,
  WorkItem,
} from "../glob/glob-walker.ts";
import type { AsyncHTTP, SyncResultSlot } from "../http/async-http.ts";
import { type HTTPRequestBody, HTTPRequestBodyKind } from "../http/httprequest-body.ts";
import type { HTTPClient, HTTPClientResult } from "../http/index.ts";
import type { InternalState } from "../http/internal-state.ts";
import type { SendFile } from "../http/send-file.ts";
import type { CacheStaging, Step } from "../install/git-runner.ts";
import type { FileCopier } from "../install/isolated-install/file-copier.ts";
import type { Hardlinker } from "../install/isolated-install/hardlinker.ts";
import type { LifecycleScriptSubprocess } from "../install/lifecycle-script-runner.ts";
import type { Task as InstallPackageManagerTaskTask } from "../install/package-manager-task.ts";
import type { Extraction, TarballStream } from "../install/tarball-stream.ts";
import type { PosixBufferedReader } from "../io/pipe-reader.ts";
import type { PosixBufferedWriter, PosixPipeWriter } from "../io/pipe-writer.ts";
import type { PipeHandle } from "../io/pipes.ts";
import type { BindgenPinned } from "../jsc/bindgen.ts";
import type { PathLike, PathOrFileDescriptor } from "../jsc/node-path.ts";
import type { Blob, Data as WebcoreTypesData, File as WebcoreTypesFile, S3, StoreBytes } from "../jsc/webcore-types.ts";
import type { VecDeque } from "../model/alloc/collections/vec-deque.ts";
import type { HashMap as MapHashMap } from "../model/hashbrown/map.ts";
import type { GenericPath } from "../paths/path.ts";
import type { HeapBackend } from "../paths/path-backend.ts";
import type { RefPtr } from "../ptr/index.ts";
import type { EntryU8s } from "../resolver/index.ts";
import type { Archive, Contents, Located, Task as ApiArchiveTask, WaitingForBytes } from "../runtime/api/archive.ts";
import type { BundleJs } from "../runtime/api/js-bundle-completion-task.ts";
import type { TransformTask } from "../runtime/api/jstranspiler.ts";
import type { UserOptions } from "../runtime/bake/config/index.ts";
import type { Assets } from "../runtime/bake/dev-server/assets.ts";
import type { HTMLRouter } from "../runtime/bake/dev-server/ensure-route.ts";
import type { ErrorReportRequest } from "../runtime/bake/dev-server/error-report-request.ts";
import type { UnrefSourceMapRequest } from "../runtime/bake/dev-server/http.ts";
import type { Graphs } from "../runtime/bake/dev-server/incremental-graph.ts";
import type { Plugins } from "../runtime/bake/dev-server/index.ts";
import { dropCurrentBundle } from "../runtime/bake/dev-server/members.ts";
import type { DevServer } from "../runtime/bake/dev-server/render.ts";
import type { Data as DevServerRouteBundleData, Html, RouteBundle } from "../runtime/bake/dev-server/route-bundle.ts";
import type { SourceMapStore } from "../runtime/bake/dev-server/source-map-store.ts";
import type { ScanEntry } from "../runtime/cli/test/scanner.ts";
import type { Task as NodeNodeZipBindingTask, Work } from "../runtime/node/node-zip-binding.ts";
import type { StringOrBuffer } from "../runtime/node/types.ts";
import type { HTMLBundle, PendingResponse, Route, State as HtmlbundleState } from "../runtime/server/htmlbundle.ts";
import type { AnyRoute, ServePlugins } from "../runtime/server/server-body.ts";
import type { ServerConfig, StaticRouteEntry } from "../runtime/server/server-config.ts";
import type { DoneCallback } from "../runtime/test-runner/done-callback.ts";
import type { Expect, ExpectMatcherContext } from "../runtime/test-runner/expect.ts";
import type { Program } from "../sema/check/index.ts";
import type { Disk, Reader } from "../sema/driver/host.ts";
import type { Session } from "../sema/session.ts";
import type { ExtraPipe, SpawnResult } from "../spawn-sys/spawn-process.ts";
import type { Poller, ProcessHandle } from "../spawn/process.ts";
import type { State as StaticPipeWriterState } from "../spawn/static-pipe-writer.ts";
import type { StatementCache as SqlJscStatementCache } from "../sql-jsc/index.ts";
import type { JSMySQLConnection } from "../sql-jsc/mysql/jsmy-sqlconnection.ts";
import type { State as JsmySqlqueryState } from "../sql-jsc/mysql/jsmy-sqlquery.ts";
import type { MySQLRequestQueue } from "../sql-jsc/mysql/my-sqlrequest-queue.ts";
import type { PostgresSQLConnection, Seat } from "../sql-jsc/postgres/postgres-sqlconnection.ts";
import type { Place } from "../sql-jsc/postgres/postgres-sqlquery.ts";
import type { StatementCache as PostgresSqlstatementStatementCache } from "../sql-jsc/postgres/postgres-sqlstatement.ts";
import type { ConnectionTimers } from "../sql-jsc/shared/connection-timers.ts";
import type { Entry, Pipeline } from "../sql/postgres/pipeline.ts";
import type { Dir } from "../sys/dir.ts";
import type { File as SysFileFile, MaybeOwnedFile } from "../sys/file.ts";
import type { OwnedIterator, RemoveOnDrop, Tmpfile } from "../sys/index.ts";
import type { Root, Walker } from "../sys/walker-skippable.ts";
import type { GuardedBy, GuardedBy2 } from "../threading/guarded.ts";

export function copied5U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room5U32(x.slice())).all;
}

export function copied64I32(x: Lasting<i32[]>): Lasting<i32[]> {
  "use inline";
  return pinned(new Room64I32(x.slice())).all;
}

export function copied64U32(x: Lasting<u32[]>): Lasting<u32[]> {
  "use inline";
  return pinned(new Room64U32(x.slice())).all;
}

export function dropAnyRoute(anyRoute: AnyRoute): void {
  if (anyRoute.kind === AnyRouteKind.Static) anyRoute.value.drop(StaticRoute);
  if (anyRoute.kind === AnyRouteKind.Html) anyRoute.value.drop(OfHtmlBundleRoute);
}

export function dropArchiveTask(task: Pinned<ApiArchiveTask>): void {
  dropContents(task.contents);
  dropArchiveOperation(task.operation);
}

export function dropArchive(archive: Archive): void {
  dropContents(archive.contents);
}

function dropArrayHashMapU64RefPtrStaticRouteAutoContext(
  arrayHashMap: Pinned<ArrayHashMap<u64, Pinned<RefPtr<Pinned<StaticRoute>>>>>,
): void {
  for (const value of arrayHashMap.values.all()) value.drop(StaticRoute);
}

function dropAssetsAssets(assets: Pinned<Assets>): void {
  dropArrayHashMapU64RefPtrStaticRouteAutoContext(assets.files);
}

export function dropAsyncHTTP(asyncHTTP: AsyncHTTP): void {
  dropHTTPRequestBody(asyncHTTP.requestBody);
  dropHTTPClient(asyncHTTP.client);
}

export function dropBindgenPinnedBytes(pinned: BindgenPinned): void {
  dropThreadIsolatedBindgenPinned(pinned);
}

export function dropBuild(build: Pinned<Build>): void {
  const chosenThreads = build.chosenThreads;
  if (chosenThreads !== null) chosenThreads.drop();
  for (const retiredSession of build.retiredSessions.all()) retiredSession.drop();
}

export function dropBundleJs(bundleJs: Pinned<BundleJs>): void {
  dropBuildOwner(bundleJs.owner);
}

export function dropBundleV2(bundleV2: BundleV2): void {
  dropModuleMapBoxParseTask(bundleV2.lateResolveQueue);
}

export function dropCacheStaging(cacheStaging: CacheStaging): void {
  dropUnfinishedEntry(cacheStaging.entry);
}

export function dropCheckProgram(program: Program): void {
  program.commits.drop();
}

function dropConnectionTimers(connectionTimers: ConnectionTimers): void {
  connectionTimers.timer.drop();
  connectionTimers.maxLifetimeTimer.drop();
}

export function dropContents(contents: Contents): void {
  if (contents.kind === ContentsKind.Packed) dropLocated(contents.data);
}

export function dropDevServer(devServer: DevServer): void {
  devServerDrop(devServer);
  for (const routeBundle of devServer.routeBundles.all()) dropRouteBundle(routeBundle);
  dropGraphs(devServer.graphs);
  dropHTMLRouter(devServer.htmlRouter);
  dropSourceMapStore(devServer.sourceMaps);
  devServer.bunWatcher.drop();
  const plugins = devServer.plugins;
  if (plugins !== null) dropPlugins(plugins);
  const currentBundle = devServer.currentBundle;
  if (currentBundle !== null) dropCurrentBundle(currentBundle);
  devServer.memoryVisualizerTimer.drop();
}

function dropDirectorySyscallAccessor(directory: Pinned<Directory<SyscallAccessor, Pinned<Dir>, SyscallDirIter>>): void {
  const fd = directory.fd;
  if (fd !== null) fd.drop();
}

export function dropDisk(disk: Pinned<Disk>): void {
  dropGuardedByVecHostReaderMutexMutex(disk.idleReaders);
  dropGuardedByVecSessionMutexMutex(disk.toDropBeforeTheProcessEnds);
}

export function dropDoneCallback(doneCallback: DoneCallback): void {
  const ref = doneCallback.ref;
  if (ref !== null && ref !== null) ref.drop(OfRefData);
}

export function dropEntryWriter(entryWriter: Pinned<EntryWriter>): void {
  entryWriter.file.drop();
}

export function dropErrorReportRequest(errorReportRequest: ErrorReportRequest): void {
  errorReportRequest.dev.drop();
}

export function dropExpectMatcherContext(expectMatcherContext: ExpectMatcherContext): void {
  const parent = expectMatcherContext.parent;
  if (parent !== null) parent.drop(OfRefData);
}

export function dropExpect(expect: Expect): void {
  const parent = expect.parent;
  if (parent !== null) parent.drop(OfRefData);
}

export function dropExtraPipe(extraPipe: ExtraPipe): void {
  if (extraPipe.kind === ExtraPipe_2Kind.OwnedFd) extraPipe.value.drop();
}

function dropExtraction(extraction: Pinned<Extraction>): void {
  const out = extraction.out;
  if (out !== null) dropEntryWriter(out);
  const dest = extraction.dest;
  if (dest !== null) dest.drop();
  const staging = extraction.staging;
  if (staging !== null) dropUnfinishedEntry(staging);
}

export function dropFileBytes(fileBytes: FileBytes): void {
  if (fileBytes.kind === FileBytesKind.Mapping) dropMappedFile(fileBytes.value);
}

export function dropFileCopier(fileCopier: Pinned<FileCopier>): void {
  dropWalker(fileCopier.walker);
}

export function dropGitRunnerStep(step: Step): void {
  if (step.kind === StepKind.Fetch) step.repo.drop();
}

export function dropGitSubprocess(gitSubprocess: GitSubprocess): void {
  gitSubprocess.dropSelf();
  const owner = gitSubprocess.owner;
  if (owner !== null && owner !== null) owner.drop(GitSubprocess);
  dropJsCellGitRunnerStep(gitSubprocess.step);
  dropJsCellOptionProcessHandle(gitSubprocess.process);
  dropPosixBufferedReader(gitSubprocess.stdout);
  dropPosixBufferedReader(gitSubprocess.stderr);
  dropJsCellOptionCacheStaging(gitSubprocess.staging);
}

export function dropGlobWalkerIteratorSyscallAccessorFalse(
  iterators: Pinned<
    GlobWalkerIteratorDirEntryAccessorFalse<
      SyscallAccessor,
      Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>,
      Pinned<Dir>,
      SyscallDirIter
    >
  >,
): void {
  dropIterStateSyscallAccessor(iterators.iterState);
  const cwdFd = iterators.cwdFd;
  if (cwdFd !== null) cwdFd.drop();
}

export function dropGlobWalkerSyscallAccessorFalse(
  globWalkers: Pinned<GlobWalker<SyscallAccessor, Vec<Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>>>>,
): void {
  for (const item of globWalkers.workbuf.all()) dropWorkItemSyscallAccessor(item);
}

function dropGraphs(graphs: Pinned<Graphs>): void {
  dropAssetsAssets(graphs.assets);
}

function dropGuardedByOptionBoxAsyncHTTPAndHTTPClientResultMutexMutex(
  guardedBy: Pinned<GuardedBy2<[AsyncHTTP, Pinned<HTTPClientResult>] | null>>,
): void {
  const unsynchronizedValue = guardedBy.unsynchronizedValue;
  if (unsynchronizedValue !== null && unsynchronizedValue !== null) dropAsyncHTTP(unsynchronizedValue[0]);
}

function dropGuardedByVecHostReaderMutexMutex(guardedBys: Pinned<GuardedBy<Pinned<Vec<Pinned<Reader>>>, Vec<Pinned<Reader>>>>): void {
  for (const item of guardedBys.unsynchronizedValue.all()) dropHostReader(item);
}

function dropGuardedByVecSessionMutexMutex(guardedBys: Pinned<GuardedBy<Pinned<Vec<Pinned<Session>>>, Vec<Pinned<Session>>>>): void {
  for (const item of guardedBys.unsynchronizedValue.all()) item.drop();
}

function dropHTMLRouter(x: Pinned<HTMLRouter>): void {
  dropStringHashMapRefPtrHtmlBundleRoute(x.map);
  const fallback = x.fallback;
  if (fallback !== null) fallback.drop(OfHtmlBundleRoute);
}

function dropHTTPClient(x: Pinned<HTTPClient>): void {
  dropInternalState(x.state);
}

export function dropHTTPRequestBody(x: HTTPRequestBody): void {
  if (x.kind === HTTPRequestBodyKind.Sendfile) dropSendFile(x.value);
}

export function dropHardlinker(hardlinker: Pinned<Hardlinker>): void {
  dropWalker(hardlinker.walker);
}

function dropHashbrownMapHashMapStringHashMapKeyBoxParseTask(hashMap: Pinned<MapHashMap<Bytes, ParseTask, typeof OfBytes2>>): void {
  for (const value of hashMap.values.all()) dropParseTask(value);
}

function dropHashbrownMapHashMapStringHashMapKeyPathToSourceInd1wwg56(
  hashMap: Pinned<MapHashMap<Bytes, Pinned<Table<ParseTask, typeof OfBytes2>>, typeof OfBytes2>>,
): void {
  for (const value of hashMap.values.all()) dropPathToSourceIndexMapTableBoxParseTask(value);
}

function dropHashbrownMapHashMapStringHashMapKeyRefPtrHtmlBundleRoute(
  hashMap: Pinned<MapHashMap<Bytes, Pinned<RefPtr<Pinned<Route>>>, typeof OfBytes3>>,
): void {
  for (const value of hashMap.values.all()) value.drop(OfHtmlBundleRoute);
}

function dropHashbrownMapHashMapStringHashMapKeyVecRefPtrMySQLS23in6g(
  hashMaps: Pinned<MapHashMap<Bytes, Pinned<Vec<[Pinned<RefPtr<Pinned<MySQLStatement>>>, u64]>>, typeof OfBytes3>>,
): void {
  for (const value of hashMaps.values.all()) {
    for (const item of value.all()) item[0].drop(MySQLStatement);
  }
}

function dropHashbrownMapHashMapStringHashMapKeyVecRefPtrPipeli145zut(
  hashMaps: Pinned<MapHashMap<Bytes, Pinned<Vec<[Pinned<RefPtr<Pinned<Statement>>>, u64]>>, typeof OfBytes3>>,
): void {
  for (const value of hashMaps.values.all()) {
    for (const item of value.all()) item[0].drop(Statement);
  }
}

export function dropHostReader(reader: Pinned<Reader>): void {
  const handle = reader.handle;
  if (handle !== null) handle.drop();
}

export function dropHtmlBundleRoute(route: Pinned<Route>): void {
  dropJsCellHtmlBundleState(route.state);
  dropJsCellVecPendingResponse(route.pendingResponses);
  dropJsCellVecBoxU8sAndRefPtrStaticRoute(route.assets);
}

export function dropHtmlBundleState(state: HtmlbundleState): void {
  if (state.kind === HtmlbundleStateKind.Html) state.value.drop(StaticRoute);
}

function dropHtml(html: Pinned<Html>): void {
  html.htmlBundle.drop(OfHtmlBundleRoute);
  const cachedResponse = html.cachedResponse;
  if (cachedResponse !== null) cachedResponse.drop(StaticRoute);
}

export function dropInputInput(input: Input): void {
  if (input.kind === InputKind.File) dropMaybeOwnedFile(input.file);
}

export function dropInternalState(internalState: Pinned<InternalState>): void {
  dropHTTPRequestBody(internalState.originalRequestBody);
}

export function dropIterStateSyscallAccessor(iterState: IterState<SyscallAccessor, Pinned<Dir>, SyscallDirIter>): void {
  if (iterState.kind === IterStateKind.Directory) dropDirectorySyscallAccessor(iterState.value);
}

export function dropJSMySQLConnection(x: JSMySQLConnection): void {
  dropMySQLRequestQueue(x.queue);
  dropJsCellStatementCacheStatementCacheMySQLStatement(x.statements);
  dropConnectionTimers(x.timers);
}

export function dropJSMySQLQuery(x: JSMySQLQuery): void {
  dropJsCellJsMySqlQueryState(x.state);
}

function dropJsCellGitRunnerStep(step: Step): void {
  dropGitRunnerStep(step);
}

function dropJsCellHtmlBundleState(state: HtmlbundleState): void {
  dropHtmlBundleState(state);
}

function dropJsCellJsMySqlQueryState(state: JsmySqlqueryState): void {
  dropJsMySqlQueryState(state);
}

function dropJsCellOptionCacheStaging(cacheStaging: CacheStaging | null): void {
  if (cacheStaging !== null && cacheStaging !== null) dropCacheStaging(cacheStaging);
}

function dropJsCellOptionFileFile(file: Pinned<SysFileFile> | null): void {
  if (file !== null && file !== null) file.drop();
}

function dropJsCellOptionPostgresSqlConnectionSeat(seat: Seat | null): void {
  if (seat !== null && seat !== null) dropPostgresSqlConnectionSeat(seat);
}

function dropJsCellOptionProcessHandle(processHandle: Pinned<ProcessHandle> | null): void {
  if (processHandle !== null && processHandle !== null) dropProcessHandle(processHandle);
}

function dropJsCellOptionRefPtrWebcoreTypesStoreStore(refPtr: Pinned<RefPtr<Pinned<Store>>> | null): void {
  if (refPtr !== null && refPtr !== null) refPtr.drop(Store);
}

function dropJsCellPostgresPipelinePipelineRefPtrPostgresSQLQue2xg9ub(pipeline: Pinned<Pipeline>): void {
  dropPostgresPipelinePipelineRefPtrPostgresSQLQueryPost134z9b(pipeline);
}

function dropJsCellPostgresSqlQueryPlace(place: Place): void {
  dropPostgresSqlQueryPlace(place);
}

function dropJsCellPostgresSqlStatementStatementCache(statementCache: Pinned<PostgresSqlstatementStatementCache>): void {
  dropPostgresSqlStatementStatementCache(statementCache);
}

function dropJsCellProcessPoller(poller: Poller): void {
  dropProcessPoller(poller);
}

function dropJsCellStatementCacheStatementCacheMySQLStatement(statementCache: Pinned<SqlJscStatementCache<Pinned<MySQLStatement>>>): void {
  dropStatementCacheStatementCacheMySQLStatement(statementCache);
}

function dropJsCellVecBoxU8sAndRefPtrStaticRoute(bytess: Pinned<Vec<[Bytes, Pinned<RefPtr<Pinned<StaticRoute>>>]>>): void {
  for (const item of bytess.all()) item[1].drop(StaticRoute);
}

function dropJsCellVecDequeRefPtrJSMySQLQuery(vecDeque: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>): void {
  dropVecDequeRefPtrJSMySQLQuery(vecDeque);
}

function dropJsCellVecPendingResponse(pendingResponses: Pinned<Vec<Pinned<PendingResponse>>>): void {
  for (const pendingResponse of pendingResponses.all()) dropPendingResponse(pendingResponse);
}

export function dropJsMySqlQueryState(state: JsmySqlqueryState): void {
  switch (state.kind) {
    case JsmySqlqueryStateKind.Preparing:
      state.statement.drop(MySQLStatement);
      break;
    case JsmySqlqueryStateKind.Prepared:
      state.statement.drop(MySQLStatement);
      break;
    case JsmySqlqueryStateKind.Running:
      state.statement.drop(MySQLStatement);
      break;
  }
}

export function dropLifecycleScriptSubprocess(lifecycleScriptSubprocess: LifecycleScriptSubprocess): void {
  lifecycleScriptSubprocess.dropSelf();
  const process2 = lifecycleScriptSubprocess.process;
  if (process2 !== null) dropProcessHandle(process2);
  dropPosixBufferedReader(lifecycleScriptSubprocess.stdout);
  dropPosixBufferedReader(lifecycleScriptSubprocess.stderr);
}

export function dropLoadAnswered(load: Load): void {
  dropLoad(load);
}

export function dropLoad(load: Load): void {
  dropLoadOwner(load.owner);
}

export function dropLocated(located: Pinned<Located>): void {
  dropWebcoreTypesBlob(located.blob);
}

export function dropMachoFile(machoFile: Pinned<MachoFile>): void {
  dropFileBytes(machoFile.data);
}

export function dropMappedFile(mappedFile: Pinned<MappedFile>): void {
  mappedFile.file.drop();
}

export function dropMaybeOwnedFile(maybeOwnedFile: MaybeOwnedFile): void {
  if (maybeOwnedFile.kind === MaybeOwnedFileKind.Owned) maybeOwnedFile.value.drop();
}

export function dropModuleMapBoxParseTask(moduleMap: Pinned<ModuleMap<ParseTask, typeof OfBytes2>>): void {
  dropPathToSourceIndexMapTableBoxParseTask(moduleMap.files);
  const namespaces = moduleMap.namespaces;
  if (namespaces !== null) dropStringHashMapPathToSourceIndexMapTableBoxParseTask(namespaces);
}

function dropMySQLRequestQueue(mySQLRequestQueue: Pinned<MySQLRequestQueue>): void {
  dropJsCellVecDequeRefPtrJSMySQLQuery(mySQLRequestQueue.requests);
}

export function dropNodePathPathOrFileDescriptor(pathOrFileDescriptor: PathOrFileDescriptor): void {
  if (pathOrFileDescriptor.kind === PathOrFileDescriptorKind.Path) dropPathLike(pathOrFileDescriptor.value);
}

export function dropNodeZipBindingTask(task: Pinned<NodeNodeZipBindingTask>): void {
  dropNodeZipBindingWork(task.work);
}

export function dropNodeZipBindingWork(work: Work): void {
  switch (work.kind) {
    case WorkKind.Content:
      dropNodeZipBindingInput(work.second);
      break;
    case WorkKind.Read:
      dropNodeZipBindingInput(work.second);
      break;
    case WorkKind.Compress:
      dropBindgenPinnedBytes(work.second);
      break;
  }
}

export function dropOwnedIterator(ownedIterator: Pinned<OwnedIterator>): void {
  ownedIterator.dir.drop();
}

export function dropPackageManagerTaskTask(task: InstallPackageManagerTaskTask): void {
  const gitFinalize = task.gitFinalize;
  if (gitFinalize !== null) dropFinalize(gitFinalize);
}

export function dropParseTaskResult(result: Pinned<Result>): void {
  const fileToWatch = result.fileToWatch;
  if (fileToWatch !== null) dropMaybeOwnedFile(fileToWatch);
}

export function dropParseTaskStage(parseTaskStage: ParseTaskStage): void {
  if (parseTaskStage.kind === ParseTaskStageKind.NeedsParse) dropResolverCacheEntryU8s(parseTaskStage.value);
}

export function dropParseTask(parseTask: ParseTask): void {
  dropParseTaskStage(parseTask.stage);
}

export function dropPathLike(pathLike: PathLike): void {
  if (pathLike.kind === PathLikeKind.Buffer) pathLike.value.drop();
}

export function dropPathToSourceIndexMapTableBoxParseTask(table: Pinned<Table<ParseTask, typeof OfBytes2>>): void {
  dropStringHashMapBoxParseTask(table.byPath);
}

export function dropPendingResponse(pendingResponse: Pinned<PendingResponse>): void {
  pendingResponse.dropSelf();
  pendingResponse._route.drop(OfHtmlBundleRoute);
}

function dropPipeHandle(pipeHandle: Pinned<PipeHandle>): void {
  pipeHandle.dropSelf();
  dropMaybeOwnedFile(pipeHandle.file);
  const poll = pipeHandle.poll;
  if (poll !== null && poll !== null) poll.drop();
}

export function dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98(entry: Pinned<Entry>): void {
  entry.request.drop(PostgresSQLQuery);
  entry.statement.drop(Statement);
}

export function dropPlugins(plugins: Plugins): void {
  if (plugins.kind === PluginsKind.Owned) plugins.value.drop();
}

export function dropPosixBufferedReader(posixBufferedReader: Pinned<PosixBufferedReader>): void {
  dropPipeHandle(posixBufferedReader.handle);
}

function dropPosixBufferedWriter(posixBufferedWriter: PosixBufferedWriter): void {
  dropPosixPipeWriter(posixBufferedWriter.base);
}

function dropPosixPipeWriter(posixPipeWriter: Pinned<PosixPipeWriter>): void {
  dropPipeHandle(posixPipeWriter.handle);
}

function dropPostgresPipelinePipelineRefPtrPostgresSQLQueryPost134z9b(pipeline: Pinned<Pipeline>): void {
  dropVecDequePipelineEntryRefPtrPostgresSQLQueryPostgre2m75kx(pipeline.queue);
}

export function dropPostgresSQLConnection(postgresSQLConnection: PostgresSQLConnection): void {
  dropJsCellPostgresPipelinePipelineRefPtrPostgresSQLQue2xg9ub(postgresSQLConnection.pipeline);
  dropJsCellPostgresSqlStatementStatementCache(postgresSQLConnection.statements);
  dropJsCellOptionPostgresSqlConnectionSeat(postgresSQLConnection.cancelTarget);
  dropConnectionTimers(postgresSQLConnection.timers);
}

export function dropPostgresSQLQuery(postgresSQLQuery: PostgresSQLQuery): void {
  dropJsCellPostgresSqlQueryPlace(postgresSQLQuery.place);
}

export function dropPostgresSqlConnectionSeat(seat: Seat): void {
  seat.session.drop(OfPostgresSQLConnection);
}

export function dropPostgresSqlQueryPlace(place: Place): void {
  if (place.kind === PlaceKind.Queued) dropPostgresSqlConnectionSeat(place.value);
}

function dropPostgresSqlStatementStatementCache(statementCache: Pinned<PostgresSqlstatementStatementCache>): void {
  dropStatementCacheStatementCachePipelineStatementPostgiufwik(statementCache.cache);
  for (const item of statementCache.discarded.all()) item.drop(Statement);
}

export function dropProcessHandle(processHandle: Pinned<ProcessHandle>): void {
  processHandle.dropSelf();
  processHandle.value.drop(Process);
}

export function dropProcessPoller(poller: Poller): void {
  if (poller.kind === PollerKind.Fd) poller.value.drop();
}

export function dropProcess(process2: Process): void {
  process2.dropSelf();
  dropJsCellOptionFileFile(process2.pidfd);
  dropJsCellProcessPoller(process2.poller);
}

export function dropResolverCacheEntryU8s(entry: Pinned<EntryU8s>): void {
  const file = entry.file;
  if (file !== null) dropMaybeOwnedFile(file);
}

function dropRouteBundleData(data: DevServerRouteBundleData): void {
  if (data.kind === DevServerRouteBundleDataKind.Html) dropHtml(data.value);
}

function dropRouteBundle(routeBundle: Pinned<RouteBundle>): void {
  dropRouteBundleData(routeBundle.data);
  const clientBundle = routeBundle.clientBundle;
  if (clientBundle !== null) clientBundle.drop(StaticRoute);
}

function dropS3(x: Pinned<S3>): void {
  dropPathLike(x.pathlike);
}

export function dropScanEntry(scanEntry: ScanEntry): void {
  const relativeDir = scanEntry.relativeDir;
  if (relativeDir !== null) relativeDir.drop_3();
}

function dropSendFile(sendFile: Pinned<SendFile>): void {
  sendFile.file.drop();
}

export function dropServePlugins(servePlugins: ServePlugins): void {
  dropServePluginsState(servePlugins.state);
  const loaded = servePlugins.loaded;
  if (loaded !== null) loaded.drop();
}

export function dropServerConfig(serverConfig: Pinned<ServerConfig>): void {
  for (const staticRoute of serverConfig.staticRoutes.all()) dropStaticRouteEntry(staticRoute);
  const bake = serverConfig.bake;
  if (bake !== null) dropUserOptions(bake);
}

function dropSourceMapStore(sourceMapStore: SourceMapStore): void {
  sourceMapStore.weakRefSweepTimer.drop();
}

export function dropSpawnResult(spawnResult: Pinned<SpawnResult>): void {
  const pidfd = spawnResult.pidfd;
  if (pidfd !== null) pidfd.drop();
  const stdin = spawnResult.stdin;
  if (stdin !== null) stdin.drop();
  const stdout = spawnResult.stdout;
  if (stdout !== null) stdout.drop();
  const stderr = spawnResult.stderr;
  if (stderr !== null) stderr.drop();
  for (const extraPipe of spawnResult.extraPipes.all()) dropExtraPipe(extraPipe);
}

function dropStatementCacheStatementCacheMySQLStatement(statementCache: Pinned<SqlJscStatementCache<Pinned<MySQLStatement>>>): void {
  dropStringHashMapVecRefPtrMySQLStatementAndU64(statementCache.statements);
}

function dropStatementCacheStatementCachePipelineStatementPostgiufwik(
  statementCache: Pinned<SqlJscStatementCache<Pinned<Statement>>>,
): void {
  dropStringHashMapVecRefPtrPipelineStatementPostgresSql26xnvb(statementCache.statements);
}

export function dropStaticPipeWriterStateBoxU8s(state: Pinned<StaticPipeWriterState>): void {
  dropPosixBufferedWriter(state.writer);
  const file = state.file;
  if (file !== null && file !== null) file.drop();
}

export function dropStaticRouteEntry(staticRouteEntry: StaticRouteEntry): void {
  dropAnyRoute(staticRouteEntry.route);
}

export function dropStaticRoute(staticRoute: Pinned<StaticRoute>): void {
  dropBlobAny(staticRoute.blob);
}

function dropStoreBytes(bytes: StoreBytes): void {
  const memfd = bytes.memfd;
  if (memfd !== null) memfd.drop();
}

export function dropStoreData(data: WebcoreTypesData): void {
  switch (data.kind) {
    case WebcoreTypesDataKind.Bytes:
      dropStoreBytes(data.value);
      break;
    case WebcoreTypesDataKind.File:
      dropStoreFile(data.value);
      break;
    case WebcoreTypesDataKind.S3:
      dropS3(data.value);
      break;
  }
}

function dropStoreFile(file: Pinned<WebcoreTypesFile>): void {
  dropNodePathPathOrFileDescriptor(file.pathlike);
}

function dropStringHashMapBoxParseTask(stringHashMaps: Pinned<StringHashMap<ParseTask, Vec<ParseTask>, typeof OfBytes2>>): void {
  dropHashbrownMapHashMapStringHashMapKeyBoxParseTask(stringHashMaps.inner);
}

export function dropStringHashMapPathToSourceIndexMapTableBoxParseTask(
  stringHashMaps: Pinned<
    StringHashMap<Pinned<Table<ParseTask, typeof OfBytes2>>, Vec<Pinned<Table<ParseTask, typeof OfBytes2>>>, typeof OfBytes2>
  >,
): void {
  dropHashbrownMapHashMapStringHashMapKeyPathToSourceInd1wwg56(stringHashMaps.inner);
}

function dropStringHashMapRefPtrHtmlBundleRoute(
  stringHashMaps: Pinned<StringHashMap<Pinned<RefPtr<Pinned<Route>>>, Vec<Pinned<RefPtr<Pinned<Route>>>>, typeof OfBytes3>>,
): void {
  dropHashbrownMapHashMapStringHashMapKeyRefPtrHtmlBundleRoute(stringHashMaps.inner);
}

function dropStringHashMapVecRefPtrMySQLStatementAndU64(
  stringHashMaps: Pinned<
    StringHashMap<
      Pinned<Vec<[Pinned<RefPtr<Pinned<MySQLStatement>>>, u64]>>,
      Vec<Pinned<Vec<[Pinned<RefPtr<Pinned<MySQLStatement>>>, u64]>>>,
      typeof OfBytes3
    >
  >,
): void {
  dropHashbrownMapHashMapStringHashMapKeyVecRefPtrMySQLS23in6g(stringHashMaps.inner);
}

function dropStringHashMapVecRefPtrPipelineStatementPostgresSql26xnvb(
  stringHashMaps: Pinned<
    StringHashMap<
      Pinned<Vec<[Pinned<RefPtr<Pinned<Statement>>>, u64]>>,
      Vec<Pinned<Vec<[Pinned<RefPtr<Pinned<Statement>>>, u64]>>>,
      typeof OfBytes3
    >
  >,
): void {
  dropHashbrownMapHashMapStringHashMapKeyVecRefPtrPipeli145zut(stringHashMaps.inner);
}

export function dropStringOrBuffer(stringOrBuffer: StringOrBuffer): void {
  if (stringOrBuffer.kind === StringOrBufferKind.PinnedBuffer) stringOrBuffer.value.drop();
}

export function dropSyncResultSlot(syncResultSlot: Pinned<SyncResultSlot>): void {
  dropGuardedByOptionBoxAsyncHTTPAndHTTPClientResultMutexMutex(syncResultSlot.slot);
}

export function dropTarballStream(tarballStream: TarballStream): void {
  dropExtraction(tarballStream.extraction);
}

function dropThreadIsolatedBindgenPinned(pinned: BindgenPinned): void {
  dropBindgenPinned(pinned);
}

export function dropTmpfileGenericPathHeapBackendU8StyleFalseFd(tmpfile: Tmpfile<Pinned<GenericPath<Pinned<HeapBackend>>>, Fd>): void {
  tmpfile.file.drop();
  tmpfile.entry.drop();
}

export function dropTmpfileZBoxFd(tmpfile: Tmpfile<Bytes, Fd>): void {
  tmpfile.file.drop();
  tmpfile.entry.drop_2();
}

export function dropTmpfileZStrDir(tmpfile: Tmpfile<Bytes, Pinned<Dir>>): void {
  tmpfile.file.drop();
  tmpfile.entry.drop_3();
}

export function dropTmpfileZStrFd(tmpfile: Tmpfile<Bytes, Fd>): void {
  tmpfile.file.drop();
  tmpfile.entry.drop_4();
}

export function dropTransformTask(transformTask: Pinned<TransformTask>): void {
  dropThreadIsolatedStringOrBuffer(transformTask.inputCode);
}

export function dropUnfinishedEntry(removeOnDrop: Pinned<RemoveOnDrop<Bytes, Fd>>): void {
  removeOnDrop.drop_2();
}

export function dropUnrefSourceMapRequest(unrefSourceMapRequest: UnrefSourceMapRequest): void {
  unrefSourceMapRequest.dev.drop();
}

export function dropUserOptions(userOptions: Pinned<UserOptions>): void {
  dropSplitBundlerOptions(userOptions.bundlerOptions);
}

function dropVecDequePipelineEntryRefPtrPostgresSQLQueryPostgre2m75kx(vecDeque: Pinned<VecDeque<Pinned<Entry>>>): void {
  for (const item of vecDeque.all.all()) dropPipelineEntryRefPtrPostgresSQLQueryPostgresSqlStat25ve98(item);
}

export function dropVecDequeRefPtrJSMySQLQuery(vecDeque: Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>): void {
  for (const item of vecDeque.all.all()) item.drop(JSMySQLQuery);
}

export function dropWaitingForBytes(waitingForBytes: Pinned<WaitingForBytes>): void {
  dropArchiveTask(waitingForBytes.task);
}

export function dropWalker(walker: Pinned<Walker>): void {
  for (const item of walker.stack.all()) item.drop();
  dropWalkerSkippableRoot(walker._root);
}

export function dropWalkerSkippableRoot(root: Root): void {
  if (root.kind === RootKind.Owned) root.value.drop();
}

export function dropWebcoreTypesBlob(blob: Blob): void {
  dropJsCellOptionRefPtrWebcoreTypesStoreStore(blob.store);
}

export function dropWebcoreTypesStoreStore(store: Pinned<Store>): void {
  dropStoreData(store.data);
}

export function dropWorkItemSyscallAccessor(workItem: Pinned<WorkItem<SyscallAccessor, Pinned<Dir>>>): void {
  const fd = workItem.fd;
  if (fd !== null) fd.drop();
}

export function dropWorkerGuard(workerGuard: Pinned<WorkerGuard>): void {}

export function dropZigHashMapHashMapPtrHTMLBundleRefPtrHtmlBundleRout2m3fx9(
  hashMap: Pinned<ZigHashMapHashMap<HTMLBundle | null, Pinned<RefPtr<Pinned<Route>>>, AutoHashContext, typeof OfAutoHashContext10>>,
): void {
  for (const slot of hashMap.slots.all()) if (slot !== null) slot[1].drop(OfHtmlBundleRoute);
}

export function filled20U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room20U32(new Array<u32>(20).fill(x))).all;
}

export function filled256Boolean(x: boolean): Lasting<boolean[]> {
  "use inline";
  return pinned(new Room256Boolean(new Array<boolean>(256).fill(x))).all;
}

export function filled256U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room256U32(new Array<u32>(256).fill(x))).all;
}

export function filled32U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room32U64(new Array<u64>(32).fill(x))).all;
}

export function filled3U64(x: u64): Lasting<u64[]> {
  "use inline";
  return pinned(new Room3U64(new Array<u64>(3).fill(x))).all;
}

export function filled64I32(x: i32): Lasting<i32[]> {
  "use inline";
  return pinned(new Room64I32(new Array<i32>(64).fill(x))).all;
}

export function filled6U32(x: u32): Lasting<u32[]> {
  "use inline";
  return pinned(new Room6U32(new Array<u32>(6).fill(x))).all;
}

export function pack8(b: Bytes): [u64] {
  return [load64(b, 0)];
}

export function put1(to: Uint8Array, at: usize, from: Uint8Array): void {
  to[at + 0] = from[0];
}

export function put16(to: Uint8Array, at: usize, from: Uint8Array): void {
  copy16(to, at + 0, from, 0);
}

export function put32(to: Uint8Array, at: usize, from: Uint8Array): void {
  "use inline";
  copy16(to, at + 16, from, 16);
  copy16(to, at + 0, from, 0);
}

export function put4(to: Uint8Array, at: usize, from: Uint8Array): void {
  store32(to, at + 0, load32(from, 0));
}

export function put8(to: Uint8Array, at: usize, from: Uint8Array): void {
  store64(to, at + 0, load64(from, 0));
}

export function unpack8(bytes: [u64]): Bytes {
  "use inline";
  const b = zeros(8);
  store64(b, 0, bytes[0]);
  return b;
}

class Room256U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 256>) {}
}

class Room32U64 implements Value {
  constructor(readonly all: Inline<Lasting<u64[]>, 32>) {}
}

class Room5U32 implements Value {
  constructor(readonly all: Inline<Lasting<u32[]>, 5>) {}
}

class Room64I32 implements Value {
  constructor(readonly all: Inline<Lasting<i32[]>, 64>) {}
}
