// The system calls of Linux on x86-64. The types of the parameters say what goes in the registers, and those that are left over are zero.
// To be listed here, a call has to be done with the memory when it returns, and must not find an address in what it reads.
import type { Descriptor, Errno, Path, Strings } from "dough";

type Call<Number, Result = Int<-4095, 2147483647>> = Result;
type Opened = Descriptor | Errno;
type Writes<T> = T;
/** The other bits are dropped. */
type Bits<Allowed, Always = 0> = u32;
/** The address of at least that many elements. */
type Struct<A, Length> = A;
/** The address, and the number of rows that fit. */
type Rows<A, Length> = A;
/** The address, and the address of a copy of the length. */
type Counted = Uint8Array;
/** The address of a copy, and its size. */
type Cell = i32;
/** Those in a row are one `struct iovec[]` and its length. */
type Part = Uint8Array;
type Here = -100;
type Mask = Struct<BigUint64Array, 1>;
type Time = Struct<BigInt64Array, 2>;
type Status = Struct<BigInt64Array, 18>;

export declare function read(fd: Descriptor, into: Writes<Uint8Array>): Call<0>;
export declare function write(fd: Descriptor, bytes: Uint8Array): Call<1>;
export declare function describe(fd: Descriptor, into: Writes<Status>): Call<5>;
export declare function readAt(fd: Descriptor, into: Writes<Uint8Array>, position: int): Call<17>;
export declare function writeAt(fd: Descriptor, bytes: Uint8Array, position: int): Call<18>;
export declare function writeBoth(fd: Descriptor, first: Part, second: Part): Call<20>;
export declare function writeThree(fd: Descriptor, first: Part, second: Part, third: Part): Call<20>;
export declare function sendFile(to: Descriptor, from: Descriptor, position: Writes<Struct<BigInt64Array, 1>>, count: usize): Call<40>;
export declare function sendRest(to: Descriptor, from: Descriptor, position: 0, count: usize): Call<40>;
export declare function copyRest(from: Descriptor, position: 0, to: Descriptor, also: 0, count: usize, flags: 0): Call<326>;
export declare function cloneFile(to: Descriptor, request: 0x40049409, from: Descriptor): Call<16>;
export declare function reserve(fd: Descriptor, how: 0, position: int, length: int): Call<285>;
export declare function changeMode(fd: Descriptor, mode: u32): Call<91>;
export declare function attribute(fd: Descriptor, name: Path, into: Writes<Uint8Array>): Call<193>;
export declare function namesOfAttributes(fd: Descriptor, into: Writes<Uint8Array>): Call<196>;
export declare function readWithoutWaiting(fd: Descriptor, into: Writes<Part>, position: int, high: 0, flags: 8): Call<327>;
export declare function describeSystem(fd: Descriptor, into: Writes<Struct<BigInt64Array, 15>>): Call<138>;
export declare function openHow(at: Here, path: Path, how: Struct<BigUint64Array, 3>, size: 24): Call<437, Opened>;
export declare function describeMore(
  at: Here,
  path: Path,
  flags: Bits<0x100>,
  wanted: 0xfff,
  into: Writes<Struct<BigInt64Array, 32>>,
): Call<332>;
export declare function workingDirectory(into: Writes<Uint8Array>): Call<79>;
export declare function makeDirectory(at: Here, path: Path, mode: u32): Call<258>;
export declare function getFlags(fd: Descriptor, command: 3): Call<72>;
export declare function setFlags(fd: Descriptor, command: 4, flags: Bits<0o6000>): Call<72>;
export declare function announceTo(fd: Descriptor, command: 8, process: Int<1, 2147483647>): Call<72>;
export declare function announceChanges(fd: Descriptor, command: 4, flags: 0o24000): Call<72>;
export declare function useSmallPages(bytes: Uint8Array, noHugePage: 15): Call<28>;
export declare function lock(fd: Descriptor, command: Int<36, 37>, range: Writes<Struct<BigInt64Array, 4>>): Call<72>;
export declare function expectInOrder(fd: Descriptor, from: 0, all: 0, sequential: 2): Call<221>;
export declare function flush(fd: Descriptor): Call<74>;
export declare function resize(fd: Descriptor, length: int): Call<77>;
export declare function unlink(at: Here, path: Path, flags: 0): Call<263>;
export declare function removeDirectory(at: Here, path: Path, flags: 0x200): Call<263>;
export declare function rename(at: Here, from: Path, also: Here, to: Path): Call<264>;
export declare function readLink(at: Here, path: Path, into: Writes<Uint8Array>): Call<267>;
export declare function access(at: Here, path: Path, mode: u32): Call<269>;
export declare function duplicate(number: i32, command: 1030, least: i32): Call<72, Opened>;
export declare function open(at: Here, path: Path, flags: Bits<0x7fffffff, 0o2000000>, mode: u32): Call<257, Opened>;
export declare function openAt(at: Descriptor, path: Path, flags: Bits<0x7fffffff, 0o2000000>, mode: u32): Call<257, Opened>;
export declare function describeAt(at: Descriptor, path: Path, into: Writes<Status>, flags: Bits<0x100>): Call<262>;
export declare function describePath(at: Here, path: Path, into: Writes<Status>, flags: Bits<0x100>): Call<262>;
export declare function entries(fd: Descriptor, into: Writes<Uint8Array>): Call<217>;
export declare function makeDirectoryAt(at: Descriptor, path: Path, mode: u32): Call<258>;
export declare function unlinkAt(at: Descriptor, path: Path, flags: Bits<0x200>): Call<263>;
export declare function symlinkAt(target: Path, at: Descriptor, path: Path): Call<266>;
export declare function readLinkAt(at: Descriptor, path: Path, into: Writes<Uint8Array>): Call<267>;
export declare function changeTimesAt(at: Descriptor, path: Path, times: Struct<BigInt64Array, 4>): Call<280>;
export declare function renameAt(at: Descriptor, from: Path, also: Descriptor, to: Path, flags: Bits<3>): Call<316>;
export declare function renameFrom(at: i32, from: Path, also: i32, to: Path): Call<264>;
export declare function renameHow(at: i32, from: Path, also: i32, to: Path, flags: Bits<3>): Call<316>;
export declare function linkFrom(at: i32, from: Path, also: i32, to: Path, flags: Bits<0x400>): Call<265>;
export declare function linkAt(at: Descriptor, from: Path, also: Descriptor, to: Path, flags: Bits<0x1400>): Call<265>;
export declare function changeModeAt(at: Descriptor, path: Path, mode: u32): Call<268>;
export declare function changeModeOfLink(at: i32, path: Path, mode: u32, flags: 0x100): Call<452>;
export declare function accessAt(at: Descriptor, path: Path, mode: u32): Call<269>;
export declare function changeTimesOfLink(at: Descriptor, path: Path, times: Struct<BigInt64Array, 4>, flags: Bits<0x1100>): Call<280>;
export declare function lockWhole(fd: Descriptor, how: Bits<15>): Call<73>;
export declare function newMemoryFile(name: Path, flags: Bits<0x1a, 1>): Call<319, Opened>;
export declare function readAndSkip(fd: Descriptor, into: Writes<Part>, position: -1, high: 0, flags: 8): Call<327>;
export declare function writeWithoutWaiting(fd: Descriptor, bytes: Part, position: -1, high: 0, flags: 8): Call<328>;
export declare function resizeAt(path: Path, length: int): Call<76>;
export declare function describeSystemAt(path: Path, into: Writes<Struct<BigInt64Array, 15>>): Call<137>;
export declare function changeOwner(at: Here, path: Path, user: u32, group: u32, flags: Bits<0x100>): Call<260>;
export declare function link(at: Here, from: Path, also: Here, to: Path, flags: 0): Call<265>;
export declare function symlink(target: Path, at: Here, path: Path): Call<266>;
export declare function changeModeOfPath(at: Here, path: Path, mode: u32): Call<268>;
export declare function changeTimes(at: Here, path: Path, times: Struct<BigInt64Array, 4>, flags: Bits<0x100>): Call<280>;
export declare function newWatcher(flags: Bits<0o4000, 0o2000000>): Call<294, Opened>;
export declare function watch(watcher: Descriptor, path: Path, events: u32): Call<254>;
export declare function unwatch(watcher: Descriptor, watch: i32): Call<255>;
export declare function countUnread(fd: Descriptor, request: 0x541b, into: Writes<Struct<Int32Array, 1>>): Call<16>;
export declare function unlockTerminal(fd: Descriptor, request: 0x40045431, zero: Struct<Int32Array, 1>): Call<16>;
export declare function openPeer(fd: Descriptor, request: 0x5441, flags: Bits<0o4403, 0o2000000>): Call<16, Opened>;
export declare function setTerminalSize(fd: Descriptor, request: 0x5414, to: Struct<Uint16Array, 4>): Call<16>;
export declare function getTerminalOf(fd: Descriptor, request: 0x5401, into: Writes<Struct<Uint8Array, 36>>): Call<16>;
export declare function setTerminalOf(fd: Descriptor, request: 0x5402, to: Struct<Uint8Array, 36>): Call<16>;
export declare function openBelow(at: Descriptor, path: Path, how: Struct<BigUint64Array, 3>, size: 24): Call<437, Opened>;

