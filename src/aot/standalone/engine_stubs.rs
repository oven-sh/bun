use core::ffi::c_void;

#[repr(C)]
struct Bytes {
    pointer: *const u8,
    length: usize,
}

#[repr(C)]
struct Target([usize; 3]);

#[unsafe(no_mangle)]
#[linkage = "weak"]
extern "C" fn Bun__AOT__hasCompiler() -> bool {
    false
}

macro_rules! functions_of_no_engine {
    ($(fn $name:ident($($argument:ty),*) $(-> $result:ty)?;)*) => {$(
        #[unsafe(no_mangle)]
        #[linkage = "weak"]
        extern "C" fn $name($(_: $argument),*) $(-> $result)? {
            panic!("{}: this program has no engine", stringify!($name))
        }
    )*};
}

functions_of_no_engine! {
    fn Bun__AOT__initializeOptions(*mut c_void, Bytes);
    fn Bun__AOT__applyOptionWord(*mut c_void, Bytes, *mut u8, usize) -> usize;
    fn Bun__AOT__compile(
        Bytes,
        *const c_void,
        unsafe extern "C" fn(*mut c_void),
        unsafe extern "C" fn(*mut c_void),
        *mut c_void,
        *const c_void,
        *const c_void,
        unsafe extern "C" fn(*mut c_void, u32) -> usize,
        unsafe extern "C" fn(*mut c_void, u32, *mut u8),
        unsafe extern "C" fn(*mut c_void, u32) -> *const u8,
        unsafe extern "C" fn(*mut c_void),
        Bytes,
        Bytes
    ) -> *mut c_void;
    fn Bun__AOT__resultSection(*const c_void, u32) -> Bytes;
    fn Bun__AOT__freeResult(*mut c_void);
    fn Bun__AOT__readTarget(*const u8, usize) -> Target;
    fn Bun__AOT__relocateImage(*mut u8, usize, u64);
    fn Bun__AOT__readStoredStrings(
        *const u8,
        usize,
        u8,
        *mut c_void,
        unsafe extern "C" fn(*mut c_void, *const u8, usize, *const u8, usize)
    ) -> u32;
    fn Bun__AOT__describeDifferenceOfRuntime(*const u8, usize, *mut u8, usize) -> usize;
    fn Bun__AOT__describeRegExpSyntaxError(*const u8, usize, *const u8, usize, *mut u8, usize) -> usize;
    fn Bun__AOT__classifyRegExpLiteral(*const u8, usize, *const u8, usize) -> u32;
    fn Bun__AOT__describeRegExpConstructionError(*const u8, usize, *const u8, usize, *mut u8, usize) -> usize;
    fn Bun__WTFStringHashLatin1(*const u8, usize) -> u32;
    fn Bun__WTFStringHashUTF16(*const u16, usize) -> u32;
}
