"use dough";
// What needs no loop, from uv-polyfills.c and uv_stubs.rs
import { u64, wrapU64 } from "dough";
import { Name } from "./shared.ts";
import { allocate, at, C, Common, libc, low, peek, peek32, peek8, poke, poke8, swap, Text, textAt } from "./memory.ts";

export const enum Errno {
  Interrupted = 4,
  Again = 11,
  Busy = 16,
  Invalid = 22,
  Range = 34,
  NoBuffers = 105,
  Cancelled = 125,
}

const enum Plain {
  Cwd = Name.Plain,
  Pid,
  ParentPid,
  Once,
  HighResolution,
  Now,
  UpdateTime,
  DestroyMutex,
  NewMutex,
  NewRecursiveMutex,
  Lock,
  TryLock,
  Unlock,
  GetHandle,
  OpenHandle,
  Translate,
  Version,
  VersionText,
  ErrorName,
  ErrorNameInto,
  Message,
  MessageInto,
  HandleSize,
  RequestSize,
  HandleTypeName,
  RequestTypeName,
  HandleType,
  HandleData,
  HandleLoop,
  SetHandleData,
  RequestType,
  RequestData,
  SetRequestData,
  LoopData,
  SetLoopData,
  DefaultLoop,
  ResetTerminal,
}

export const PLAIN =
  "cwd os_getpid os_getppid once hrtime now update_time mutex_destroy mutex_init mutex_init_recursive mutex_lock mutex_trylock mutex_unlock " +
  "get_osfhandle open_osfhandle translate_sys_error version version_string err_name err_name_r strerror strerror_r handle_size req_size " +
  "handle_type_name req_type_name handle_get_type handle_get_data handle_get_loop handle_set_data req_get_type req_get_data req_set_data " +
  "loop_get_data loop_set_data default_loop tty_reset_mode";

export function failure(errno: u32): u64 {
  return wrapU64(0n - u64(errno));
}

function errnoOf(common: u64): u32 {
  return peek32(libc(common, C.Errno));
}

function must(common: u64, which: C, a: u64, b: u64 = 0n): u64 {
  return low(libc(common, which, a, b)) === 0 ? 0n : libc(common, C.Abort);
}

/** Also in a handler of signals */
export function clockBy(common: u64, scratch: u64): u64 {
  libc(common, C.Clock, 1n, scratch);
  return wrapU64(peek(scratch) * 1000000000n + peek(scratch, 8));
}

export function clock(common: u64): u64 {
  const scratch = allocate(common, 16n);
  const now = clockBy(common, scratch);
  libc(common, C.Free, scratch);
  return now;
}

function noteLength(common: u64, path: u64, size: u64): void {
  const length = libc(common, C.Length, path);
  const last = wrapU64(path + length - 1n);
  const endsInSlash = length > 1n && peek8(last) === 47;
  if (endsInSlash) poke8(last, 0, 0);
  poke(size, 0, endsInSlash ? wrapU64(length - 1n) : length);
}

function cwd(common: u64, buffer: u64, size: u64): u64 {
  if (buffer === 0n || size === 0n || peek(size) === 0n) return failure(Errno.Invalid);
  if (libc(common, C.Directory, buffer, peek(size)) !== 0n) return noteLength(common, buffer, size), 0n;
  if (errnoOf(common) !== Errno.Range) return failure(errnoOf(common));
  const scratch = allocate(common, 4097n);
  const errno = libc(common, C.Directory, scratch, 4097n) === 0n ? errnoOf(common) : Errno.NoBuffers;
  if (errno === Errno.NoBuffers) noteLength(common, scratch, size), poke(size, 0, wrapU64(peek(size) + 1n));
  libc(common, C.Free, scratch);
  return failure(errno);
}

function newMutex(common: u64, mutex: u64, type: u64): u64 {
  const attributes = allocate(common, 16n);
  must(common, C.NewAttributes, attributes);
  must(common, C.SetType, attributes, type);
  const errno = low(libc(common, C.NewLock, mutex, attributes));
  libc(common, C.Free, attributes);
  return failure(errno);
}

function tryLock(common: u64, mutex: u64): u64 {
  const errno = low(libc(common, C.TryLock, mutex));
  return errno === 0 ? 0n : errno === Errno.Busy || errno === Errno.Again ? failure(Errno.Busy) : libc(common, C.Abort);
}