export declare function socket(family: Int<1, 10>, type: Bits<0o4003, 0o2000000>): Call<41, Opened>;
export declare function routingSocket(family: 16, type: Bits<3, 0o2000000>, protocol: 0): Call<41, Opened>;
export declare function connect(fd: Descriptor, address: Uint8Array): Call<42>;
export declare function send(fd: Descriptor, bytes: Uint8Array, flags: Bits<0x8040, 0x4000>): Call<44>;
export declare function sendTo(fd: Descriptor, bytes: Uint8Array, flags: Bits<0x40, 0x4000>, address: Uint8Array): Call<44>;
export declare function receive(fd: Descriptor, into: Writes<Uint8Array>, flags: Bits<0x2042>): Call<45>;
export declare function receiveFrom(fd: Descriptor, into: Writes<Uint8Array>, flags: Bits<0x42>, address: Writes<Counted>): Call<45>;
export declare function shutdown(fd: Descriptor, how: Int<0, 2>): Call<48>;
export declare function bind(fd: Descriptor, address: Uint8Array): Call<49>;
export declare function listen(fd: Descriptor, backlog: i32): Call<50>;
export declare function localAddress(fd: Descriptor, into: Writes<Counted>): Call<51>;
export declare function remoteAddress(fd: Descriptor, into: Writes<Counted>): Call<52>;
export declare function setOption(fd: Descriptor, level: u8, name: u8, value: Cell): Call<54>;
export declare function setLinger(fd: Descriptor, level: 1, name: 13, value: Struct<Int32Array, 2>, size: 8): Call<54>;
export declare function setMembership4(fd: Descriptor, level: 0, name: Int<32, 40>, value: Uint8Array): Call<54>;
export declare function setMembership6(fd: Descriptor, level: 41, name: Int<20, 21>, value: Uint8Array): Call<54>;
export declare function setSource6(fd: Descriptor, level: 41, name: Int<46, 47>, value: Uint8Array): Call<54>;
// Not any name: SO_GET_FILTER counts the length in units of 8 bytes, and TCP_ZEROCOPY_RECEIVE writes where the value says.
export declare function getOption(fd: Descriptor, level: 1, name: Int<1, 9>, into: Writes<Counted>): Call<55>;
export declare function getService(fd: Descriptor, level: 0, name: 1, into: Writes<Counted>): Call<55>;
export declare function getNoDelay(fd: Descriptor, level: 6, name: 1, into: Writes<Counted>): Call<55>;
export declare function getTcpInfo(fd: Descriptor, level: 6, name: 11, into: Writes<Counted>): Call<55>;
export declare function getClass(fd: Descriptor, level: 41, name: 67, into: Writes<Counted>): Call<55>;
export declare function accept(fd: Descriptor, address: Writes<Counted>, flags: Bits<0o4000, 0o2000000>): Call<288, Opened>;

