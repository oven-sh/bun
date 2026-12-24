// clang-format off
// A site is one instruction that takes a word of references.h for its address, or the reverse. That is right until the heap passes 4 GB.
// Then each becomes a jump to a stub that knows all forms. A stub may change the flags. See "The upper heap" in DESIGN.md.

// From the word of the data.
constexpr i32 TO_HEADER = -8;
constexpr u32 FIRST_UPPER_WORD = (UPPER + UPPER_BIAS) / 8, END_OF_UPPER_WORDS = (UPPER_END + UPPER_BIAS) / 8;
constexpr u64 MAX_STUB = 192;

// It only reads the instructions that references.h and the back end make sites of.
class X64Stub {
  enum : u32 { STORE = 0x89, LOAD = 0x8b, LEA = 0x8d, NOP = 0x0f1f, TEST_BYTE = 0xf6, TEST_BIT = 0x0fba, WITH_NUMBER = 0x81, WIDE = 8 };
  enum : u32 { ADD, OR, SBB = 3, AND, SUB, XOR, CMP };
  enum : u32 { BELOW = 0x72, NOT_BELOW, ZERO, NOT_ZERO, ALWAYS = 0xeb };
  u8* at;
  u32 rex, opcode, modes, sib, value, spare = 0, pushed = 0;
  i32 offset;
  B has_red_zone;

  void bytes(auto... all) { ((*at++ = (u8)all), ...); }
  void number(u32 n) { memcpy(at, &n, 4), at += 4; }
  void memory(u32 op, u32 r, i32 distance = 0, u32 wide = 0) {
    B is_in_frame = (sib & 7) == 4 && !(rex & 1);
    bytes((rex & ~4) | wide | r >> 3 << 2, op, (modes < 64 ? 0 : 128) | (r & 7) << 3 | 4, sib), number(offset + distance + (is_in_frame ? pushed : 0));
  }
  // "r" may be the rest of the opcode.
  void registers(u32 op, u32 to, u32 r, u32 wide = 0) {
    if (bytes(0x40 | wide | r >> 3 << 2 | to >> 3); op > 255) bytes(op >> 8);
    bytes(op, 0xc0 | (r & 7) << 3 | (to & 7));
  }
  void apply(u32 op, u32 r, u32 n, u32 wide = 0) { registers(WITH_NUMBER, r, op, wide), number(n); }
  void test(u32 bits) { registers(TEST_BYTE, value, 0), bytes(bits); }
  void shift(u32 r, i32 left) { registers(0xc1, r, left > 0 ? 4 : 5, WIDE), bytes(abs(left)); }
  void copy(i32 left) { if (registers(STORE, spare, value, WIDE); left) shift(spare, left); }
  void trap_unless(u32 jump) { bytes(jump, 2, 0x0f, 0x0b); }
  u8* skip(u32 jump) { return bytes(jump, 0), at; }
  void land(u8* from) { if (from) from[-1] = at - from; }
  u8* otherwise(u8* from) {
    u8* done = skip(ALWAYS);
    return land(from), done;
  }
  // These keep the flags.
  void move_stack(i32 by) { if (has_red_zone) bytes(0x48, LEA, 0xa4, 0x24), number(by), pushed -= by; }
  void push(void) { move_stack(-128), bytes(0x50 + spare), pushed += 8; }
  void pop(void) { bytes(0x58 + spare), pushed -= 8, move_stack(128); }

