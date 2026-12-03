use crate::G;
use crate::os::Region;
use crate::program::fail_with;
use crate::util::*;
use std::arch::asm;
use std::sync::atomic::{AtomicU64, Ordering::Release};

pub(crate) const G_DEFINED: u16 = 1;
pub(crate) const G_INIT: u16 = 2;
pub(crate) const G_WEAK: u16 = 4;
pub(crate) const G_FUNC: u16 = 8;
pub(crate) const G_LOCAL: u16 = 16;
pub(crate) const G_WANTED: u16 = 32;
pub(crate) const G_SOFT_BODY: u16 = 64;
pub(crate) const G_IMPORT: u16 = 128;
pub(crate) const G_OPTIMIZED: u16 = 256;
/// Holds addresses of labels.
pub(crate) const G_LABELS: u16 = 512;

#[derive(Copy, Clone)]
#[repr(C)]
pub(crate) struct GSym {
    pub(crate) name: *const u8,
    pub(crate) addr: u64,
    pub(crate) len: u16,
    pub(crate) fl: u16,
    pub(crate) size: u32,
    pub(crate) align: u32,
    pub(crate) slot: u32, // holds the address
    pub(crate) stub: u32, // jumps through the slot
    pub(crate) body: u32, // yet to be read
    pub(crate) fix: u32,  // the last of the displacements that wait for the address
    pub(crate) alias: u32,
    pub(crate) hash: u32,
}
const MB: u32 = 1 << 20;
pub(crate) const AREAS: [u32; 8] = [
    64,
    128 * MB,
    384 * MB,
    448 * MB,
    512 * MB,
    576 * MB,
    1000 * MB,
    1024 * MB,
];
pub(crate) const BYTES_OF_PROGRAM: usize = 1536 << 20;
/// The most that one node or statement turns into.
const MOST_BYTES_OF_CODE_PER_NODE: u64 = 256;
pub(crate) const LITERALS: usize = 0;
pub(crate) const DATA: usize = 1;
pub(crate) const STUBS: usize = 4;
pub(crate) const BSS: usize = 5;
pub(crate) const SLOTS: usize = 6;
pub(crate) const CODE: usize = 7;