export declare function newPoll(flags: 0o2000000): Call<291, Opened>;
export declare function changePoll(poll: Descriptor, how: Int<1, 3>, fd: Descriptor, event: Struct<Uint32Array, 3>): Call<233>;
export declare function poll(poll: Descriptor, events: Writes<Rows<Uint32Array, 3>>, ms: i32): Call<232>;
export declare function pollFor(poll: Descriptor, events: Writes<Rows<Uint32Array, 3>>, time: Time, mask: 0, size: 8): Call<441>;
export declare function newEvent(count: u32, flags: Bits<0o4001, 0o2000000>): Call<290, Opened>;
export declare function newTimer(clock: Int<0, 1>, flags: Bits<0o4000, 0o2000000>): Call<283, Opened>;
export declare function setTimer(fd: Descriptor, flags: Bits<1>, times: Struct<BigInt64Array, 4>): Call<286>;
export declare function newSignals(fresh: -1, mask: Mask, size: 8, flags: Bits<0o4000, 0o2000000>): Call<289, Opened>;
export declare function setSignals(fd: Descriptor, mask: Mask, size: 8): Call<289>;
export declare function maskSignals(how: Int<0, 2>, mask: Mask, old: 0, size: 8): Call<14>;

export declare function processNumber(): Call<39>;
export declare function parentNumber(): Call<110>;
export declare function groupNumber(): Call<111>;
export declare function endWithParent(what: 1, signal: Int<0, 9>): Call<157>;
export declare function adoptOrphans(what: 36, yes: Int<0, 1>): Call<157>;
export declare function user(): Call<102, i64>;
export declare function group(): Call<104, i64>;
export declare function effectiveUser(): Call<107, i64>;
export declare function effectiveGroup(): Call<108, i64>;
export declare function fewGroups(room: 64, into: Writes<Struct<Uint32Array, 64>>): Call<115>;
export declare function groups(room: 65536, into: Writes<Struct<Uint32Array, 65536>>): Call<115>;
// These are for the calling thread only.
export declare function setUser(id: u32): Call<105>;
export declare function setGroup(id: u32): Call<106>;
export declare function setGroups(count: Int<0, 65536>, ids: Struct<Uint32Array, 65536>): Call<116>;
export declare function setUsers(real: u32, effective: u32, saved: u32): Call<117>;
export declare function setAllGroups(real: u32, effective: u32, saved: u32): Call<119>;
export declare function describeKernel(into: Writes<Struct<Uint8Array, 390>>): Call<63>;
export declare function describeMachine(into: Writes<Struct<BigInt64Array, 14>>): Call<99>;
export declare function waitForNumber(pid: i32, status: Writes<Struct<Int32Array, 1>>, options: Bits<3>, usage: Writes<Status>): Call<61>;
export declare function kill(pid: i32, signal: u8): Call<62>;
export declare function random(into: Writes<Uint8Array>, withoutWaiting: 1): Call<318>;
export declare function openProcess(pid: i32): Call<434, Opened>;
export declare function signalProcess(process: Descriptor, signal: u8): Call<424>;
export declare function usage(who: Int<0, 1>, usage: Writes<Status>): Call<98>;
export declare function waitFor(
  kind: 3,
  process: Descriptor,
  info: Writes<Struct<Int32Array, 32>>,
  options: Bits<0x100000f>,
  usage: Writes<Status>,
): Call<247>;

