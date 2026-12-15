What `mig` makes of WTF's `MachExceptions.defs`, for hosts without Xcode. It is the same for arm64 and x64.

Generated with `migcom` of bootstrap_cmds-138 (`macos-cross/` in oven-sh/WebKit builds it on Linux) from
`osfmk/mach/mach_exc.defs` of xnu-12377.1.9, with the arguments that `wtfGroup()` in `../webkit.ts` passes on a Mac.