pub(crate) struct Link {
    region: Region,
    pub(crate) base: *mut u8,
    pub(crate) top: [u32; 8],
    pub(crate) syms: UVec<GSym>,
    table: UVec<u32>,
    pub(crate) absolute: UVec<u32>,
    pub(crate) pending: UVec<[u32; 2]>,
    pub(crate) labels: UVec<[u32; 3]>,
    pub(crate) wanted: UVec<u32>,
    pub(crate) stubbed: UVec<u32>,
    thread_locals: Vec<[u32; 2]>,
    /// The hash, the place and the size.
    strings: UVec<[u32; 3]>,
    table_of_strings: UVec<u32>,
    /// The entry of the table that the last string has taken, if it was new.
    new_string: Option<u32>,
    pub(crate) ctors: Vec<u32>,
    pub(crate) dtors: Vec<u32>,
    pub(crate) strbuf: Vec<u8>,
    pub(crate) indirect: bool,
    pub(crate) sealed: bool,
    pub(crate) imports: UVec<[u32; 2]>,
    pub(crate) first_call: u32,
    pub(crate) counter_ran_out: u32,
}
pub(crate) fn hash(s: &[u8]) -> u32 {
    let mut h = s.len() as u64;
    let (words, rest) = s.as_chunks::<8>();
    for &w in words {
        h = (h ^ u64::from_le_bytes(w))
            .wrapping_mul(0x9e3779b97f4a7c15)
            .rotate_left(29);
    }
    for &b in rest {
        h = (h ^ b as u64).wrapping_mul(0x100000001b3);
    }
    (h ^ h >> 32) as u32
}
impl Link {
    pub(crate) fn new() -> Option<Link> {
        let region = Region::new(BYTES_OF_PROGRAM)?;
        let base = region.ptr;
        let mut l = Link {
            region,
            base,
            top: AREAS,
            syms: UVec::new(4096),
            table: UVec::new(1024),
            absolute: UVec::new(1024),
            pending: UVec::new(256),
            labels: UVec::new(16),
            wanted: UVec::new(256),
            stubbed: UVec::new(256),
            thread_locals: Vec::new(),
            strings: UVec::with_first(256, [0; 3]),
            table_of_strings: UVec::new(1024),
            new_string: None,
            ctors: Vec::new(),
            dtors: Vec::new(),
            strbuf: Vec::new(),
            indirect: false,
            sealed: false,
            imports: UVec::new(256),
            first_call: 0,
            counter_ran_out: 0,
        };
        l.table.fill(1024, 0);
        l.table_of_strings.fill(1024, 0);
        l.local(b"", false);
        l.syms[0].addr = base as u64;
        l.syms[0].fl = G_DEFINED;
        [CODE, STUBS]
            .into_iter()
            .all(|area| {
                l.region.allow_execution(
                    AREAS[area] as usize,
                    Self::end_of(area) as usize - AREAS[area] as usize,
                )
            })
            .then_some(l)
    }
    #[inline(always)]
    fn end_of(area: usize) -> u64 {
        AREAS
            .get(area + 1)
            .map_or(BYTES_OF_PROGRAM as u64, |&end| end as u64)
    }
    /// To the end of the area.
    pub(crate) fn room_at(&self, address: u64) -> i64 {
        let at = address - self.base as u64;
        (AREAS
            .iter()
            .map(|&start| start as u64)
            .find(|&start| start > at)
            .unwrap_or(BYTES_OF_PROGRAM as u64)
            - at) as i64
    }
    /// Where a function starts whose size is known once it has been written.
    pub(crate) fn start_function(&mut self, nodes: u32, align: u64) -> u32 {
        if self.top[CODE] as u64 + align + (nodes as u64 + 16) * MOST_BYTES_OF_CODE_PER_NODE
            > Self::end_of(CODE)
        {
            fail_with("the program is too large".into());
        }
        self.bump(CODE, 0, align)
    }
    /// The word that holds the number of a thread-local variable.
    pub(crate) fn number_of_thread_local(&mut self, g: u32) -> u32 {
        if let Some(known) = self.thread_locals.iter().find(|known| known[0] == g) {
            return known[1];
        }
        let word = self.bump(SLOTS, 8, 8);
        self.thread_locals.push([g, word]);
        word
    }
    #[inline(always)]
    pub(crate) fn off(&self, p: *const u8) -> u32 {
        (p as usize - self.base as usize) as u32
    }
    #[inline(always)]
    pub(crate) fn at(&self, off: u32) -> *mut u8 {
        unsafe { self.base.add(off as usize) }
    }
    pub(crate) fn name(&self, g: u32) -> &'static [u8] {
        unsafe { std::slice::from_raw_parts(self.syms[g].name, self.syms[g].len as usize) }
    }
    pub(crate) fn local(&mut self, name: &[u8], is_fn: bool) -> u32 {
        self.syms.add(GSym {
            name: name.as_ptr(),
            addr: 0,
            len: name.len() as u16,
            fl: G_LOCAL | if is_fn { G_FUNC } else { 0 },
            size: 0,
            align: 0,
            slot: 0,
            stub: 0,
            body: 0,
            fix: 0,
            alias: 0,
            hash: 0,
        })
    }
    pub(crate) fn global(&mut self, name: &[u8], is_fn: bool) -> u32 {
        let h = hash(name);
        let mut mask = self.table.n() - 1;
        let mut i = h & mask;
        loop {
            let g = self.table[i];
            if g == 0 {
                break;
            }
            if self.syms[g].hash == h && self.name(g) == name {
                return g;
            }
            i = (i + 1) & mask;
        }
        let g = self.local(name, is_fn);
        self.syms[g].fl &= !G_LOCAL;
        self.syms[g].hash = h;
        self.table[i] = g;
        if g * 2 > mask {
            mask = mask * 4 + 3;
            self.table.fill(mask as usize + 1, 0);
            for g in 1..=g {
                if self.syms[g].fl & G_LOCAL == 0 {
                    let mut i = self.syms[g].hash & mask;
                    while self.table[i] != 0 {
                        i = (i + 1) & mask;
                    }
                    self.table[i] = g;
                }
            }
        }
        g
    }
    #[inline(always)]
    pub(crate) fn bump(&mut self, area: usize, size: u64, align: u64) -> u32 {
        let at = align_up(self.top[area] as u64, align);
        if at.saturating_add(size) > Self::end_of(area) {
            fail_with("the program is too large".into());
        }
        self.top[area] = (at + size) as u32;
        at as u32
    }
    pub(crate) fn literal_space(&mut self, size: u64, align: u64) -> u32 {
        self.bump(LITERALS, size, align)
    }
    pub(crate) fn literal(&mut self, bytes: &[u8], align: u64) -> u32 {
        let at = self.bump(LITERALS, bytes.len() as u64, align);
        unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), self.at(at), bytes.len()) };
        at
    }
    /// Stays where it is, however often a body is read.
    pub(crate) fn string(&mut self, bytes: &[u8], align: u64) -> u32 {
        if self.strings.n() * 2 > self.table_of_strings.n() {
            let mask = self.table_of_strings.n() * 4 - 1;
            self.table_of_strings.fill(mask as usize + 1, 0);
            for s in 1..self.strings.n() {
                let mut i = self.strings[s][0] & mask;
                while self.table_of_strings[i] != 0 {
                    i = (i + 1) & mask;
                }
                self.table_of_strings[i] = s;
            }
        }
        let (h, mask) = (hash(bytes), self.table_of_strings.n() - 1);
        let mut i = h & mask;
        while self.table_of_strings[i] != 0 {
            let [known, at, size] = self.strings[self.table_of_strings[i]];
            if known == h
                && (at as u64).is_multiple_of(align)
                && unsafe { std::slice::from_raw_parts(self.at(at), size as usize) } == bytes
            {
                self.new_string = None;
                return at;
            }
            i = (i + 1) & mask;
        }
        let at = self.literal(bytes, align);
        self.table_of_strings[i] = self.strings.add([h, at, bytes.len() as u32]);
        self.new_string = Some(i);
        at
    }
    pub(crate) fn drop_string(&mut self, at: u32, size: u32) {
        if at + size == self.top[LITERALS]
            && let Some(entry) = self.new_string.take()
        {
            self.table_of_strings[entry] = 0;
            self.strings.pop();
            unsafe { std::ptr::write_bytes(self.at(at), 0, size as usize) };
            self.top[LITERALS] = at;
        }
    }
    pub(crate) fn place(&mut self, g: u32, size: u64, align: u64, depth: u32) {
        let area = if size >= 4096 && depth == 0 {
            BSS
        } else {
            DATA + depth as usize
        };
        if depth >= 3 {
            fail_with(
                "unsupported: compound literals nested this deeply in a static initializer".into(),
            );
        }
        let at = self.bump(area, size, align.max(1));
        let s = &mut self.syms[g];
        s.addr = self.base as u64 + at as u64;
        s.size = size as u32;
        s.fl = s.fl & !G_WEAK | G_DEFINED;
    }
    pub(crate) fn extend(&mut self, g: u32, size: u64, depth: u32) {
        self.syms[g].size = size as u32;
        self.bump(DATA + depth as usize, size.max(1), 1);
    }
    pub(crate) fn alias(&mut self, g: u32, to: u32) {
        self.syms[g].alias = to;
        self.want(g);
        self.want(to);
    }
    pub(crate) fn set_body(&mut self, g: u32, body: u32, soft: bool) {
        let s = &mut self.syms[g];
        if soft && (s.fl & G_DEFINED != 0 || s.body != 0) {
            return;
        }
        s.body = body;
        s.fl = s.fl & !(G_SOFT_BODY | G_WEAK) | if soft { G_SOFT_BODY } else { 0 };
    }
    pub(crate) fn may_be_null(&self, g: u32) -> bool {
        self.syms[g].fl & G_WEAK != 0
    }
    #[inline(always)]
    pub(crate) fn address(&self, g: u32) -> u64 {
        self.syms[g].addr
    }
    /// Notes that the address has to be found by the time of linking.
    #[inline(always)]
    pub(crate) fn want(&mut self, g: u32) {
        if self.syms[g].fl & G_WANTED == 0 {
            self.syms[g].fl |= G_WANTED;
            self.wanted.push(g);
        }
    }
    pub(crate) fn slot(&mut self, g: u32) -> u32 {
        if self.syms[g].slot == 0 {
            self.syms[g].slot = self.bump(SLOTS, 16, 8);
            self.want(g);
        }
        self.syms[g].slot
    }
    /// The slot through which a function is called. At first it leads to the compiler.
    pub(crate) fn call_slot(&mut self, g: u32) -> u32 {
        if self.syms[g].stub == 0 {
            self.stub(g);
        }
        self.syms[g].slot
    }
    pub(crate) fn stub(&mut self, g: u32) -> u32 {
        if self.syms[g].stub != 0 {
            return self.syms[g].stub;
        }
        let slot = self.bump(SLOTS, 16, 8);
        let at = self.bump(STUBS, 16, 16);
        unsafe {
            let p = self.at(at);
            p.cast::<u16>().write(0x25ff);
            p.add(2)
                .cast::<u32>()
                .write_unaligned(slot.wrapping_sub(at + 6));
            *p.add(6) = 0x68;
            p.add(7).cast::<u32>().write_unaligned(g);
            *p.add(11) = 0xe9;
            p.add(12)
                .cast::<u32>()
                .write_unaligned(self.first_call.wrapping_sub(at + 16));
            *self.at(slot).cast::<u64>() = p as u64 + 6;
        }
        let s = &mut self.syms[g];
        (s.slot, s.stub) = (slot, at);
        self.stubbed.push(g);
        at
    }
    pub(crate) fn pointer(&mut self, p: *mut u8, g: u32, addend: i64) {
        let s = self.syms[g];
        let at = self.off(p);
        let known = s.addr != 0 && s.fl & G_IMPORT == 0 && !(self.indirect && s.fl & G_FUNC != 0);
        unsafe {
            p.cast::<i64>()
                .write_unaligned(addend.wrapping_add(if known { s.addr as i64 } else { 0 }))
        };
        if known {
            self.absolute.push(at);
        } else {
            self.pending.push([at, g]);
            self.want(g);
        }
    }
    pub(crate) unsafe fn replicate(&mut self, from: *const u8, to: *mut u8, size: usize) {
        unsafe {
            std::ptr::copy(from, to, size);
            let (a, d) = (self.off(from), self.off(to));
            for i in 0..self.absolute.n() {
                let x = self.absolute[i].wrapping_sub(a);
                if (x as usize) < size {
                    self.absolute.push(d + x);
                }
            }
            for i in 0..self.pending.n() {
                let x = self.pending[i][0].wrapping_sub(a);
                if (x as usize) < size {
                    self.pending.push([d + x, self.pending[i][1]]);
                }
            }
        }
    }
    pub(crate) unsafe fn clear(&mut self, p: *mut u8, size: usize) {
        unsafe {
            std::ptr::write_bytes(p, 0, size);
            let a = self.off(p);
            for x in self.absolute.slice_mut(0, self.absolute.n()) {
                if (x.wrapping_sub(a) as usize) < size {
                    *x = 8;
                }
            }
            for x in self.pending.slice_mut(0, self.pending.n()) {
                if (x[0].wrapping_sub(a) as usize) < size {
                    x[0] = 8;
                }
            }
        }
    }
    pub(crate) fn patch(&mut self, mut at: u32, target: u32) {
        while at > 1 {
            unsafe {
                let p = self.at(at).cast::<u32>();
                let next = p.read_unaligned();
                p.write_unaligned(target.wrapping_sub(at + 4));
                at = next;
            }
        }
    }
    pub(crate) fn import(&mut self, g: u32) -> u64 {
        let a = crate::runtime::resolve(&*G().host, self.name(g));
        if a == 0 && self.syms[g].fl & G_WEAK == 0 {
            fail_with(format!("undefined symbol \"{}\"", lossy(self.name(g))));
        }
        self.syms[g].fl |= G_IMPORT;
        self.syms[g].addr = a;
        a
    }
    /// The address that a program sees.
    pub(crate) fn final_address(&mut self, g: u32) -> u64 {
        let s = self.syms[g];
        if s.alias != 0 {
            return self.final_address(s.alias);
        }
        if self.indirect && s.fl & G_FUNC != 0 && (s.body != 0 || s.fl & G_DEFINED != 0) {
            return self.base as u64 + self.stub(g) as u64;
        }
        if s.addr != 0 || s.fl & G_IMPORT != 0 {
            s.addr
        } else {
            self.import(g)
        }
    }
    /// From now on any thread may run the code.
    pub(crate) fn publish(&self, g: u32, code: u64) {
        unsafe { AtomicU64::from_ptr(self.at(self.syms[g].slot).cast()) }.store(code, Release);
    }
    /// Fills in every address.
    pub(crate) fn finish(&mut self) {
        for &g in self.wanted.all() {
            let s = self.syms[g];
            if s.stub != 0 {
                continue;
            }
            if s.slot == 0 && s.fix == 0 {
                continue;
            }
            let a = self.final_address(g);
            let foreign = a.wrapping_sub(self.base as u64) >= BYTES_OF_PROGRAM as u64;
            if s.fix != 0 {
                let mut target = (a - if foreign { a } else { self.base as u64 }) as u32;
                if foreign {
                    let slot = self.slot(g);
                    target = self.bump(CODE, 8, 8);
                    unsafe {
                        self.at(target).cast::<u16>().write(0x25ff);
                        self.at(target + 2)
                            .cast::<u32>()
                            .write_unaligned(slot.wrapping_sub(target + 6));
                    }
                }
                self.patch(s.fix, target);
                self.syms[g].fix = 0;
            }
            let slot = self.syms[g].slot;
            if slot != 0 && self.syms[g].stub == 0 {
                unsafe { *self.at(slot).cast::<u64>() = a };
                if foreign {
                    self.imports.push([slot, g])
                } else {
                    self.absolute.push(slot)
                }
            }
        }
        for &[at, g] in self.pending.all() {
            let a = self.final_address(g);
            unsafe {
                let p = self.at(at).cast::<u64>();
                p.write_unaligned(p.read_unaligned().wrapping_add(a));
            }
            if a.wrapping_sub(self.base as u64) >= BYTES_OF_PROGRAM as u64 {
                self.imports.push([at, g])
            } else {
                self.absolute.push(at)
            }
        }
        self.pending.len = 0;
        self.wanted.len = 0;
        self.sealed = true;
    }
}