// What scripts do with the numbers that they hold.
export declare function pollNumbers(fds: Writes<Rows<Int32Array, 2>>, ms: i32): Call<7>;
export declare function describeNumber(
  fd: i32,
  nothing: Path,
  flags: 0x1000,
  wanted: 0xfff,
  into: Writes<Struct<BigInt64Array, 32>>,
): Call<332>;
export declare function readNumber(fd: i32, into: Writes<Uint8Array>): Call<0>;
export declare function writeNumber(fd: i32, bytes: Uint8Array): Call<1>;
export declare function readNumberAt(fd: i32, into: Writes<Uint8Array>, position: int): Call<17>;
export declare function writeNumberAt(fd: i32, bytes: Uint8Array, position: int): Call<18>;
export declare function writeFour(fd: i32, a: Part, b: Part, c: Part, d: Part): Call<20>;
export declare function writeFourAt(fd: i32, a: Part, b: Part, c: Part, d: Part, position: int, high: 0): Call<296>;
export declare function readNumberWithoutWaiting(fd: i32, into: Writes<Part>, position: int, high: 0, flags: 8): Call<327>;
export declare function writeNumberWithoutWaiting(fd: i32, bytes: Part, position: -1, high: 0, flags: 8): Call<328>;
export declare function seek(fd: i32, offset: int, whence: Int<0, 4>): Call<8, i64>;
export declare function describeNumberBriefly(fd: i32, into: Writes<Status>): Call<5>;
export declare function describeSystemOf(fd: i32, into: Writes<Struct<BigInt64Array, 15>>): Call<138>;
export declare function flagsOf(fd: i32, command: 3): Call<72>;
export declare function flushNumber(fd: i32): Call<74>;
export declare function flushData(fd: i32): Call<75>;
export declare function resizeNumber(fd: i32, length: int): Call<77>;
export declare function changeTimesOf(fd: i32, nowhere: 0, times: Struct<BigInt64Array, 4>, flags: 0): Call<280>;
export declare function changeModeOf(fd: i32, mode: u32): Call<91>;
export declare function changeOwnerOf(fd: i32, user: i32, group: i32): Call<93>;
export declare function getTerminal(fd: i32, request: 0x5401, into: Writes<Struct<Uint8Array, 36>>): Call<16>;
export declare function setTerminal(fd: i32, request: Int<0x5402, 0x5404>, to: Struct<Uint8Array, 36>): Call<16>;
export declare function groupOfTerminal(fd: 0, request: 0x540f, into: Writes<Struct<Int32Array, 1>>): Call<16>;
export declare function giveTerminal(fd: 0, request: 0x5410, group: Struct<Int32Array, 1>): Call<16>;
export declare function terminalSize(fd: i32, request: 0x5413, into: Writes<Struct<Uint16Array, 4>>): Call<16>;
export declare function setMask(mask: u32): Call<95>;
export declare function getPriority(which: i32, who: i32): Call<140>;
export declare function schedule(who: 0, policy: 5, priority: Struct<Int32Array, 1>): Call<144>;
export declare function isFiltered(what: 21): Call<157>;
export declare function keepTo(who: 0, size: 128, processors: Struct<BigUint64Array, 16>): Call<203>;
export declare function keptTo(who: 0, size: 128, processors: Writes<Struct<BigUint64Array, 16>>): Call<204>;
export declare function processorInUse(into: Writes<Struct<Uint32Array, 1>>, node: 0): Call<309>;
export declare function setPriority(which: i32, who: i32, priority: i32): Call<141>;