  void widen(WordForm form) {
    u8* lower = (test(2), skip(ZERO));
    u8* odd = form == KEY_WORD ? (test(1), skip(NOT_ZERO)) : nullptr;
    u8* below = (apply(CMP, value, FIRST_UPPER_WORD), skip(BELOW));
    u8* above = (apply(CMP, value, END_OF_UPPER_WORDS), skip(NOT_BELOW));
    apply(SUB, value, UPPER_BIAS / 8 - 1), apply(AND, value, -2), shift(value, 3);
    for (u8* from : { lower, odd, below, above }) land(from);
  }
  void narrow(u32 r, WordForm form) {
    if (test(15), trap_unless(ZERO); form == KEY_WORD) apply(AND, r, -32, WIDE);
    shift(r, -3), registers(TEST_BIT, r, 4), bytes(1), apply(SBB, r, -u32(UPPER_BIAS / 8));
  }
  void narrow_if_upper(WordForm form) {
    static_assert(UPPER_END < UPPER || UPPER_END % UPPER == 0);
    u8* other = (push(), copy(-32), apply(SUB, spare, 1), apply(CMP, spare, u32(UPPER_END / UPPER - 1)), pop(), skip(NOT_BELOW));
    narrow(value, form), land(other);
  }
  void store(WordForm form) {
    u8* lower = (push(), copy(-32), registers(STORE, spare, value, WIDE), skip(ZERO));
    if (form == DATA_WORD) shift(spare, STRUCT_SHIFT), memory(8 * XOR + 3, spare, TO_HEADER), apply(AND, spare, DATA_IN_HEADER), memory(8 * XOR + 1, spare, TO_HEADER), copy(-DATA_BITS);
    else if (form == CELL_WORD) narrow(spare, form);
    else {
      u8* inside = (test(31), skip(NOT_ZERO));
      u8* done = (narrow(spare, form), otherwise(inside));
      // The third one negates.
      memory(LEA, spare, -1, WIDE), registers(8 * SUB + 1, spare, value, WIDE), registers(0xf7, spare, 3, WIDE);
      apply(CMP, spare, MAX_SMALL, WIDE), trap_unless(BELOW), land(done);
    }
    land(lower), memory(STORE, spare), pop();
  }
  void load(WordForm form) {
    u8* done = nullptr;
    if (form == DATA_WORD) {
      u8* lower = (memory(WITH_NUMBER, CMP), number(LEAST_DATA), skip(NOT_BELOW));
      u8* none = (push(), memory(LOAD, spare, TO_HEADER), memory(LOAD, value), shift(value, DATA_BITS), skip(ZERO));
      apply(AND, spare, DATA_IN_HEADER), shift(spare, -STRUCT_SHIFT), registers(8 * OR + 1, value, spare, WIDE), land(none), pop(), done = otherwise(lower);
    } else if (form == SLOTS_WORD) {
      u8* even = (memory(TEST_BYTE, 0), bytes(1), skip(ZERO));
      push(), memory(LEA, spare, -1, WIDE), memory(LOAD, value), registers(8 * ADD + 1, value, spare, WIDE), pop(), done = otherwise(even);
    }
    if (memory(LOAD, value); form != DATA_WORD) widen(form);
    land(done);
  }

public:
  // Of the site, or 0 if there is none.
  u32 size = 0;
  static constexpr u64 REACH = 1ul << 31;
  X64Stub(const u8* site) : has_red_zone((u64)site < CODE) {
    const u8* p = site;
    rex = *p >> 4 == 4 ? *p++ : 0x40;
    if ((opcode = *p++) == 0x0f) opcode = opcode << 8 | *p++;
    if (opcode != LOAD && opcode != STORE && opcode != NOP) return;
    modes = *p++, sib = (modes & 7) == 4 ? *p++ : 0x20 | (modes & 7);
    if (modes >> 6 == 1) offset = (i8)*p++;
    else memcpy(&offset, p, 4), p += 4;
    // What counts from the instruction becomes absolute.
    if ((modes & 0xc7) == 5) offset += (u64)p;
    value = opcode == NOP ? (rex & 2) << 2 | (sib >> 3 & 7) : (rex & 4) << 1 | (modes >> 3 & 7);
    while (spare == value || spare == (sib & 7) || spare == (sib >> 3 & 7)) spare++;
    size = p - site;
  }
  // Both return the end.
  u8* write(u8* to, WordForm form) { return at = to, opcode == LOAD ? load(form) : opcode == STORE ? store(form) : offset < 0 ? narrow_if_upper(form) : widen(form), at; }
  u8* jump(u8* to, i64 distance) { return at = to, bytes(0xe9), number(distance - 5), at; }
};

