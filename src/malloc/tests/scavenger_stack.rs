//! A process of its own, in which no other thread starts or commits memory.
#![cfg(all(windows, not(miri)))]

use bun_malloc::*;

const MIB: usize = 1 << 20;

fn committed() -> usize {
    let mut bytes = 0;
    mi_process_info(None, None, None, None, None, Some(&mut bytes), None, None);
    bytes
}

/// What `/STACK` does when Bun is linked. Each new thread reads this from the executable's header.
fn set_default_stack(reserved: usize, committed: usize) {
    const PAGE_READWRITE: u32 = 4;
    const E_LFANEW: usize = 0x3c;
    const SIZE_OF_STACK_RESERVE: usize = 0x60;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        safe fn GetModuleHandleW(name: Option<&u16>) -> *mut u8;
        fn VirtualProtect(start: *mut u8, size: usize, protection: u32, old: &mut u32) -> i32;
    }
    let (image, sizes) = (GetModuleHandleW(None), [reserved, committed]);
    // SAFETY: these are the offsets in any 64-bit executable.
    unsafe {
        let header = image.add(E_LFANEW).cast::<u32>().read_unaligned() as usize;
        let field = image.add(header + SIZE_OF_STACK_RESERVE);
        assert_ne!(
            VirtualProtect(field, size_of_val(&sizes), PAGE_READWRITE, &mut 0),
            0
        );
        field.cast::<[usize; 2]>().write_unaligned(sizes);
    }
}

#[test]
fn the_scavenger_does_not_commit_the_default_stack() {
    set_default_stack(18 * MIB, 2 * MIB);
    assert!(!mi_malloc(8).is_null());
    let before = committed();
    // SAFETY: this thread allocates and frees nothing before the end.
    assert!(unsafe { mi_on_thread_idle_start() });
    mi_on_thread_idle_end();
    let added = committed().saturating_sub(before);
    assert!(added < MIB, "{added}");
}