/** `column` is 4 for the name, and 8 for the message. 0 if it is not known. */
function textOfError(common: u64, error: u32, column: u8): u64 {
  for (let row = wrapU64(common + peek(common, Common.Errors)); peek32(row) !== 0; row = at(row, 12)) {
    if (peek32(row) === error) return at(common, peek32(row, column));
  }
  return 0n;
}

function describeInto(common: u64, error: u64, column: u8, buffer: u64, size: u64): u64 {
  const text = textOfError(common, low(error), column);
  libc(common, C.Print, buffer, size, textAt(common, text === 0n ? Text.Unknown : Text.AsText), text === 0n ? error : text);
  return buffer;
}

function describe(common: u64, error: u64, column: u8): u64 {
  const text = textOfError(common, low(error), column);
  return text !== 0n ? text : describeInto(common, error, column, allocate(common, 40n), 40n);
}

/** In units of 8 bytes, a byte for each type from 1 on */
function sizeIn(first: u64, second: u64, type: u32): u64 {
  const size = type >= 1 && type <= 16 ? ((type <= 8 ? first : second) >> u64(((type - 1) & 7) * 8)) & 255n : 0n;
  return size === 0n ? 0xffffffffffffffffn : size * 8n;
}

function resetTerminal(common: u64): u64 {
  if (swap(common, Common.IsResetting, 1n) !== 0n) return failure(Errno.Busy);
  const [fd, place] = [peek(common, Common.Terminal), libc(common, C.Errno)];
  const before = peek(place);
  let errno: u32 = fd === 0n ? 0 : Errno.Interrupted;
  while (errno === Errno.Interrupted) errno = low(libc(common, C.Control, wrapU64(fd - 1n), 0x5402n, at(common, Common.Settings))) === 0 ? 0 : peek32(place);
  swap(common, Common.IsResetting, 0n);
  poke(place, 0, before);
  return failure(errno);
}

export function withoutLoop(common: u64, who: u32, a: u64, b: u64, c: u64, scratch: u64): u64 {
  const first = low(a);
  switch (who) {
    case Plain.Cwd:
      return cwd(common, a, b);
    case Plain.Pid:
      return libc(common, C.Process);
    case Plain.ParentPid:
      return libc(common, C.Parent);
    case Plain.Once:
      return must(common, C.Once, a, b);
    case Plain.HighResolution:
      return clockBy(common, scratch);
    case Plain.Now:
      return clockBy(common, scratch) / 1000000n;
    case Plain.DestroyMutex:
      return must(common, C.DestroyLock, a);
    case Plain.NewMutex:
      return newMutex(common, a, 2n);
    case Plain.NewRecursiveMutex:
      return newMutex(common, a, 1n);
    case Plain.Lock:
      return must(common, C.Lock, a);
    case Plain.TryLock:
      return tryLock(common, a);
    case Plain.Unlock:
      return must(common, C.Unlock, a);
    case Plain.GetHandle:
    case Plain.OpenHandle:
      return a;
    case Plain.Translate:
      return (first | 0) <= 0 ? a : failure(first);
    case Plain.Version:
      return 0x13300n;
    case Plain.VersionText:
      return textAt(common, Text.Version);
    case Plain.ErrorName:
      return describe(common, a, 4);
    case Plain.ErrorNameInto:
      return describeInto(common, a, 4, b, c);
    case Plain.Message:
      return describe(common, a, 8);
    case Plain.MessageInto:
      return describeInto(common, a, 8, b, c);
    case Plain.HandleSize:
      return sizeIn(0x14210f0c0d110f10n, 0x131b27131f1f110fn, first);
    case Plain.RequestSize:
      return sizeIn(0x141037280a180c08n, 0x12a5n, first);
    case Plain.HandleTypeName:
      return first >= 1 && first <= 17 ? textAt(common, Text.Handles + first - 1) : 0n;
    case Plain.RequestTypeName:
      return first >= 1 && first <= 10 ? textAt(common, Text.Requests + first - 1) : 0n;
    case Plain.HandleType:
      return u64(peek32(a, 16));
    case Plain.RequestType:
      return u64(peek32(a, 8));
    case Plain.HandleLoop:
      return peek(a, 8);
    case Plain.HandleData:
    case Plain.RequestData:
    case Plain.LoopData:
      return peek(a);
    case Plain.SetHandleData:
    case Plain.SetRequestData:
    case Plain.SetLoopData:
      poke(a, 0, b);
      return 0n;
    case Plain.DefaultLoop:
      return at(common, Common.MainBox);
    case Plain.ResetTerminal:
      return resetTerminal(common);
    default:
      return 0n;
  }
}

