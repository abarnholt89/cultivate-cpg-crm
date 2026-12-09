// Download every row of a large Supabase query, several 1,000-row pages at a time
// (instead of one page after another). Supabase caps each request at 1,000 rows.
//
// `page(from, to)` must build a FRESH query each call (Supabase query builders
// can't be reused in parallel), e.g.
//   fetchAllPages((from, to) => supabase.from("x").select("*").order("id").range(from, to))
type PageResult = { data: unknown[] | null; error: { message: string } | null };

export async function fetchAllPages<T>(
  page: (from: number, to: number) => PromiseLike<PageResult>,
  pageSize = 1000,
  parallel = 4
): Promise<T[]> {
  const all: T[] = [];
  let start = 0;
  while (true) {
    const wave = await Promise.all(
      Array.from({ length: parallel }, (_, i) => {
        const from = start + i * pageSize;
        return page(from, from + pageSize - 1);
      })
    );
    for (const res of wave) {
      if (res.error) throw new Error(res.error.message);
      const rows = (res.data ?? []) as T[];
      all.push(...rows);
      // A short page means we've reached the end.
      if (rows.length < pageSize) return all;
    }
    start += parallel * pageSize;
  }
}
