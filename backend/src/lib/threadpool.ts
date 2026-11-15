/**
 * Side-effect module: import it FIRST in the server entry point. libuv's worker pool (4 threads by default) runs password hashing, file system
 * calls, zlib and `getaddrinfo`; a few slow jobs could otherwise pin all four and stall everything (AUDIT-HTTP-09). The size is read when the pool is
 * first used, so it has to be set before anything uses it. An explicit UV_THREADPOOL_SIZE from the environment always wins.
 */
process.env.UV_THREADPOOL_SIZE ??= '12';
export {};