export const UNSUPPORTED =
  "accept available_parallelism backend_fd backend_timeout barrier_destroy barrier_init barrier_wait buf_init chdir clock_gettime " +
  "cond_broadcast cond_destroy cond_init cond_signal cond_timedwait cond_wait cpu_info cpumask_size disable_stdio_inheritance dlclose " +
  "dlerror dlopen dlsym exepath fileno free_cpu_info free_interface_addresses freeaddrinfo fs_access fs_chmod fs_chown fs_close " +
  "fs_closedir fs_copyfile fs_event_getpath fs_event_init fs_event_start fs_event_stop fs_fchmod fs_fchown fs_fdatasync fs_fstat " +
  "fs_fsync fs_ftruncate fs_futime fs_get_path fs_get_ptr fs_get_result fs_get_statbuf fs_get_system_error fs_get_type fs_lchown " +
  "fs_link fs_lstat fs_lutime fs_mkdir fs_mkdtemp fs_mkstemp fs_open fs_opendir fs_poll_getpath fs_poll_init fs_poll_start " +
  "fs_poll_stop fs_read fs_readdir fs_readlink fs_realpath fs_rename fs_req_cleanup fs_rmdir fs_scandir fs_scandir_next fs_sendfile " +
  "fs_stat fs_statfs fs_symlink fs_unlink fs_utime fs_write get_available_memory get_constrained_memory get_free_memory " +
  "get_process_title get_total_memory getaddrinfo getnameinfo getrusage getrusage_thread gettimeofday guess_handle if_indextoiid " +
  "if_indextoname inet_ntop inet_pton interface_addresses ip4_addr ip4_name ip6_addr ip6_name ip_name is_readable is_writable " +
  "key_create key_delete key_get key_set kill library_shutdown listen loadavg loop_alive loop_close loop_configure loop_delete " +
  "loop_fork loop_init loop_new loop_size metrics_idle_time metrics_info os_environ os_free_environ os_free_group os_free_passwd " +
  "os_get_group os_get_passwd os_get_passwd2 os_getenv os_gethostname os_getpriority os_homedir os_setenv os_setpriority os_tmpdir " +
  "os_uname os_unsetenv pipe pipe_bind pipe_bind2 pipe_chmod pipe_connect pipe_connect2 pipe_getpeername pipe_getsockname pipe_init " +
  "pipe_open pipe_pending_count pipe_pending_instances pipe_pending_type poll_init poll_init_socket poll_start poll_stop " +
  "print_active_handles print_all_handles process_get_pid process_kill random read_start read_stop recv_buffer_size replace_allocator " +
  "resident_set_memory run rwlock_destroy rwlock_init rwlock_rdlock rwlock_rdunlock rwlock_tryrdlock rwlock_trywrlock rwlock_wrlock " +
  "rwlock_wrunlock sem_destroy sem_init sem_post sem_trywait sem_wait send_buffer_size set_process_title setup_args shutdown " +
  "signal_init signal_start signal_start_oneshot signal_stop sleep socketpair spawn stop stream_get_write_queue_size " +
  "stream_set_blocking tcp_bind tcp_close_reset tcp_connect tcp_getpeername tcp_getsockname tcp_init tcp_init_ex tcp_keepalive " +
  "tcp_nodelay tcp_open tcp_simultaneous_accepts thread_create thread_create_ex thread_detach thread_equal thread_getaffinity " +
  "thread_getcpu thread_getname thread_getpriority thread_join thread_self thread_setaffinity thread_setname thread_setpriority " +
  "try_write try_write2 tty_get_vterm_state tty_get_winsize tty_init tty_set_mode tty_set_vterm_state udp_bind udp_connect " +
  "udp_get_send_queue_count udp_get_send_queue_size udp_getpeername udp_getsockname udp_init udp_init_ex udp_open udp_recv_start " +
  "udp_recv_stop udp_send udp_set_broadcast udp_set_membership udp_set_multicast_interface udp_set_multicast_loop " +
  "udp_set_multicast_ttl udp_set_source_membership udp_set_ttl udp_try_send udp_try_send2 udp_using_recvmmsg uptime " +
  "utf16_length_as_wtf8 utf16_to_wtf8 walk write write2 wtf8_length_as_utf16 wtf8_to_utf16";
