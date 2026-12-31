/* Code without BTI gets pages of its own: the sysroot's objects, and the assembly of the Brotli decoder. */
SECTIONS {
  /* WebKit's jsc.cpp reads both symbols. */
  HIDDEN(jsc_bti_text_begin = ADDR(.text));
  /* Where -z keep-text-section-prefix makes these, lld would put them behind .fini. */
  .text.hot : { }
  .text.unknown : { }
  .text.unlikely : { }
  .text.startup : { }
  .text.exit : { }
  .text.split : { }
  .text.nobti : ALIGN(CONSTANT(MAXPAGESIZE)) {
    HIDDEN(jsc_bti_text_end = .);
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
  /* It would make the loader map all of the above with PROT_BTI too. */
  /DISCARD/ : { *(.note.gnu.property) }
} INSERT AFTER .text;