// For lib/. A descriptor is a number here.
export declare function $read(fd: i32, into: Writes<Uint8Array>): Call<0>;
export declare function $write(fd: i32, bytes: Uint8Array): Call<1>;
export declare function $close(fd: i32): Call<3>;
export declare function $resetSignal(signal: u8, zeros: Struct<BigUint64Array, 4>, old: 0, size: 8): Call<13>;
export declare function $terminalSize(fd: i32, request: 0x5413, into: Writes<Struct<Uint16Array, 4>>): Call<16>;
export declare function $takeTerminal(fd: 0, request: 0x540e, steals: 0): Call<16>;
export declare function $readAt(fd: i32, into: Writes<Uint8Array>, position: int): Call<17>;
export declare function $writeAt(fd: i32, bytes: Uint8Array, position: int): Call<18>;
// The kernel rounds the length up to whole pages.
export declare function $discard(pages: Writes<Uint8Array>, dontNeed: 4): Call<28>;
export declare function $duplicateTo(from: i32, to: i32): Call<33>;
export declare function $sleep(time: Time): Call<35>;
export declare function $waitWhile(word: Struct<Uint8Array, 4>, privately: 128, value: u32): Call<202>;
export declare function $waitAtMost(word: Struct<Uint8Array, 4>, privately: 128, value: u32, time: Time): Call<202>;
export declare function $wake(word: Struct<Uint8Array, 4>, privately: 129, count: i32): Call<202>;
/** These take an address. They change nothing that can be read there, and leave guards alone. */
export declare function $waitAt(address: u64, privately: 128, value: u32): Call<202>;
export declare function $waitAtFor(address: u64, privately: 128, value: u32, time: Time): Call<202>;
export declare function $wakeAt(address: u64, privately: 129, count: i32): Call<202>;
export declare function $bringIn(address: int, length: int, toBeWritten: 23): Call<28>;
export declare function $join(address: int, length: int, intoLargePages: 25): Call<28>;
export declare function $alarm(seconds: u32): Call<37>;
export declare function $socketPair(family: 1, type: Bits<0o4003, 0o2000000>, protocol: 0, into: Writes<Struct<Int32Array, 2>>): Call<53>;
export declare function $execute(path: Path, args: Strings, environment: Strings): Call<59>;
export declare function $wait(pid: i32, status: Writes<Struct<Int32Array, 1>>): Call<61>;
export declare function $control(fd: i32, command: Int<0, 2>, value: i32): Call<72>;
export declare function $flush(fd: i32): Call<74>;
export declare function $resize(fd: i32, length: int): Call<77>;
export declare function $directory(into: Writes<Uint8Array>): Call<79>;
export declare function $changeDirectory(path: Path): Call<80>;
export declare function $setUser(id: u32): Call<105>;
export declare function $setGroup(id: u32): Call<106>;
export declare function $newGroupOfProcesses(): Call<109>;
export declare function $newSession(): Call<112>;
export declare function $signalWhenParentEnds(what: 1, signal: u8): Call<157>;
export declare function $leaveGroups(): Call<116>;
export declare function $setCapabilities(head: Writes<Struct<Uint32Array, 2>>, to: Struct<Uint32Array, 6>): Call<126>;
export declare function $gainNothing(option: 38, yes: 1): Call<157>;
export declare function $entries(fd: i32, into: Writes<Uint8Array>): Call<217>;
export declare function $exit(code: i32): Call<231, never>;
export declare function $open(at: Here, path: Path, flags: Bits<0x7fffffff, 0o2000000>, mode: u32): Call<257>;
/** The highest bit is for the filter of a shadow. */
export declare function $makeFile(at: Here, path: Path, flags: 0x800800c1, mode: u32): Call<257>;
export declare function $describeSystem(fd: i32, into: Writes<Struct<BigInt64Array, 15>>): Call<138>;
export declare function $flagsOf(fd: i32, command: 3): Call<72>;
export declare function $changePoll(poll: i32, add: 1, fd: i32, event: Struct<Uint32Array, 3>): Call<233>;
export declare function $waitForSilent(any: -1, status: 0, options: Bits<1, 0x80000000>): Call<61>;
export declare function $makeDirectory(at: Here, path: Path, mode: u32): Call<258>;
export declare function $describe(at: i32, path: Path, into: Writes<Status>, flags: Bits<0x1100>): Call<262>;
export declare function $unlink(at: Here, path: Path, flags: Bits<0x200>): Call<263>;
export declare function $rename(at: Here, from: Path, also: Here, to: Path): Call<264>;
export declare function $link(at: Here, from: Path, also: Here, to: Path): Call<265>;
export declare function $symlink(target: Path, at: Here, path: Path): Call<266>;
export declare function $readLink(at: Here, path: Path, into: Writes<Uint8Array>): Call<267>;
export declare function $changeMode(at: Here, path: Path, mode: u32): Call<268>;
export declare function $access(at: Here, path: Path, mode: u32): Call<269>;
export declare function $changeTimes(at: Here, path: Path, times: Struct<BigInt64Array, 4>): Call<280>;
export declare function $pipe(into: Writes<Struct<Int32Array, 2>>, flags: Bits<0o4000, 0o2000000>): Call<293>;
export declare function $receiveMany(fd: Descriptor, heads: Writes<Rows<BigUint64Array, 8>>, flags: 0x40, time: 0): Call<299>;
export declare function $receiveWithDescriptor(fd: Descriptor, head: Writes<Rows<BigUint64Array, 8>>, flags: 0x40000040, time: 0): Call<299>;
export declare function getLimit(self: 0, what: Int<0, 11>, to: 0, into: Writes<Struct<BigUint64Array, 2>>): Call<302>;
export declare function $getLimit(self: 0, what: Int<0, 11>, to: 0, into: Writes<Struct<BigUint64Array, 2>>): Call<302>;
export declare function $setLimit(self: 0, what: Int<0, 11>, to: Struct<BigUint64Array, 2>, into: 0): Call<302>;
export declare function $sendMany(fd: Descriptor, heads: Writes<Rows<BigUint64Array, 8>>, flags: 0x4040): Call<307>;
export declare function $random(into: Writes<Uint8Array>): Call<318>;
export declare function $closeOnExecute(first: u32, last: u32, flags: 4): Call<436>;
export declare function $closeRange(first: u32, last: u32, flags: 0): Call<436>;
export declare function $newRules(about: Struct<BigUint64Array, 1>, size: 8, flags: 0): Call<444>;
export declare function $addRule(rules: i32, beneath: 1, rule: Struct<Uint32Array, 3>, flags: 0): Call<445>;
export declare function $obey(rules: i32, flags: 0): Call<446>;
