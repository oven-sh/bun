// clang-format off
// What the host APIs of packages/bun-static/runtime need from the kernel and from Bun's libraries. None of it needs the engine.

// Files. A negative result is an errno, which is EFAULT for a name that has a NUL.

struct Path {
  u64 length;
  char* bytes;
  Path(P s) : bytes(str_encode(s, &length)) {}
  ~Path() { dealloc(bytes); }
  B has_nul() const { return strlen(bytes) != length; }
  operator const char*() const { return has_nul() ? "" : bytes; }
};
template<typename Call> INLINE i64 checked_call(Call call) {
  for (;;) if (i64 result = call(); result >= 0 || errno != EINTR) return result < 0 ? -errno : result;
}
// Once the program holds a few files, it may well take all that it can get.
RARE void keep_spare_descriptors(void) {
  rlimit limit;
  if (std::exchange(spareDescriptors.isSettled, true) || program.has_system || getrlimit(RLIMIT_NOFILE, &limit)) return;
  int model = open("/", O_PATH | O_CLOEXEC), first = std::min<rlim_t>(limit.rlim_cur, 64) - std::size(spareDescriptors.all);
  for (int& fd : spareDescriptors.all) if ((fd = fcntl(model, F_DUPFD_CLOEXEC, first)) >= 0) spareDescriptors.count++; else break;
  close(model);
  Natives::Memory::planLookup(spareDescriptors.count ? limit.rlim_cur - spareDescriptors.all[spareDescriptors.count - 1] : 0);
}
// Bun raises the limit when it starts.
static int open_file(const char* path, int flags, int mode) {
  rlimit limit;
  int fd = open(path, flags, mode);
  if (fd >= 8) keep_spare_descriptors(), Natives::Memory::countCall();
  if (fd >= 0 || errno != EMFILE || getrlimit(RLIMIT_NOFILE, &limit)) return fd;
  limit.rlim_cur = limit.rlim_max;
  setrlimit(RLIMIT_NOFILE, &limit);
  for (u32 tries = 0;; tries++) if ((fd = open(path, flags, mode)) >= 0 || errno != EMFILE || !Natives::Memory::awaitReport(tries)) return fd;
}
// As `FileCall` in files.js.
static i64 sys_file(u64 operation, P name, P other_name, i64 a, i64 b) {
  Path path(name), other(other_name);
  if (path.has_nul() || other.has_nul()) return -EFAULT;
  if (Natives::Loop::readsMayWait() && (operation ? operation >= 4 && operation <= 7 : a & O_ACCMODE)) {
    Natives::Argument call[] = { { 0, operation == 6 ? "rename"_s : "unlink"_s, {} }, { 0, view_of(name), {} }, { 0, view_of(other_name), {} } };
    Natives::Loop::finishReadsBefore(call);
  }
  return checked_call([&] {
    switch (operation) {
    case 0: return open_file(path, a | O_CLOEXEC, b);
    case 1: return close(a) && errno != EINTR ? -1 : 0;
    case 2: return access(path, a);
    case 3: return mkdir(path, a);
    case 4: return rmdir(path);
    case 5: return unlink(path);
    case 7: return chmod(path, a);
    case 8: return ftruncate(a, b);
    }
    return rename(path, other);
  });
}
// A negative position is the current one.
static i64 sys_transfer(B writes, i64 fd, P bytes, u64 from, u64 count, f64 position) {
  if (from > LEN(bytes) || count > LEN(bytes) - from) return -EINVAL;
  P at = BYTES_OF(bytes) + from;
  return checked_call([&] { return position < 0 ? (writes ? write(fd, at, count) : read(fd, at, count)) : writes ? pwrite(fd, at, count, position) : pread(fd, at, count, position); });
}
// Whether a file has had just so many bytes. Its position stays, so it can be read again in another way.
static B read_exactly(int fd, P to, u64 size) {
  char more;
  iovec pieces[] = { { to, size }, { &more, 1 } };
  return checked_call([&] { return preadv(fd, pieces, 2, 0); }) == (i64)size;
}
static B sys_read_cached(i64 fd, P bytes) { return Natives::Files::readCached(fd, { (u8*)BYTES_OF(bytes), LEN(bytes) }); }
INLINE B is_read_at_once(u64 size) { return size >= 16 && size < TOO_LONG && (size < MAX_LENGTH ? !cannot_get_pages_for(4 * size) : has_room(4 * size)); }
// Room for the bytes of a file, or null.
static P sys_blank_text(u64 size) { return is_read_at_once(size) ? str_new(size, 0) : 0; }
// Of those bytes in UTF-8, or null. ASCII is the string itself. Other bytes are freed once they are decoded, if they are many.
static P sys_filled_text(P bytes, B is_read) {
  u64 size = LEN(bytes);
  P s = 0;
  B is_replaced = false;
  if (is_read) s = is_ascii(DATA(bytes), size) ? bytes : decode_exactly((u8*)DATA(bytes), size, &is_replaced);
  if (s != bytes && !PAGE_OF(bytes)->size) dealloc(bytes);
  // Much spare room would last as long as the text.
  if (!HAS_PARTS || !is_replaced || LEN(s) >= size - size / 4 || lacks_pages_for(16 + 2 * size)) return s;
  P exact = str_new(LEN(s), WIDE);
  memcpy(DATA(exact), DATA(s), 2ul * LEN(s));
  if (!PAGE_OF(s)->size) dealloc(s);
  return exact;
}
static P sys_file_text(i64 fd, u64 size) {
  P bytes = sys_blank_text(size);
  return bytes ? sys_filled_text(bytes, read_exactly(fd, DATA(bytes), size)) : 0;
}
// Closes the file.
static P sys_cached_text(i64 fd, u64 size) {
  P bytes = sys_blank_text(size);
  return bytes ? sys_filled_text(bytes, Natives::Files::readCached(fd, { (u8*)DATA(bytes), size })) : (close(fd), nullptr);
}
// Behind the fields of a Stats are the halves of those that a double may round.
static f64 status[24];
static f64 sys_status_field(u64 n) { return status[n % std::size(status)]; }
INLINE i64 keep_status(const struct statx& s) {
  auto time = [](statx_timestamp t) { return t.tv_sec * 1e3 + t.tv_nsec / 1e6; };
  f64 fields[] = { makedev(s.stx_dev_major, s.stx_dev_minor), s.stx_mode, s.stx_nlink, s.stx_uid, s.stx_gid, makedev(s.stx_rdev_major, s.stx_rdev_minor), s.stx_blksize,
    s.stx_ino, s.stx_size, s.stx_blocks, time(s.stx_atime), time(s.stx_mtime), time(s.stx_ctime), time(s.stx_btime),
    s.stx_atime.tv_sec, s.stx_atime.tv_nsec, s.stx_mtime.tv_sec, s.stx_mtime.tv_nsec, s.stx_ctime.tv_sec, s.stx_ctime.tv_nsec, s.stx_btime.tv_sec, s.stx_btime.tv_nsec, s.stx_ino >> 32, (u32)s.stx_ino };
  return std::ranges::copy(fields, status), 0;
}
// Of a path if `fd` is negative.
static i64 sys_status(i64 fd, P name, B follows) {
  struct statx s;
  Path path(name);
  if (path.has_nul()) return -EFAULT;
  int flags = fd >= 0 ? AT_EMPTY_PATH : follows ? 0 : AT_SYMLINK_NOFOLLOW;
  if (i64 error = checked_call([&] { return syscall(SYS_statx, fd < 0 ? AT_FDCWD : fd, (const char*)path, flags, STATX_BASIC_STATS | STATX_BTIME, &s); })) return error;
  return keep_status(s);
}
static i64 sys_cached_status(P name, B follows) {
  struct statx s;
  return Natives::Files::cachedStatus(Path(name), follows, s) ?: keep_status(s);
}
// Its size goes to the status.
static i64 sys_open_cached(P name) {
  size_t size = 0;
  int fd = Natives::Files::openCached(Path(name), size);
  return status[8] = size, fd;
}
// Each entry is its type as a letter, its name and a slash. Null on an error.
static P sys_entries(i64 fd) {
  WTF::Vector<u8> text;
  alignas(8) char chunk[16384];
  while (i64 size = checked_call([&] { return syscall(SYS_getdents64, fd, chunk, sizeof chunk); })) {
    if (size < 0) return 0;
    for (auto* entry = (dirent64*)chunk; (P)entry < chunk + size; entry = (dirent64*)((P)entry + entry->d_reclen))
      if (strcmp(entry->d_name, ".") && strcmp(entry->d_name, ".."))
        text.append('A' + entry->d_type), text.append(std::span((const u8*)entry->d_name, strlen(entry->d_name))), text.append('/');
  }
  return str_decode(text.span().data(), text.size());
}
static P sys_link(P name) {
  char target[PATH_MAX];
  i64 length = readlink(Path(name), target, sizeof target);
  return length < 0 ? 0 : str_decode((u8*)target, length);
}
static P sys_real_path(P name) {
  Path path(name);
  char real[PATH_MAX];
  return realpath(path, real) ? str_decode((u8*)real, strlen(real)) : 0;
}