fn compile_if_skipped(g: u32) {
    let s = G().link.syms[g];
    if s.body != 0 && s.fl & G_DEFINED == 0 {
        let tu = unsafe { &mut *G().tus[G().bodies[s.body].tu as usize] };
        tu.enter();
        tu.compile_late(s.body);
        tu.leave();
    }
}
/// Makes the slot of a function lead to its code.
pub(crate) fn settle(g: u32) -> u64 {
    let l = &mut G().link;
    let mut to = g;
    while l.syms[to].alias != 0 {
        to = l.syms[to].alias;
    }
    compile_if_skipped(to);
    if l.syms[to].addr == 0 {
        l.import(to);
    }
    l.finish();
    let a = l.syms[to].addr;
    l.publish(g, a);
    a
}
pub(crate) fn compile_what_is_used() {
    if !G().link.indirect {
        let mut i = 0;
        while i < G().link.wanted.n() {
            compile_if_skipped(G().link.wanted[i]);
            i += 1;
        }
        return;
    }
    let mut i = 0;
    loop {
        G().link.finish();
        if i == G().link.stubbed.n() {
            return;
        }
        while i < G().link.stubbed.n() {
            settle(G().link.stubbed[i]);
            i += 1;
        }
    }
}
pub(crate) fn parse_f80(s: *const u8, out: &mut [u8; 16]) {
    unsafe extern "C" {
        fn strtold();
    }
    unsafe {
        asm!("call {f}", "fstp tbyte ptr [r12]", f = sym strtold, in("rdi") s, in("rsi") 0, in("r12") out.as_mut_ptr(), clobber_abi("C"))
    }
}
pub(crate) fn f80_op(op: u8, a: &mut [u8; 16], b: &[u8; 16]) -> f64 {
    let (p, q) = (a.as_mut_ptr(), b.as_ptr());
    let (mut d, mut f) = (0f64, 0f32);
    macro_rules! two { ($i:literal) => { asm!("fld tbyte ptr [{p}]", "fld tbyte ptr [{q}]", $i, "fstp tbyte ptr [{p}]", p = in(reg) p, q = in(reg) q, clobber_abi("C")) } }
    unsafe {
        match op {
            b'+' => two!("faddp st(1), st"),
            b'-' => two!("fsubp st(1), st"),
            b'*' => two!("fmulp st(1), st"),
            b'/' => two!("fdivp st(1), st"),
            b'd' => {
                asm!("fld tbyte ptr [{p}]", "fstp qword ptr [{q}]", p = in(reg) p, q = in(reg) &raw mut d, clobber_abi("C"))
            }
            _ => {
                asm!("fld tbyte ptr [{p}]", "fstp dword ptr [{q}]", p = in(reg) p, q = in(reg) &raw mut f, clobber_abi("C"));
                d = f as f64;
            }
        }
    }
    d
}
pub(crate) unsafe fn f64_as_f80(v: f64, out: *mut u8) {
    unsafe {
        asm!("fld qword ptr [{p}]", "fstp tbyte ptr [{q}]", p = in(reg) &raw const v, q = in(reg) out, clobber_abi("C"));
    }
}
pub(crate) fn f80_as_f64(b: &[u8; 16]) -> Option<f64> {
    let d = f80_op(b'd', &mut b.clone(), b);
    let mut back = [0u8; 16];
    unsafe { f64_as_f80(d, back.as_mut_ptr()) };
    (back[..10] == b[..10]).then_some(d)
}