// The runtime's sites include moves. It keeps the flags.
class ARM64Stub {
  enum : u32 { ADD = 0x8b000000, SUB = 0xcb000000, ADD_NUMBER = 0x91000000, SUB_NUMBER = 0xd1000000, BFM = 0xb3400000, UBFM = 0xd3400000, LOAD = 0xb8400000, STORE = 0xb8000000 };
  enum : u32 { IS_ZERO = 0xb4000000, NOT_ZERO = 0xb5000000, LACKS_BIT = 0x36000000, HAS_BIT = 0x37000000, ALWAYS = 0x5400000e, TRAP = 0xd4200000, PUSH = 0xa9bf03e0, POP = 0xa8c103e0 };
  u32 *at, site, value = site & 31, base = site >> 5 & 31, index = site >> 16 & 31, place = free_from(0), spare = free_from(place + 1);

  u32 free_from(u32 r) { return r == value || r == base || r == index ? free_from(r + 1) : r; }
  void op(u32 bits, u32 to = 0, u32 a = 0, u32 b = 0, u32 n = 0) { *at++ = bits | b << 16 | n << 10 | a << 5 | to; }
  void memory(u32 bits, i32 offset = 0) { op(bits | (offset & 511) << 12, spare, place); }
  void shift(u32 to, u32 r, i32 left) { op(UBFM, to, r, -left & 63, left > 0 ? 63 - left : 63); }
  void set_spare(u32 n) { op(0x52800000, spare, n & 0xffff), op(0x72a00000, spare, n >> 16); }
  u32* skip(u32 jump) { return op(jump), at - 1; }
  u32* skip_without(u32 bit) { return skip(LACKS_BIT | bit << 19 | value); }
  void land(u32* from) { if (from) *from |= (at - from) << 5; }
  u32* otherwise(u32* from) {
    u32* done = skip(ALWAYS);
    return land(from), done;
  }