// The process

// As `Fact` in process.js.
static f64 sys_fact(u64 which, i64 fd) {
  winsize size;
  switch (which) {
  case 0: {
    static const int pid = getpid();
    return pid;
  }
  case 1: return getppid();
  case 2: return getuid();
  case 3: return getgid();
  }
  return !sys_is_terminal(fd) || ioctl(fd, TIOCGWINSZ, &size) ? -1 : which == 4 ? size.ws_col : size.ws_row;
}
static void sys_sleep(f64 ms) {
  timespec time { ms / 1e3, fmod(ms, 1e3) * 1e6 };
  // Bun's loop waits with no signal blocked, whatever the process has inherited.
  u64 none = 0, blocked = 0;
  syscall(SYS_rt_sigprocmask, SIG_SETMASK, &none, &blocked, sizeof none);
  nanosleep(&time, 0);
  if (blocked) syscall(SYS_rt_sigprocmask, SIG_SETMASK, &blocked, nullptr, sizeof blocked);
}
static void bytes_random(P bytes) {
  static u8 pool[2048];
  static u64 left;
  if (LEN(bytes) > sizeof pool / 8) return (void)RAND_bytes((u8*)BYTES_OF(bytes), LEN(bytes));
  if (left < LEN(bytes)) RAND_bytes(pool, left = sizeof pool);
  copy_bytes(BYTES_OF(bytes), (P)pool + (left -= LEN(bytes)), LEN(bytes));
  memset(pool + left, 0, LEN(bytes));
}
static P sys_uuid(void) {
  P s = str_new(36, 0), out = s + 16;
  Typed bytes { {}, 16, out };
  bytes_random((P)&bytes);
  Chunk c = CHUNK(out), digits = CHUNK("0123456789abcdef");
  c[8] = (c[8] & 0xf3) | 8;
  Chunk first = look_up(digits, c >> 4), second = look_up(digits, c & 15);
  CHUNK(out) = first, CHUNK(out + 20) = second;
  // The digits in the places of hyphens fill the gap.
  out[16] = first[8], out[17] = first[13], out[19] = second[8], out[28] = second[3], out[14] = '4';
  return out[8] = out[13] = out[18] = out[23] = '-', s;
}

