// One tone per level. The mark is text too, so meaning never depends on colour alone.
const TONE = {
  ok: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100",
  warn: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100",
  info: "border-line bg-surface text-foreground",
} as const;
const MARK = { ok: "OK", warn: "Check", info: "Info" } as const;

export type BannerLevel = keyof typeof TONE;

/**
 * A short status message with a title and a detail line. The mark sits beside the heading rather than inside it, and
 * is hidden from screen readers: the title already says what is wrong, and "Info" or "Check" read out first is noise.
 */
export function StatusBanner({ id, level, title, detail }: { id: string; level: BannerLevel; title: string; detail: string }) {
  return (
    <section aria-labelledby={id} className={`rounded-lg border p-4 ${TONE[level]}`}>
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="rounded bg-black/10 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-white/15">
          {MARK[level]}
        </span>
        <h2 id={id} className="font-medium">
          {title}
        </h2>
      </div>
      <p className="mt-1 text-sm">{detail}</p>
    </section>
  );
}
