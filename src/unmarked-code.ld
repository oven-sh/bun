/* What has no marks on its branch targets: the sysroot's objects, and the assembly of the Brotli decoder. */
SECTIONS {
  HIDDEN(startOfMarkedCode = ADDR(.text));
  .text.unmarked : ALIGN(CONSTANT(MAXPAGESIZE)) {
    HIDDEN(startOfUnmarkedCode = .);
    */Scrt1.o (.text .text.*)
    */crti.o (.text .text.*)
    */crtn.o (.text .text.*)
    */crtbeginS.o (.text .text.*)
    */crtendS.o (.text .text.*)
    *libc_nonshared.a:* (.text .text.*)
    *libpthread_nonshared.a:* (.text .text.*)
    *libstdc++.a:* (.text .text.*)
    *libgcc.a:* (.text .text.*)
    *libgcc_eh.a:* (.text .text.*)
    *libatomic.a:* (.text .text.*)
    *libclang_rt.*.a:* (.text .text.*)
    *(.text.*brotli_decoder5enter*)
  }
  .init : { KEEP(*(SORT_NONE(.init))) }
  .fini : { KEEP(*(SORT_NONE(.fini))) }
  /* It would have the loader guard all of the above too. */
  /DISCARD/ : { *(.note.gnu.property) }
} INSERT AFTER .text;
