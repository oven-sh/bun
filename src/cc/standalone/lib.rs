//! `bun-cc`: the C compiler by itself, to run test suites and to measure. Never part of the real build.
#![cfg(all(target_os = "linux", target_arch = "x86_64"))]
#![allow(
    clippy::disallowed_macros,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "links none of Bun's C++"
)]

mod native;

use bun_cc::{Backend, Diagnostic, Export, Host, Image, Mode, Options, Program, Sink, Tuning};
use core::ffi::{CStr, c_char, c_int, c_void};
use std::io::Write;
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::sync::OnceLock;

const USAGE: &str = "usage: bun-cc [options] <file.c>... [-o <image>] [-- <argv>...]
       bun-cc --image <image> <argument>...
  -I<dir> -D<name>[=<value>] -U<name> -E -std=gnu89 -fno-builtin -fno-math-errno
  --lazy --syntax --time --exact --no-regs --no-split --no-osr --optimize-all --validate
  --inline=<n> --always=<n> --inline2=<n> --always2=<n> --hot=<n> --call-cost=<n>";

struct System;

impl Host for System {
    fn read_file(&self, path: &[u8], into: &mut dyn Sink) -> bool {
        use std::os::fd::AsRawFd;
        let Ok(file) = std::fs::File::open(std::ffi::OsStr::from_bytes(path)) else {
            return false;
        };
        const FEW: usize = (1 << 16) - 1;
        let mut bytes = FEW;
        loop {
            let Some(room) = into.room(bytes) else {
                return false;
            };
            // SAFETY: `room` has `bytes` bytes.
            let n = unsafe { libc::read(file.as_raw_fd(), room.as_mut_ptr().cast(), bytes) };
            if n < 0 {
                return false;
            }
            if n == 0 {
                return true;
            }
            into.advance(n as usize);
            bytes = if n as usize == FEW {
                file.metadata().map_or(FEW, |it| FEW.max(it.len() as usize))
            } else {
                FEW
            };
        }
    }

    fn symbol(&self, name: &CStr) -> *const c_void {
        // SAFETY: the names are terminated.
        unsafe {
            let found = libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr());
            if !found.is_null() {
                return found;
            }
            libc::dlsym(
                libc::dlopen(c"libm.so.6".as_ptr(), libc::RTLD_LAZY),
                name.as_ptr(),
            )
        }
    }

    fn fail(&self, error: &Diagnostic) -> ! {
        fail(error)
    }
}

fn fail(error: &Diagnostic) -> ! {
    let path = String::from_utf8_lossy(&error.path);
    eprintln!(
        "{path}:{}:{}: error: {}",
        error.line, error.column, error.message
    );
    // SAFETY: ends the process.
    unsafe { libc::_exit(1) }
}

static PROGRAM: OnceLock<Program> = OnceLock::new();
static DESTRUCTORS: OnceLock<Vec<usize>> = OnceLock::new();

fn call(function: usize) {
    // SAFETY: the address of a C function without parameters.
    unsafe { core::mem::transmute::<usize, extern "C" fn()>(function)() }
}

extern "C" fn run_destructors() {
    DESTRUCTORS
        .get()
        .into_iter()
        .flatten()
        .rev()
        .copied()
        .for_each(call);
}

extern "C" fn report_at_exit() {
    let Some(s) = PROGRAM.get().map(Program::statistics) else {
        return;
    };
    eprintln!(
        "{{\"lateMs\":{:.2},\"backendMs\":{:.2},\"compiled\":{},\"text\":{},\"optimized\":{},\"osr\":{},\"refused\":{}}}",
        s.ms_after_start,
        s.ms_in_backend,
        s.functions_compiled,
        s.bytes_of_code,
        s.optimized,
        s.entered_in_loop,
        s.refused_by_backend
    );
}

fn run(
    exports: &[Export],
    constructors: &[usize],
    destructors: &[usize],
    arguments: &[Vec<u8>],
) -> ! {
    unsafe extern "C" {
        static environ: *mut *mut c_char;
    }
    let Some(main) = exports.iter().find(|export| export.name == b"main") else {
        fail(&Diagnostic {
            message: "there is no main()".into(),
            ..Diagnostic::default()
        })
    };
    let mut argv: Vec<*mut c_char> = arguments
        .iter()
        .map(|it| [it, &b"\0"[..]].concat().leak().as_mut_ptr().cast())
        .collect();
    argv.push(core::ptr::null_mut());
    DESTRUCTORS.get_or_init(|| destructors.to_vec());
    // SAFETY: `main` has at most these parameters.
    unsafe {
        libc::atexit(run_destructors);
        constructors.iter().copied().for_each(call);
        let main = core::mem::transmute::<
            usize,
            extern "C" fn(c_int, *mut *mut c_char, *mut *mut c_char) -> c_int,
        >(main.address);
        libc::exit(main(arguments.len() as c_int, argv.as_mut_ptr(), environ))
    }
}

