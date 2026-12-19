#!/usr/bin/env python3
# check-indirect-branch-targets.py <binary>
#
# For a lane with BRANCH_PROTECTION (.github/scripts/lanes.mjs). It reads a finished ARM64 binary that has its symbols and was linked with Source/JavaScriptCore/shell/BTI.ld.
#
# Between jsc_bti_text_begin and jsc_bti_text_end an indirect branch must arrive at BTI, PACIASP or PACIBSP. So every address there that the binary keeps in data, exports or
# makes in a register has to hold one. The compiler sees to that for what it generates, and offlineasm for LLInt: what fails here is inline assembly, or a part of the build that has lost
# the flag. Whether the BTI is of the kind that the branch needs is not checked: the tests do that, on a processor that has the feature.
import bisect
import struct
import subprocess
import sys

binary = sys.argv[1]
with open(binary, 'rb') as file:
    contents = file.read()

valid_targets = {0xd503245f, 0xd503249f, 0xd50324df, 0xd503233f, 0xd503237f}  # bti c, bti j, bti jc, paciasp, pacibsp
SHT_RELA, SHT_DYNSYM, SHT_RELR = 4, 11, 19
SHF_ALLOC = 2
R_AARCH64_RELATIVE = 1027

symbols = []
for line in subprocess.run(['llvm-nm', '--numeric-sort', '--defined-only', binary], check=True, capture_output=True, text=True, errors='replace').stdout.splitlines():
    address, kind, name = line.split(' ', 2)
    if kind in 'tTwWaA' and not name.startswith('$'):
        symbols.append((int(address, 16), name))
addresses = [address for address, _ in symbols]
address_of = {name: address for address, name in symbols}
if 'jsc_bti_text_begin' not in address_of or 'jsc_bti_text_end' not in address_of:
    sys.exit(f'error: {binary} was not linked with BTI.ld')
start, end = address_of['jsc_bti_text_begin'], address_of['jsc_bti_text_end']

section_table, = struct.unpack_from('<Q', contents, 40)
section_count, = struct.unpack_from('<H', contents, 60)
sections = [struct.unpack_from('<4xIQQQQ', contents, section_table + 64 * index) for index in range(section_count)]
if any(kind == SHT_RELR for kind, *_ in sections):
    sys.exit('error: packed relocations are not read')
offset, size = next((offset, size) for _, flags, address, offset, size in sections if flags & SHF_ALLOC and address == start and size)
code = struct.unpack_from(f'<{size // 4}I', contents, offset)

taken = {}


def note_address_taken(address, how):
    # No instruction lies at the others: they come of data in the code that reads like an ADR.
    if not address % 4 and start <= address < start + size:
        taken.setdefault(address, how)


def describe(address):
    symbol, name = symbols[bisect.bisect_right(addresses, address) - 1]
    return f'{name}+{address - symbol:#x}'


for kind, flags, _, offset, length in sections:
    if kind == SHT_RELA and flags & SHF_ALLOC:
        for _, info, addend in struct.iter_unpack('<QQq', contents[offset:offset + length]):
            if info & 0xffffffff == R_AARCH64_RELATIVE:
                note_address_taken(addend, 'kept in data')
    elif kind == SHT_DYNSYM:
        for _, _, _, section, value, _ in struct.iter_unpack('<IBBHQQ', contents[offset:offset + length]):
            if section:
                note_address_taken(value, 'exported')

for index, word in enumerate(code):
    if word & 0x1f000000 != 0x10000000:
        continue
    pc = start + 4 * index
    distance = (word >> 29 & 3) | (word >> 5 & 0x7ffff) << 2
    distance -= (distance & 1 << 20) << 1
    if not word >> 31:
        # ADR. Its own address is what WTF's currentPC() and the like ask for.
        if distance:
            note_address_taken(pc + distance, pc)
        continue
    page = (pc & ~0xfff) + (distance << 12)
    if not start - 0x1000 < page < start + size:
        continue
    # ADRP, and the ADD of the place in the page, which the scheduler may have moved away from it.
    add = next((later for later in code[index + 1:index + 12] if later & 0xffc003e0 == 0x91000000 | (word & 31) << 5), None)
    if add is not None:
        note_address_taken(page + (add >> 10 & 0xfff), pc)

invalid = [address for address in sorted(taken) if code[(address - start) // 4] not in valid_targets]
# What asks whether an address lies in a range of code names the ends of the range.
invalid = [address for address in invalid if address not in (start, address_of.get('jsc_llint_begin'), address_of.get('jsc_llint_end'))]

errors = []
if start + size > end:
    errors.append('.text does not end in front of jsc_bti_text_end')
if not taken:
    errors.append('no address of code is taken: is this an ARM64 binary?')
if invalid:
    errors.append(f'{len(invalid)} addresses are taken and are not valid targets:\n' + '\n'.join(
        f'    {describe(address)}, {taken[address] if isinstance(taken[address], str) else "made in " + describe(taken[address])}' for address in invalid[:200]))
print(f'{len(taken)} addresses of code are taken. {len(taken) - len(invalid)} are valid targets or end a range.')
for error in errors:
    print(f'error: {error}')
sys.exit(1 if errors else 0)
