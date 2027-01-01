// clang-format off
// The questions that a program asks about a path over and over, for runtime/system/files.js. Each gives the result of node:fs, or a negative errno.
// Undefined leaves the call to Bun's own code, which has the last word on whatever is unusual.

// The kernel leaves the predictor of returns empty, so each frame between it and the program costs a miss.
INLINE i64 system_call(u64 number, auto a, auto b, auto c, u64 d = 0, u64 e = 0) {
#if CPU(X86_64)
  register u64 fourth asm("r10") = d, fifth asm("r8") = e;
  asm volatile("syscall" : "+a"(number) : "D"((u64)a), "S"((u64)b), "d"((u64)c), "r"(fourth), "r"(fifth) : "rcx", "r11", "memory");
  return number;
#else
  register u64 x8 asm("x8") = number, x0 asm("x0") = (u64)a, x1 asm("x1") = (u64)b, x2 asm("x2") = (u64)c, x3 asm("x3") = d, x4 asm("x4") = e;
  asm volatile("svc 0" : "+r"(x0) : "r"(x8), "r"(x1), "r"(x2), "r"(x3), "r"(x4) : "memory");
  return x0;
#endif
}
static B take_path(V path) {
  if (is_prebuilding || !is_text(path) || IS_WIDE(V_P(path)) || LEN(path) - 1 >= PATH_MAX - 1) return false;
  u64 length = LEN(path), odd = 0;
  memcpy(DESK.path, CHARS(path), length);
  for (u64 n = 0; n < length; n += 8) {
    u64 word = UNTYPED(u64, DESK.path + n);
    odd |= (word | (word - 0x0101010101010101)) << 8 * (8 - std::min<u64>(length - n, 8));
  }
  DESK.path[length] = 0;
  return !(odd & 0x8080808080808080) && Natives::Files::Bun__StaticFiles__isOnlyOnDisk({ DESK.path, length });
}
INLINE V usual_failure(i64 error) { return error == -ENOENT || error == -ENOTDIR || error == -EACCES ? f64_V(error) : 0; }

OUTLINE V exact_status(const struct statx& s, V prototype) {
  i128 numbers[18] = { makedev(s.stx_dev_major, s.stx_dev_minor), s.stx_ino, s.stx_mode, s.stx_nlink, s.stx_uid, s.stx_gid, makedev(s.stx_rdev_major, s.stx_rdev_minor),
    s.stx_size, s.stx_blksize, s.stx_blocks };
  for (u32 n = 10; auto t : { s.stx_atime, s.stx_mtime, s.stx_ctime, s.stx_btime }) {
    if ((u64)t.tv_sec >> 33) return 0;
    numbers[n] = t.tv_sec * 1000 + t.tv_nsec / 1000000, numbers[4 + n++] = t.tv_sec * 1000000000 + t.tv_nsec;
  }
  V values[18];
  for (u32 n = 0; n < 18; n++) values[n] = n && numbers[n] == numbers[n - 1] ? values[n - 1] : new_bigint(numbers[n]);
  return new_object(parts.exact_status_shape, 18, with_all(18, (V)values, 18), prototype);
}
// If "is_exact" is null, it only asks the caches of the kernel.
static V part_file_status(V path, V follows, V is_exact, V prototype) {
  NO_ROOT struct statx s;
  static B is_refused;
  if (is_refused || !is_tagged(prototype, OBJECT_TAG, OBJECT_TAG) || !take_path(path)) return 0;
  if (is_exact == 1) {
    if (i64 error = Natives::Files::cachedStatus(DESK.path, follows == 3, s)) return usual_failure(error);
  } else if (i64 error = system_call(SYS_statx, AT_FDCWD, DESK.path, follows == 3 ? 0 : AT_SYMLINK_NOFOLLOW, STATX_BASIC_STATS | STATX_BTIME, (u64)&s))
    return is_refused = error > 0 || error == -ENOSYS || error == -EOPNOTSUPP || error == -EPERM || error == -EINVAL, usual_failure(error);
  if (!(s.stx_mask & STATX_BTIME)) s.stx_btime = {};
  if (is_exact == 3) return exact_status(s, prototype);
  // Rounded as in JavaScript, which does not fuse the two.
  auto ms = [](statx_timestamp t) { volatile f64 whole = t.tv_sec * 1e3; return whole + t.tv_nsec / 1e6; };
  auto numbers = [](auto... x) { return [=](P at) { ((UNTYPED(V, at) = f64_V((f64)x), at += 8), ...); }; };
  return new_object(parts.status_shape, 14, numbers(makedev(s.stx_dev_major, s.stx_dev_minor), s.stx_ino, s.stx_mode, s.stx_nlink, s.stx_uid, s.stx_gid,
    makedev(s.stx_rdev_major, s.stx_rdev_minor), s.stx_size, s.stx_blksize, s.stx_blocks,
    ms(s.stx_atime), ms(s.stx_mtime), ms(s.stx_ctime), ms(s.stx_btime)), prototype);
}
static V read_link(const char* link, V expected) {
  auto& target = DESK.link_target;
  i64 count = system_call(SYS_readlinkat, AT_FDCWD, link, target, sizeof target);
  if (count < 0) return count == -EINVAL ? f64_V(count) : usual_failure(count);
  std::string_view found(target, count);
  if (!count || count == sizeof target || found.ends_with(" (deleted)")) return 0;
  if (found == std::string_view(CHARS(expected), LEN(expected))) return expected;
  return std::ranges::all_of(found, [](u8 c) { return c < 128; }) ? P_V(str_latin1(target, count)) : 0;
}
static V part_file_link(V path) { return take_path(path) ? read_link(DESK.path, path) : 0; }