pub fn main(backend: Option<Backend>) -> ! {
    let start = std::time::Instant::now();
    let arguments: Vec<Vec<u8>> = std::env::args_os()
        .skip(1)
        .map(OsStringExt::into_vec)
        .collect();
    if let [flag, path, ..] = &arguments[..]
        && flag == b"--image"
    {
        let bytes =
            std::fs::read(std::ffi::OsStr::from_bytes(path)).expect("the image can be read");
        let image = Image::load(
            &System,
            &bytes[bytes.iter().position(|&c| c < b' ').map_or(0, |i| i + 1)..],
        )
        .unwrap_or_else(|error| fail(&error));
        run(
            image.exports(),
            image.constructors(),
            image.destructors(),
            &arguments[1..],
        );
    }

    let has = |flag: &str| {
        arguments
            .iter()
            .take_while(|it| *it != b"--")
            .any(|it| it == flag.as_bytes())
    };
    let modes = [
        ("-E", Mode::Preprocess),
        ("--syntax", Mode::CheckSyntax),
        ("-o", Mode::Image),
        ("--lazy", Mode::RunLazily),
    ];
    let mut options = Options::new(
        modes
            .into_iter()
            .find(|it| has(it.0))
            .map_or(Mode::Run, |it| it.1),
    );
    options.tuning = Tuning {
        inline: 0,
        inline_always: 0,
        threshold: 0,
        ..options.tuning
    };
    options.backend = backend;
    options.system_include_dirs = vec![
        b"/usr/include/x86_64-linux-gnu".to_vec(),
        b"/usr/include".to_vec(),
    ];
    let (mut files, mut output, mut argv) = (Vec::new(), None, None);
    let mut rest = arguments.iter();
    while let Some(argument) = rest.next() {
        let tuning = &mut options.tuning;
        match &argument[..] {
            b"--" => {
                argv = Some(rest.as_slice());
                break;
            }
            b"-o" => output = rest.next(),
            b"--exact" => tuning.captures_bodies = true,
            b"--no-regs" => tuning.allocates_registers = false,
            b"--no-split" => tuning.splits_aggregates = false,
            b"--no-osr" => tuning.enters_loops = false,
            b"--optimize-all" => tuning.optimizes_at_once = true,
            b"--validate" => tuning.validates = true,
            b"-std=gnu89" | b"-fgnu89-inline" => options.gnu89_inline = true,
            b"-fno-builtin" => options.no_builtin = true,
            b"-fno-math-errno" => options.no_math_errno = true,
            [b'-', b'I', dir @ ..] => options.include_dirs.push(dir.to_vec()),
            [b'-', b'D', definition @ ..] => {
                let definition = String::from_utf8_lossy(definition);
                let (name, value) = definition.split_once('=').unwrap_or((&definition, "1"));
                options
                    .prelude
                    .extend_from_slice(format!("#define {name} {value}\n").as_bytes());
            }
            [b'-', b'U', name @ ..] => options
                .prelude
                .extend_from_slice(&[b"#undef ", name, b"\n"].concat()),
            [b'-', b'-', option @ ..] => {
                let option = String::from_utf8_lossy(option);
                let Some((name, Ok(n))) =
                    option.split_once('=').map(|it| (it.0, it.1.parse::<u32>()))
                else {
                    continue;
                };
                match name {
                    "inline" => tuning.inline = n,
                    "always" => tuning.inline_always = n,
                    "inline2" => tuning.inline_when_optimizing = n,
                    "always2" => tuning.inline_always_when_optimizing = n,
                    "hot" => tuning.threshold = n,
                    "call-cost" => tuning.call_cost = n as i32,
                    _ => {}
                }
            }
            [b'-', ..] => {}
            file => files.push(file),
        }
    }
    if files.is_empty() {
        eprintln!("{USAGE}");
        std::process::exit(2);
    }

    let program =
        Program::compile(Box::new(System), options, &files).unwrap_or_else(|error| fail(&error));
    std::io::stdout()
        .write_all(program.preprocessed())
        .expect("stdout can be written");
    let s = program.statistics();
    let report = || {
        if has("--time") {
            let ms = start.elapsed().as_secs_f64() * 1e3;
            eprintln!(
                "{{\"ms\":{ms:.2},\"read\":{},\"functions\":{},\"text\":{}}}",
                s.bytes_read, s.functions_compiled, s.bytes_of_code
            );
        }
    };
    if let Some(path) = output {
        let path = std::ffi::OsStr::from_bytes(path);
        let interpreter = format!(
            "#!{} --image\n",
            std::env::current_exe().expect("there is /proc").display()
        );
        std::fs::write(
            path,
            [interpreter.as_bytes(), &program.into_image(true)].concat(),
        )
        .expect("the image can be written");
        std::fs::set_permissions(path, std::os::unix::fs::PermissionsExt::from_mode(0o755))
            .expect("the image is ours");
        report();
        std::process::exit(0);
    }
    report();
    let program = PROGRAM.get_or_init(|| program);
    if let Some(argv) = argv {
        if has("--time") {
            // SAFETY: a function without parameters.
            unsafe { libc::atexit(report_at_exit) };
        }
        run(
            program.exports(),
            program.constructors(),
            program.destructors(),
            argv,
        );
    }
    std::process::exit(0)
}