// Text

INLINE StringView view_of(P s) { return flatten(s), IS_WIDE(s) ? StringView(std::span((const char16_t*)DATA(s), LEN(s))) : StringView(std::span((const Latin1Character*)DATA(s), LEN(s))); }
// It must start within them.
static i64 find_in_bytes(P bytes, P part, u64 size, u64 from, B backward) {
  u64 end = std::min<u64>(from + size, LEN(bytes));
  if (size == 1) return find_byte((u8*)BYTES_OF(bytes), backward ? 0 : from, backward ? end : LEN(bytes), *part, backward);
  if (backward) return highway_memrmem((u8*)BYTES_OF(bytes), end, (u8*)part, size);
  P found = (P)memmem(BYTES_OF(bytes) + from, LEN(bytes) - from, part, size);
  return found ? found - BYTES_OF(bytes) : -1;
}
// `part` has a character for each byte.
static i64 bytes_find(P bytes, P part, u64 from, B backward) {
  flatten(part);
  if (from <= LEN(bytes) && !IS_WIDE(part) && (HAS_PARTS || LEN(part) == 1 || is_bulk(LEN(bytes)))) return find_in_bytes(bytes, DATA(part), LEN(part), from, backward);
  StringView all(std::span((const Latin1Character*)BYTES_OF(bytes), LEN(bytes)));
  return backward ? all.reverseFind(view_of(part), from) : all.find(view_of(part), from);
}
// These two convert to and from a string of UTF-16 bytes.
static P str_utf16(P s) {
  P out = str_new(2ul * LEN(s), 0);
  return EXTRA(out) = WIDE, str_copy(out, 0, s), EXTRA(out) = 0, out;
}
static P bytes_utf16(P bytes, u64 from, u64 to) {
  u64 count = i64_max(std::min<u64>(to, LEN(bytes)) - std::min<u64>(from, LEN(bytes)), 0) / 2;
  P out = str_narrowed(BYTES_OF(bytes) + from, count);
  return keep(P_V(bytes)), out;
}
static P num_radix(f64 x, i64 radix) { return str_of(JSC::toStringWithRadix(x, std::clamp<i64>(radix, 2, 36))); }
// The rest return null, or 2 for an order, where the engine has to be asked.
// A long result is measured, and then written in its place. Even to measure, ICU would make all of it in a buffer of its own.
RARE P normalize_in_pieces(const UNormalizer2* normalizer, u64 form, P s) {
  UErrorCode error = U_ZERO_ERROR;
  // Its boundaries are those of the decomposing form too.
  auto* composer = (form & 2 ? unorm2_getNFKCInstance : unorm2_getNFCInstance)(&error);
  auto can_start = [&](StringView rest) { return !U16_IS_TRAIL(rest[0]) && unorm2_hasBoundaryBefore(composer, *rest.codePoints().begin()); };
  struct Stretch { u32 from, count, length; };
  auto write = [&](Stretch x, char16_t* out) { return unorm2_normalize(normalizer, view_of(s).substring(x.from, x.count).upconvertedCharacters().get(), x.count, out, x.length, &(error = U_ZERO_ERROR)); };
  WTF::Vector<Stretch> stretches;
  u64 length = 0;
  for (u32 from = 0, to; from < LEN(s); from = to) {
    for (to = std::min<u32>(from + (1 << 14), LEN(s)); to < LEN(s) && !can_start(view_of(s).substring(to));) to++;
    Stretch next { from, to - from, 0 };
    length += next.length = write(next, nullptr), stretches.append(next);
    if (error != U_BUFFER_OVERFLOW_ERROR || length > INT32_MAX) return 0;
  }
  if (!str_fits(length, WIDE)) return EMPTY;
  P whole = str_new(length, WIDE);
  for (auto* out = (char16_t*)DATA(whole); Stretch next : stretches)
    if (out += write(next, out); U_FAILURE(error)) return 0;
  return keep(P_V(s)), whole;
}
static P str_normalize(P s, u64 form) {
  // ASCII, dashes, quotes and boxes are the same in every form.
  u16 others = !IS_WIDE(s);
  for (u16 c : std::span((u16*)CHARS(s), IS_WIDE(s) * LEN(s))) others |= (c >= 0xa0) & ((u16)(c - 0x2012) > 4) & ((u16)(c - 0x2018) > 11) & ((u16)(c - 0x2500) >= 0x300);
  if (!others) return s;
  if (LEN(s) > MAX_LENGTH) return 0;
  UErrorCode error = U_ZERO_ERROR;
  auto* normalizer = std::array { unorm2_getNFCInstance, unorm2_getNFDInstance, unorm2_getNFKCInstance, unorm2_getNFKDInstance }[form & 3](&error);
  if (U_SUCCESS(error) && LEN(s) > HUGE_TEXT) return normalize_in_pieces(normalizer, form, s);
  WTF::Vector<char16_t, 64> out;
  // Without enough room, it does the work twice.
  out.reserveCapacity(std::min<u64>(LEN(s) + LEN(s) / 2, HUGE_TEXT));
  if (U_FAILURE(error) || U_FAILURE(callBufferProducingFunction(unorm2_normalize, normalizer, view_of(s).upconvertedCharacters().get(), LEN(s), out))) return 0;
  return !str_fits(out.size(), WIDE) ? EMPTY : str_of(out.span());
}
static UErrorCode prepare_locales(void) {
#ifdef BUN_SYSTEM_ICU
  [[maybe_unused]] static B is_done = (Bun__ensureICUDefaultLocale(), true);
#endif
  return U_ZERO_ERROR;
}
// Without the name of a zone, a calendar of Bun's own ICU has no offsets.
static UCalendar* open_local_calendar(void) {
  WTF::Vector<char16_t, 32> zone;
  UErrorCode error = (prepare_locales(), callBufferProducingFunction(ucal_getHostTimeZone, zone));
  String primary = U_SUCCESS(error) ? JSC::toPrimaryIanaTimeZoneIdentifier(zone.span()) : emptyString();
  return ucal_open(StringView(primary).upconvertedCharacters(), primary.length(), "", UCAL_DEFAULT, &error);
}
// ICU may be given other data, with which a shortcut need not agree.
static i8 sign_of_usual_data;
static B has_usual_data(void) { return (sign_of_usual_data = sign_of_usual_data ?: getenv("ICU_DATA") ? -1 : 1) > 0; }
// Only native code can call setlocale(). As for WTF::defaultLanguage(), the first answer stays.
static i8 sign_of_usual_locale;
OUTLINE i8 look_at_locale(void) {
  std::string_view name = setlocale(LC_CTYPE, 0);
  name = name.substr(0, name.find_first_of(".@"));
  return sign_of_usual_locale = sign_of_usual_locale ?: name == "C" || name == "en_US" ? 1 : -1;
}
static B sys_has_usual_locale(void) { return LIKELY(sign_of_usual_locale > 0) || look_at_locale() > 0; }
// A Vector may not have room for their code units.
RARE i64 collate_long(UCollator* collator, StringView a, StringView b) {
  auto widened = [](StringView s) { return s.is8Bit() ? std::u16string(s.span8().begin(), s.span8().end()) : u""; };
  return ucol_strcoll(collator, a.is8Bit() ? widened(a).data() : a.span16().data(), a.length(), b.is8Bit() ? widened(b).data() : b.span16().data(), b.length());
}
// In English. The low bits of `options` are the sensitivity: variant, base, accent or case. The next is `numeric`.
static i64 str_collate(P a, P b, u64 options) {
  static UCollator* collators[8];
  flatten(a), flatten(b);
  B is_narrow = !(IS_WIDE(a) | IS_WIDE(b));
  u64 same = 0;
  if (is_narrow && !options && (LIKELY(sign_of_usual_data > 0) || has_usual_data())) {
    const Latin1Character *x = (Latin1Character*)DATA(a), *y = (Latin1Character*)DATA(b);
    u64 common = i64_min(LEN(a), LEN(b));
    while (same + 8 <= common && UNTYPED(u64, DATA(a) + same) == UNTYPED(u64, DATA(b) + same)) same += 8;
    while (same < common && x[same] == y[same]) same++;
    if (same == common || (x[same] | y[same]) < 128)
      if (auto order = JSC::compareASCIIWithUCADUCET(std::span(x + same, LEN(a) - same), std::span(y + same, LEN(b) - same))) return *order;
    // The weight of a middle dot depends on the letter in front of it.
    same -= !!same;
  }
  UErrorCode error = U_ZERO_ERROR;
  auto*& collator = collators[options & 7];
  if (UNLIKELY(!collator) && (prepare_locales(), collator = ucol_open("en-US", &error))) {
    ucol_setAttribute(collator, UCOL_STRENGTH, std::array { UCOL_TERTIARY, UCOL_PRIMARY, UCOL_SECONDARY, UCOL_PRIMARY }[options & 3], &error);
    ucol_setAttribute(collator, UCOL_CASE_FIRST, UCOL_OFF, &error);
    ucol_setAttribute(collator, UCOL_CASE_LEVEL, (options & 3) == 3 ? UCOL_ON : UCOL_OFF, &error);
    ucol_setAttribute(collator, UCOL_NUMERIC_COLLATION, options & 4 ? UCOL_ON : UCOL_OFF, &error);
    ucol_setAttribute(collator, UCOL_NORMALIZATION_MODE, UCOL_ON, &error);
  }
  if (!collator) return 2;
  if (IS_WIDE(a) && IS_WIDE(b)) return ucol_strcoll(collator, (char16_t*)DATA(a), LEN(a), (char16_t*)DATA(b), LEN(b));
  if (char16_t both[128 + 8]; LEN(a) + LEN(b) <= 128) return copy_wide(copy_wide((P)both, a), b), ucol_strcoll(collator, both + same, LEN(a) - same, both + LEN(a) + same, LEN(b) - same);
  if (is_narrow && simdutf::validate_ascii(DATA(a), LEN(a)) && simdutf::validate_ascii(DATA(b), LEN(b)))
    return ucol_strcollUTF8(collator, DATA(a), LEN(a), DATA(b), LEN(b), &error);
  if (UNLIKELY(std::max(LEN(a), LEN(b)) > MAX_LENGTH)) return collate_long(collator, view_of(a), view_of(b));
  return ucol_strcoll(collator, view_of(a).upconvertedCharacters(), LEN(a), view_of(b).upconvertedCharacters(), LEN(b));
}
static UBreakIterator* graphemes_in(P wide, u64 from) {
  UErrorCode error = prepare_locales();
  static UBreakIterator* iterator = ubrk_open(UBRK_CHARACTER, "en-US", 0, 0, &error);
  return iterator && (ubrk_setText(iterator, (char16_t*)CHARS(wide) + from, LEN(wide) - from, &error), U_SUCCESS(error)) ? iterator : 0;
}
// Of Latin-1, only CR LF is more than one code unit.
INLINE B splits_line_end(P narrow, u64 at) { return at && at < LEN(narrow) && CHARS(narrow)[at] == '\n' && DATA(narrow)[at - 1] == '\r'; }
// A character for each of those of the graphemes from one that starts at `from`, which is not NUL where one ends. There are at least `count`, if the text has so many.
static P str_graphemes(P s, u64 from, u64 count) {
  if (from >= LEN(s) || !count) return EMPTY;
  count = std::min<u64>(count, LEN(s) - from);
  if (!IS_WIDE(s)) {
    P ends = str_new(count += splits_line_end(s, from + count), 0);
    memset(DATA(ends), 1, count);
    for (P start = CHARS(s) + from, at = start; (at = (P)memchr(at, '\r', start + count - 1 - at)); at++) DATA(ends)[at - start] = at[1] != '\n';
    return ends;
  }
  auto* iterator = graphemes_in(s, from);
  if (!iterator) return 0;
  if (from + count < LEN(s)) count = ubrk_following(iterator, count - 1), ubrk_first(iterator);
  P ends = str_new(count, 0);
  memset(DATA(ends), 0, count);
  for (u32 end; (end = ubrk_next(iterator)) < count;) DATA(ends)[end - 1] = 1;
  return DATA(ends)[count - 1] = 1, ends;
}
static i64 str_grapheme_start(P s, u64 at) {
  if (at >= LEN(s)) return LEN(s);
  if (!IS_WIDE(s)) return at - splits_line_end(s, at);
  auto* iterator = graphemes_in(s, 0);
  return iterator ? (ubrk_following(iterator, at), i64_max(ubrk_previous(iterator), 0)) : at;
}
// As in the text of a date.
static P sys_zone_name(f64 time) {
  UErrorCode error = prepare_locales();
  static UCalendar* calendar = open_local_calendar();
  static NeverDestroyed<String> names[2];
  if (!calendar || !sys_has_usual_locale()) return 0;
  ucal_setMillis(calendar, time, &error);
  B is_summer = ucal_get(calendar, UCAL_DST_OFFSET, &error);
  WTF::Vector<char16_t, 64> name;
  if (!names[is_summer].get() && U_SUCCESS(callBufferProducingFunction(ucal_getTimeZoneDisplayName, calendar, is_summer ? UCAL_DST : UCAL_STANDARD, "en-US", name)))
    names[is_summer].get() = StringImpl::create8BitIfPossible(name.span());
  return U_FAILURE(error) || !names[is_summer].get() ? 0 : str_of(names[is_summer].get());
}

