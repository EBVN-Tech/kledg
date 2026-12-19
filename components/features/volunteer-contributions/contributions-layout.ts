/**
 * Classes of the contributions table. Under 40rem (640px) of container width
 * each entry becomes one stacked card on the same markup: its label on its
 * own line, then the date, destination, amount and status each named by its
 * `data-label`. Wider containers keep the table. Put `CONTRIBUTIONS.container`
 * on an element around the table (docs/design-system.md, tables).
 *
 * Full class strings on purpose: Tailwind only generates classes it finds
 * written out in the source.
 */
export const CONTRIBUTIONS = {
  container: '@container/contributions',
  table: '@max-[40rem]/contributions:block @max-[40rem]/contributions:[&>tbody]:block',
  /** Header row: the cards carry their own labels. */
  header: '@max-[40rem]/contributions:hidden',
  row: '@max-[40rem]/contributions:flex @max-[40rem]/contributions:flex-wrap @max-[40rem]/contributions:items-center @max-[40rem]/contributions:gap-x-4 @max-[40rem]/contributions:gap-y-1 @max-[40rem]/contributions:px-3 @max-[40rem]/contributions:py-2.5',
  /** Label of the entry: its own line, wraps. */
  label: '@max-[40rem]/contributions:order-first @max-[40rem]/contributions:w-full @max-[40rem]/contributions:p-0 @max-[40rem]/contributions:whitespace-normal @max-[40rem]/contributions:font-medium',
  cell:
    '@max-[40rem]/contributions:p-0 @max-[40rem]/contributions:before:mr-1.5 @max-[40rem]/contributions:before:text-xs @max-[40rem]/contributions:before:font-normal @max-[40rem]/contributions:before:text-muted-foreground @max-[40rem]/contributions:before:content-[attr(data-label)]',
} as const
