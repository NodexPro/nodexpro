/**
 * Bounded parallelism for Client Operations fallback RPC waves.
 * Caps concurrent PostgreSQL work so 3000 offices cannot open an unbounded
 * PostgREST fan-out. Not a cache.
 */
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      out[index] = await fn(items[index]);
    }
  };
  const n = Math.max(1, Math.min(concurrency, items.length || 1));
  await Promise.all(Array.from({ length: items.length === 0 ? 1 : n }, () => worker()));
  return out;
}