  B is_move(void) { return (site & 0x7fe0ffe0) == 0x2a0003e0; }
  u32* skip_by_sign(u32 jump) { return skip(jump | 1u << 31 | 31 << 19 | spare); }
  // Into "spare".
  void narrow(WordForm form) {
    u32* aligned = (shift(spare, value, 60), skip(IS_ZERO | spare));
    // The addition shifts to the right.
    op(TRAP), land(aligned), set_spare(UPPER_BIAS / 8), op(ADD | 1 << 22, spare, spare, value, 3);
    u32* even = skip_without(4);
    op(SUB_NUMBER, spare, spare, 0, form == KEY_WORD ? 2 : 1), land(even);
  }
  void narrow_if_upper(WordForm form) {
    u32 *lower = (op(site), shift(spare, value, -32), skip(IS_ZERO | spare)), *other = (op(SUB_NUMBER, spare, spare, 0, UPPER_END / UPPER), skip_by_sign(LACKS_BIT));
    narrow(form), shift(value, spare, 0), land(lower), land(other);
  }
  void store(WordForm form) {
    u32* lower = (shift(spare, value, -32), skip(IS_ZERO | spare));
    if (form == DATA_WORD) memory(LOAD, TO_HEADER), op(BFM, spare, value, 64 - STRUCT_SHIFT, DATA_BITS - 1), memory(STORE, TO_HEADER), shift(spare, value, -DATA_BITS);
    else if (form == CELL_WORD) narrow(form);
    else {
      u32* inside = (shift(spare, value, 59), skip(NOT_ZERO | spare));
      u32* done = (narrow(form), otherwise(inside));
      op(SUB, spare, value, place), op(ADD_NUMBER, spare, spare, 0, 1), land(done);
    }
    u32* done = (memory(STORE), otherwise(lower));
    op(site), land(done);
  }
  void load(WordForm form) {
    u32* done = nullptr;
    if (op(site); form == DATA_WORD) {
      u32 *lower = (shift(spare, value, -std::countr_zero(LEAST_DATA)), skip(NOT_ZERO | spare)), *none = skip(IS_ZERO | value);
      return shift(value, value, DATA_BITS), memory(LOAD, TO_HEADER), op(BFM, value, spare, STRUCT_SHIFT, STRUCT_SHIFT + DATA_BITS - 1), land(lower), land(none);
    }
    if (form == SLOTS_WORD) {
      u32* even = skip_without(0);
      op(ADD, value, value, place), op(SUB_NUMBER, value, value, 0, 1), done = otherwise(even);
    }
    u32* lower = skip_without(1);
    u32* odd = form == KEY_WORD ? skip(HAS_BIT | value) : nullptr;
    u32* below = (set_spare(FIRST_UPPER_WORD), op(SUB, spare, value, spare), skip_by_sign(HAS_BIT));
    u32* above = is_move() ? (set_spare(END_OF_UPPER_WORDS), op(SUB, spare, value, spare), skip_by_sign(LACKS_BIT)) : nullptr;
    set_spare(UPPER_BIAS / 8 - 1), op(SUB, value, value, spare), shift(value, value, -1), shift(value, value, 4);
    for (u32* from : { lower, odd, below, above, done }) land(from);
  }

public:
  u32 size = is_move() || site >> 25 == STORE >> 25 ? 4 : 0;
  static constexpr u64 REACH = 1 << 27;
  ARM64Stub(const u8* site) : site(*(const u32*)site) {}
  u8* write(u8* to, WordForm form) {
    at = (u32*)to, op(PUSH, place, 0, 0, spare);
    if (is_move()) return site >> 31 ? narrow_if_upper(form) : load(form), op(POP, place, 0, 0, spare), (u8*)at;
    if (u32 offset = site >> 8 & 0x3ffc; site & 1 << 24) op(ADD_NUMBER, place, base, 0, offset & 4095), op(ADD_NUMBER | 1 << 22, place, place, 0, offset >> 12);
    else op(ADD, place, base, index, site >> 11 & 2);
    site & 1 << 22 ? load(form) : store(form);
    return op(POP, place, 0, 0, spare), (u8*)at;
  }
  // The same where there is little room. Equal sites call one routine, which is behind the first call. "shared" has the positions of those.
  u8* write_call(u8* to, WordForm form, u32 position, auto& shared) {
    constexpr u32 LINK = 30, SAVE = 0xf81f0ffe, CALL = 0x94000000, RESTORE = 0xf84107fe, RETURN = 0xd65f03c0;
    if (value == LINK || base == LINK || index == LINK) return write(to, form);
    auto routine = shared.add((u64)site << 2 | form, position + 16);
    at = (u32*)to, op(SAVE), op(CALL | ((routine.iterator->value - position - 4) / 4 & 0x3ffffff)), op(RESTORE);
    if (u32* past = routine.isNewEntry ? skip(ALWAYS) : nullptr) write((u8*)at, form), op(RETURN), land(past);
    return (u8*)at;
  }
  u8* jump(u8* to, i64 distance) { return at = (u32*)to, op(0x14000000 | (distance / 4 & 0x3ffffff)), (u8*)at; }
};

// Patching

#if CPU(X86_64)
typedef X64Stub Stub;
#else
typedef ARM64Stub Stub;
#endif
#if RUNTIME_HAS_SITES
extern "C" const u32 __start_static_tier_sites[], __stop_static_tier_sites[];
static std::span<const u32> sites_of_runtime(void) { return { __start_static_tier_sites, __stop_static_tier_sites }; }
#else
static std::span<const u32> sites_of_runtime(void) { return {}; }
#endif
// On ARM64 the runtime's stubs have to be near it, so they come in front of the executable.
constexpr u64 NEARBY = 1 << 19, ROOM_NEARBY = RUNTIME_HAS_SITES && Stub::REACH < CODE ? (2 << 20) - NEARBY : 0;
extern "C" char __executable_start[];
// The other stubs follow the code. The average one takes half of this.
INLINE u64 room_for_stubs(void) { return MAX_STUB / 2 * (program.site_count + sites_of_runtime().size()) + SEGMENT; }
constexpr u64 LAST_END_OF_STUBS = CARDS - sizeof(Desk) - SEGMENT;
static u64 end_of_stubs(void) { return std::min(CODE + program.code_size + room_for_stubs(), LAST_END_OF_STUBS) & -SEGMENT; }
// Long code lacks the room there, or the reach. So it has some in front too, and new symbols go to the heap sooner.
static u64 end_of_symbols(void) {
  if (program.code_size + room_for_stubs() + SEGMENT < std::min(Stub::REACH, LAST_END_OF_STUBS - CODE)) return WIDE_UNITS;
  return WIDE_UNITS - (std::min(room_for_stubs() + 2 * SEGMENT, (WIDE_UNITS - IMAGE - program.data_size) / 4 * 3) & -SEGMENT);
}

