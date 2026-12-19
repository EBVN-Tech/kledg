/**
 * Classes of the funds table. Under 64rem (1024px) of container width each
 * project becomes one stacked card on the same markup: its name, its nature,
 * then each amount named by its `data-label`; detail rows stay under their
 * project. Wider containers keep the table. Put `FUNDS.container` on an
 * element around the table (docs/design-system.md, tables).
 *
 * Full class strings on purpose: Tailwind only generates classes it finds
 * written out in the source.
 */
export const FUNDS = {
  container: '@container/funds',
  table: '@max-[64rem]/funds:block @max-[64rem]/funds:[&>tbody]:block @max-[64rem]/funds:[&>tfoot]:block',
  /** Header row: the cards carry their own labels. */
  header: '@max-[64rem]/funds:hidden',
  row: '@max-[64rem]/funds:flex @max-[64rem]/funds:flex-wrap @max-[64rem]/funds:items-center @max-[64rem]/funds:gap-x-4 @max-[64rem]/funds:gap-y-1 @max-[64rem]/funds:px-3 @max-[64rem]/funds:py-2.5',
  /** Row that continues the card above: no separator over it. */
  detailRow: '@max-[64rem]/funds:border-t-0 @max-[64rem]/funds:pt-0 @max-[64rem]/funds:pl-6',
  /** Name of the project: its own line, wraps. */
  name: '@max-[64rem]/funds:w-full @max-[64rem]/funds:p-0 @max-[64rem]/funds:whitespace-normal @max-[64rem]/funds:font-medium',
  nature: '@max-[64rem]/funds:w-full @max-[64rem]/funds:p-0 @max-[64rem]/funds:empty:hidden',
  amount:
    '@max-[64rem]/funds:p-0 @max-[64rem]/funds:empty:hidden @max-[64rem]/funds:data-empty:hidden @max-[64rem]/funds:before:mr-1.5 @max-[64rem]/funds:before:text-xs @max-[64rem]/funds:before:font-normal @max-[64rem]/funds:before:text-muted-foreground @max-[64rem]/funds:before:content-[attr(data-label)]',
  /** Closing cell: the last full-width line of the card, hidden when empty. */
  closure: '@max-[64rem]/funds:w-full @max-[64rem]/funds:p-0 @max-[64rem]/funds:empty:hidden whitespace-normal',
  /** Label cell of the total row: its own line. */
  totalLabel: '@max-[64rem]/funds:w-full @max-[64rem]/funds:p-0',
} as const