// URLs. The static object has the text, and this has the URL that was last used.

static StringImpl* last_url;
INLINE P last_href(void) {
  StringView text = *last_url;
  return LIKELY(text.is8Bit()) ? str_of_kept(*last_url) : str_narrowed(text.span16().data(), text.length());
}
static void forget_url(void) {
  String other = "a:"_s;
  last_url = Bun__StaticTier__parseURL(other.impl(), other.impl()), Bun__StaticTier__partOfURL(0);
}
// Passes on the result. The parser would keep a long URL until the next one has been parsed.
INLINE P done_with_url(P result, u64 length_of_base = 0) {
  if (is_much((last_url ? last_url->length() : 0) + length_of_base)) forget_url();
  return result;
}
// Most URLs of the web are spelled as the parser would write them, but for the slash of an empty path. Null if that is not certain.
static P url_as_given(P s) {
  static constexpr auto set_of = [](std::string_view marks, B has_capitals) {
    std::array<char, 48> set {};
    for (int c = 0; c < 128; c++) set[c & 15] |= (isASCIIUpper((char)c) ? has_capitals : isASCIIAlphanumeric((char)c) || marks.contains(c)) << (c >> 4), set[32 + (c & 15)] = 1 << (c & 7);
    return set;
  };
  static constexpr auto of_label = set_of("-", false), of_path = set_of("-_~!$&()*+,;=:@/?#", true);
  std::string_view text(CHARS(s), LEN(s));
  u64 at = IS_WIDE(s) ? 0 : text.starts_with("https://") ? 8 : text.starts_with("http://") ? 7 : 0, usual_port = at == 8 ? 443 : 80, labels = 0, octets = 0, start;
  if (!at) return 0;
  auto eats = [&](char c) { return at < text.size() && text[at] == c && ++at; };
  auto read = [&] { return start = at, at = re_skip((P)of_label.data(), DATA(s), at, text.size()), at > start && at < 200; };
  // Of what was read, if it is in decimal with no zero in front.
  auto number = [&] {
    u32 value = 0;
    for (u64 n = start; n < at && value < 65536; n++) value = isASCIIDigit(text[n]) && (n == start || value) ? 10 * value + text[n] - '0' : ~0u;
    return value;
  };
  do {
    if (!read() || text.substr(start).starts_with("xn--")) return 0;
    labels++, octets += number() < 256;
  } while (eats('.'));
  if (isASCIIDigit(text[start]) && (labels != 4 || octets != 4)) return 0;
  if (eats(':') && (!read() || number() > 65535 || number() == usual_port)) return 0;
  if (at == text.size()) return str_add(s, str_unit('/'));
  if (!eats('/')) return 0;
  // A name that begins with one of these may be a dot or two.
  while ((at = re_skip((P)of_path.data(), DATA(s), at, text.size())) < text.size())
    if (text[at - 1] == '/' || !(eats('.') || eats('%'))) return 0;
  return s;
}
// The parser's buffer grows many times. If memory is short, malloc gives back each former one at once.
struct EagerPurging {
  static constexpr int PURGE_DELAY = 15;
  long delay = 0;
  EagerPurging(u64 length) { if (UNLIKELY(length > HUGE_TEXT)) begin(9 * length); }
  NEVER_INLINE void begin(u64 most) {
    // Under a limit, it also needs the addresses of this heap's free pages. To grow a buffer takes those of both.
    if (lean.is_on) makes_room_beside_heap(3 * most);
    if (is_much(most)) consider_scavenger(true), delay = mi_option_get(PURGE_DELAY), mi_option_set(PURGE_DELAY, 0);
  }
  ~EagerPurging() { if (UNLIKELY(delay)) mi_option_set(PURGE_DELAY, delay); }
};
RARE void run_parser(size_t length, const std::function<void()>& parse) {
  EagerPurging eagerly(length);
  parse();
}
// Such a text is neither copied for the parser, nor left to it.
INLINE B is_huge_url(u64 length) { return UNLIKELY(length > (STRESSING && stress.seed % 2 ? 16 : HUGE_TEXT)); }
// The parser may keep it, so "forget_url" has to follow if it is lent.
INLINE String text_for_parser(P s, B lends) { return lends ? view_of(s).toStringWithoutCopying() : text_of(s); }
// What the parser has made of "text", which it has got as "given", and of "more_units". It forgets all that. Empty if there is no room.
RARE P take_from_parser(StringImpl* result, P text, const String& given, u64 more_units = 0) {
  String made = result;
  forget_url();
  B is_same = made.impl() == given.impl();
  // A piece would keep what it was cut from.
  if (is_same && made.is8Bit() && (!(EXTRA(text) & VIEW) || LEN(R_P(OWNER(text))) <= LEN(text) + LEN(text) / 16ul)) return text;
  // That may collect, and move the characters of the text.
  if (!str_fits(made.length(), 0)) return EMPTY;
  if (made.is8Bit() && is_same) return str_of(view_of(text));
  // With shared pages, a program that parses one long URL after another needs a higher limit. They only pay if escapes have multiplied the length.
  B may_share = made.length() > 2 * (LEN(text) + more_units) && is_last_owner(made);
  if (made.is8Bit()) return (may_share ? str_without_copy(*made.impl()) : nullptr) ?: str_of_spent(WTF::move(made));
  return str_narrowed((is_same ? view_of(text) : StringView(made)).span16().data(), made.length());
}
// It cannot fail, so garbage has to go first.
INLINE void make_room_for_parser(u64 length) { if (UNLIKELY(length > HUGE_TEXT) && lean.is_on) make_room_for_engine(4 * length); }
static P url_parse_fully(P text, P base, B has_base) {
  // For a text that needs escapes, the parser takes many times the memory.
  if (UNLIKELY(LEN(text) > HUGE_TEXT) && !view_of(text).containsOnlyASCII()) expect_memory(24ul * LEN(text));
  make_room_for_parser(LEN(text));
  EagerPurging eagerly(LEN(text));
  String given = text_for_parser(text, is_huge_url(LEN(text)));
  StringImpl* url = Bun__StaticTier__parseURL(given.impl(), has_base ? text_of(base).impl() : 0);
  // No URL is empty, so that stands for one without room.
  P href = !url ? 0 : is_huge_url(LEN(text)) ? take_from_parser(url, text, given) : str_fits((last_url = url)->length(), 0) ? last_href() : EMPTY;
  return keep(P_V(text)), href;
}
static P url_parse(P text, P base, B has_base) { return (has_base ? 0 : url_as_given(text)) ?: done_with_url(url_parse_fully(text, base, has_base), LEN(base)); }
// Cuts a part out of the text, which the parser has written. Null for an origin that is not in it.
static P url_cut(P href, u64 part) {
  enum { PROTOCOL, USERNAME, PASSWORD, HOST, HOSTNAME, PORT, PATHNAME, HASH, SEARCH };
  std::string_view text(CHARS(href), LEN(href));
  auto find = [&](char c, u64 from, u64 to) {
    for (; from < to; from += 16) if (u64 hits = hits_of(CHUNK(text.data() + from) == (u8)c)) return std::min(from + first_of(hits), to);
    return to;
  };
  u64 end = text.size();
  if (part == HASH || part == SEARCH) {
    u64 hash = find('#', 0, end), from = part == HASH ? hash : find('?', 0, end = hash);
    return end - from > 1 ? str_slice(href, from, end) : EMPTY;
  }
  u64 scheme = std::min(find(':', 0, end) + 1, end);
  if (part == PROTOCOL) return str_slice(href, 0, scheme);
  B has_host = text.substr(scheme).starts_with("//");
  u64 user = scheme + 2 * has_host, path = user;
  if (has_host) path = find('#', user, find('?', user, find('/', user, end)));
  else if (part != PATHNAME && part <= SEARCH) return EMPTY;
  if (part == PATHNAME) return str_slice(href, path + (!has_host && text.substr(path).starts_with("/.") ? 2 : 0), find('#', path, find('?', path, end)));
  u64 at = find('@', user, path), host = at < path ? at + 1 : user;
  if (part == HOST) return str_slice(href, host, path);
  if (part < HOST) return at == path ? EMPTY : part == USERNAME ? str_slice(href, user, find(':', user, at)) : str_slice(href, find(':', user, at) + 1, at);
  if (part > SEARCH) {
    auto name = text.substr(0, scheme);
    if (name == "https:" || name == "http:" || name == "wss:" || name == "ws:" || name == "ftp:") {
      if (at == path) return str_slice(href, 0, path);
      P origin = str_new(user + path - host, 0);
      return memcpy(DATA(origin), DATA(href), user), memcpy(DATA(origin) + user, DATA(href) + host, path - host), origin;
    }
    return name == "blob:" || name.starts_with("ftp") ? 0 : str_ascii("null");
  }
  u64 colon = find(':', host < path && text[host] == '[' ? find(']', host, path) : host, path);
  return part == HOSTNAME ? str_slice(href, host, colon) : str_slice(href, colon + 1, path);
}
// Reads a part, as listed in url.js. Or changes it, and returns the new URL.
static P url_part(P href, u64 part, B changes, P given) {
  if (!changes && !IS_WIDE(href))
    if (P cut = url_cut(href, part)) return cut;
  if (changes) flatten(given), make_room_for_parser(LEN(given) + LEN(href));
  B is_parsed = last_url && StringView(*last_url) == view_of(href);
  u64 new_units = LEN(given) + (is_parsed ? 0 : LEN(href));
  // The next change then has to parse it again.
  B lends = is_huge_url(new_units) && is_much_memory(new_units);
  EagerPurging eagerly(new_units);
  String whole = is_parsed ? String() : text_for_parser(href, lends);
  if (!is_parsed && !(last_url = Bun__StaticTier__parseURL(whole.impl(), 0))) die("unsupported: a URL that does not parse again");
  StringImpl* result = changes ? Bun__StaticTier__changeURL(part, text_for_parser(given, lends).impl()) : Bun__StaticTier__partOfURL(part);
  if (keep(P_V(given)); !result) die("out of memory");
  if (lends) {
    u64 length = result->length();
    P taken = take_from_parser(result, href, whole, LEN(given));
    if (keep(P_V(href)); LEN(taken) != length) die("out of memory");
    return taken;
  }
  if (!changes) return done_with_url(str_of(*result));
  last_url = result;
  return done_with_url(last_href());
}