// No code is changed in place. A copy takes the place of each stretch of pages in one step, so other threads may be running it.
class Patcher {
  struct Site { u32 address; WordForm form; };
  struct Stretch { u64 start, end; };
  WTF::Vector<Site> sites;
  WTF::Vector<Stretch> stretches;
  // The stubs in front of the executable, in front of the code, and behind it.
  struct Area { std::span<Site> sites; B calls; u64 start, size; } areas[3] {};
  u64 page = getpagesize(), size_of_copies = 0, size = 0;
  WTF::HashMap<u64, u32> routines;

  u8* write(auto& stub, u8* to, WordForm form, B calls, u32 position) {
    if constexpr (requires { stub.write_call(to, form, position, routines); }) if (calls) return stub.write_call(to, form, position, routines);
    return stub.write(to, form);
  }
  // An executable may be trimmed of a function, whose addresses then have nothing, or traps.
  static B is_present(u64 address) {
    for (auto& segment : std::span((const Elf64_Phdr*)getauxval(AT_PHDR), getauxval(AT_PHNUM)))
      if (segment.p_type == PT_LOAD && segment.p_flags & PF_X && address - segment.p_vaddr < segment.p_filesz) return Stub((u8*)address).size;
    return false;
  }
  B find_sites(void) {
    auto site_for = [](u32 entry, u32 start) { return Site { start + entry % (1 << FORM_SHIFT), WordForm(entry >> FORM_SHIFT) }; };
    if (!sites.tryReserveCapacity(sites_of_runtime().size() + program.site_count)) return false;
    for (u32 entry : sites_of_runtime()) if (Site site = site_for(entry, 0); is_present(site.address)) sites.append(site);
    for (u64 n = 0; n < program.site_count; n++) sites.append(site_for(UNTYPED(u32, notes + program.sites + 4 * n), CODE));
    std::ranges::sort(sites, {}, &Site::address);
    for (Site site : sites) {
      Stub stub((u8*)(u64)site.address);
      u64 start = site.address & -page, end = (site.address + stub.size + page - 1) & -page;
      // All of the generated code is there to be copied.
      if (stretches.isEmpty() || (start > stretches.last().end && stretches.last().start < CODE)) stretches.append({ start, start });
      size_of_copies += end - std::exchange(stretches.last().end, end);
    }
    return true;
  }
  B fit(Area& area, std::span<Site> own, B calls, u64 from, u64 to) {
    i64 length = 0, least = INT32_MAX, most = INT32_MIN;
    for (routines.clear(); Site site : own) {
      Stub stub((u8*)(u64)site.address);
      alignas(4) u8 trial[MAX_STUB];
      least = std::min(least, length - site.address);
      length += stub.jump(write(stub, trial, site.form, calls, length), 0) - trial;
      most = std::max(most, length - site.address);
    }
    length = (length + page - 1) & -page;
    i64 start = to < CODE ? to - length : from, reach = Stub::REACH - MAX_STUB;
    area = { own, calls, (u64)start, (u64)length };
    return own.empty() || (from + length <= to && start + least > -reach && start + most < reach);
  }
  B plan(u64 behind_symbols) {
    auto all = sites.mutableSpan(), nearby = all.first(ROOM_NEARBY ? all.size() - program.site_count : 0), rest = all.subspan(nearby.size());
    if (!fit(areas[0], nearby, true, NEARBY, std::min(NEARBY + ROOM_NEARBY, (u64)__executable_start))) return false;
    for (B calls : { false, true })
      for (u64 parts = 16, n = 0; n <= parts; n++) {
        // The stubs for that much of the code come in front.
        u64 count = n ? std::ranges::lower_bound(rest, CODE + program.code_size / parts * n, {}, &Site::address) - rest.begin() : 0;
        if (!fit(areas[2], rest.subspan(count), calls, CODE + program.code_size, end_of_stubs())) continue;
        if (!fit(areas[1], rest.first(count), calls, behind_symbols, WIDE_UNITS)) break;
        return size = size_of_copies + areas[0].size + areas[1].size + areas[2].size, true;
      }
    return false;
  }
  void fill(u8* copy) {
    u8* first = copy;
    for (auto [start, end] : stretches) memcpy(first, (P)start, end - start), first += end - start;
    for (Stretch* stretch = stretches.begin(); Area& area : areas) {
      u8* at = first;
      for (routines.clear(); Site site : area.sites) {
        for (; site.address >= stretch->end; stretch++) copy += stretch->end - stretch->start;
        Stub stub((u8*)(u64)site.address);
        stub.jump(copy + (site.address - stretch->start), area.start + (at - first) - site.address);
        at = write(stub, at, site.form, area.calls, at - first), at = stub.jump(at, site.address + stub.size - (area.start + (at - first)));
      }
      first += area.size;
    }
  }
  // The memory is shared, so that it outlasts MADV_DONTNEED like the file whose place it takes.
  u8* make_code(int fd) {
    u8* room = (u8*)mmap(0, size, PROT_READ | PROT_WRITE, MAP_SHARED | (fd < 0 ? MAP_ANONYMOUS : 0), fd, 0);
    if (room == MAP_FAILED) return nullptr;
    fill(room), __builtin___clear_cache((P)room, (P)room + size);
    if (fd < 0 ? !mprotect(room, size, PROT_READ | PROT_EXEC) : mmap(room, size, PROT_READ | PROT_EXEC, MAP_SHARED | MAP_FIXED, fd, 0) == room) return room;
    return munmap(room, size), nullptr;
  }
  // Where only files may be executed.
  u8* make_code_in_file(void) {
    rlimit most;
    int fd = getrlimit(RLIMIT_FSIZE, &most) || most.rlim_cur < size ? -1 : syscall(SYS_memfd_create, "code", MFD_CLOEXEC);
    if (fd < 0) return nullptr;
    u8* code = fallocate(fd, 0, 0, size) ? nullptr : make_code(fd);
    return close(fd), code;
  }
  // The same where no descriptor is free, or files may not be that long.
  u8* make_code_in_segment(void) {
    long id = syscall(SYS_shmget, IPC_PRIVATE, size, 0700);
    if (id < 0) return nullptr;
    u8* room = (u8*)syscall(SYS_shmat, id, nullptr, 0);
    if (syscall(SYS_shmctl, id, IPC_RMID, nullptr); room == MAP_FAILED) return nullptr;
    fill(room), __builtin___clear_cache((P)room, (P)room + size);
    return (u8*)syscall(SYS_shmat, id, room, SHM_RDONLY | SHM_EXEC | SHM_REMAP) == room ? room : (munmap(room, size), nullptr);
  }

public:
  // Without success, the program goes on below 4 GB, which patched sites are right for too.
  [[gnu::cold, gnu::noinline]] B run(u64 behind_symbols) {
    static std::optional<B> outcome;
    // This reads all of the generated code, and much of the runtime's.
    end_sparing(true);
    if (outcome || !find_sites()) return outcome == true;
    if (sites.isEmpty()) return true;
    if (!plan(behind_symbols)) return *(outcome = false);
    // Nothing is reserved in front of the executable, or by a lean process.
    static B has_place[3];
    for (u32 n = 0; n < (lean.is_on ? 3 : 1); n++) if (!(has_place[n] = has_place[n] || map_at(areas[n].start, areas[n].size, PROT_NONE))) return false;
    u8* code = make_code(-1) ?: make_code_in_file() ?: make_code_in_segment();
    if (!code) return false;
    auto move = [](u8* from, u64 to, u64 size) { return !size || mremap(from, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, (P)to) != MAP_FAILED; };
    B has_moved = true;
    for (u8* stubs = code + size_of_copies; Area& area : areas) has_moved = has_moved && move(stubs, area.start, area.size), stubs += area.size;
    for (auto [start, end] : stretches) has_moved = has_moved && move(code, start, end - start), code += end - start;
    return Natives::Threads::afterCodeWasReplaced(), *(outcome = has_moved);
  }
};
