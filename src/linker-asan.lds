/*
 * bmalloc allocates with the system malloc, which is the only one AddressSanitizer sees, if dlsym() finds this symbol
 * (isSanitizerEnabled in WebKit's bmalloc/Environment.cpp). Not in linker.lds: lld rejects a name that is not defined.
 */
{
    global:
	__asan_init;
};