// Bun's own code would first read it into memory of the allocator. Only a regular file can be tried without harm, and those of the kernel have no blocks.
// Any other must not be opened twice either, so that code gets its descriptor.
static V part_file_content(V path, V wants_text) {
  if (!take_path(path)) return 0;
  i64 fd = system_call(SYS_openat, AT_FDCWD, DESK.path, O_RDONLY | O_CLOEXEC | O_NOCTTY);
  if (fd < 0) return usual_failure(fd);
  struct stat s;
  if (system_call(SYS_fstat, fd, &s, 0) || !S_ISREG(s.st_mode) || !s.st_blocks || !s.st_size) return f64_V(fd);
  V content = 0;
  u8 few[16];
  u64 size = s.st_size;
  if (wants_text != boolean(true)) content = size < sizeof few || is_read_at_once(size) ? new_bytes(BUFFER_TAG, parts.buffer_prototype, size) : 0;
  else if (size >= sizeof few) content = P_V(sys_file_text(fd, size));
  else if (read_exactly(fd, (P)few, size)) content = P_V(str_decode(few, size));
  if (is_bytes(content) && !read_exactly(fd, BYTES_OF(content), size)) content = 0;
  return system_call(SYS_close, fd, 0, 0), content;
}

// Whether it is absolute, and has no name that is empty, "." or "..".
static B is_plain_path(const char* path) {
  for (const char* at = path; at; at = strchr(at + 1, '/'))
    if (char next = at[at[1] != '.' ? 1 : at[2] != '.' ? 2 : 3]; *at != '/' || !next || next == '/') return false;
  return true;
}
static V part_file_real_path(V path) {
  if (!take_path(path) || !is_plain_path(DESK.path)) return 0;
  i64 fd = system_call(SYS_openat, AT_FDCWD, DESK.path, O_PATH | O_CLOEXEC);
  if (fd < 0) return usual_failure(fd);
  char link[32] = "/proc/self/fd/";
  std::to_chars(link + 14, link + 31, fd);
  V real = read_link(link, path);
  return system_call(SYS_close, fd, 0, 0), V_is_number(real) ? 0 : real;
}

// Of a range of bytes that is not empty, at a position or none. A text has to be ASCII, and a long one flat, or it would keep its copy.
template<B writes> INLINE V transfer_directly(V file, V data, V start, V size, V position) {
  auto whole = [](V x, i64 most) -> i64 { return V_is_number(x) && V_f64(x) >= 0 && V_f64(x) <= most && V_i64(x) == V_f64(x) ? V_i64(x) : -1; };
  B is_narrow = writes && is_text(data) && !IS_WIDE(V_P(data)) && (LEN(data) <= 1024 || !is_rope(V_P(data)));
  if (is_prebuilding || !(is_narrow || is_bytes(data))) return 0;
  i64 fd = whole(file, INT32_MAX), from = whole(start, LEN(data)), count = whole(size, LEN(data) - from), at = whole(position, 1ul << 50), result;
  if (fd < 0 || from < 0 || count <= 0 || (at < 0 && position > 1)) return 0;
  P bytes = is_narrow ? CHARS(data) + from : open_bales(BYTES_OF(data) + from, count);
  if (is_narrow && !is_ascii(bytes, count)) return 0;
  Natives::Files::Bun__StaticFiles__prepare(false);
  do result = writes || at >= 0 ? system_call(at < 0 ? SYS_write : writes ? SYS_pwrite64 : SYS_pread64, fd, bytes, count, at) : Natives::Files::Bun__StaticFiles__read(fd, { bytes, (u64)count });
  while (result == -EINTR);
  return keep(data), i64_V(result);
}
static V part_file_read(V file, V data, V start, V size, V position) { return transfer_directly<false>(file, data, start, size, position); }
static V part_file_write(V file, V data, V start, V size, V position) { return transfer_directly<true>(file, data, start, size, position); }
