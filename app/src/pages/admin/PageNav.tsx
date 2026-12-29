export function PageNav({ page, hasMore, onChange }: {
  page: number;
  hasMore: boolean;
  onChange: (page: number) => void;
}) {
  if (page === 1 && !hasMore) return null;
  return <nav aria-label="Results pages" className="my-4 flex items-center justify-between gap-3 text-sm">
    <button className="rounded-lg border bg-white px-4 py-2 disabled:opacity-40" disabled={page === 1} onClick={() => onChange(page - 1)}>Previous</button>
    <span aria-live="polite">Page {page}</span>
    <button className="rounded-lg border bg-white px-4 py-2 disabled:opacity-40" disabled={!hasMore} onClick={() => onChange(page + 1)}>Next</button>
  </nav>;
}
