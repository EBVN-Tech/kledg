/**
 * Classes of the resources table. Under 40rem (640px) of container width each
 * resource becomes one stacked card on the same markup: its nature on its own
 * line, then the other values each named by its `data-label`, then the
 * actions. Wider containers keep the table. Put `RESOURCES.container` on an
 * element around the table (docs/design-system.md, tables).
 *
 * Full class strings on purpose: Tailwind only generates classes it finds
 * written out in the source.
 */
export const RESOURCES = {
  container: '@container/resources',
  table: '@max-[40rem]/resources:block @max-[40rem]/resources:[&>tbody]:block @max-[40rem]/resources:[&>tfoot]:block',
  /** Header row: the cards carry their own labels. */
  header: '@max-[40rem]/resources:hidden',
  row: '@max-[40rem]/resources:flex @max-[40rem]/resources:flex-wrap @max-[40rem]/resources:items-center @max-[40rem]/resources:gap-x-4 @max-[40rem]/resources:gap-y-1 @max-[40rem]/resources:px-3 @max-[40rem]/resources:py-2.5',
  /** State of a group and label of a total: their own width, wrap. */
  heading: '@max-[40rem]/resources:min-w-0 @max-[40rem]/resources:flex-1 @max-[40rem]/resources:p-0',
  /** Nature of the resource: its own line, wraps. */
  nature: '@max-[40rem]/resources:order-first @max-[40rem]/resources:w-full @max-[40rem]/resources:p-0 @max-[40rem]/resources:font-medium',
  cell:
    '@max-[40rem]/resources:p-0 @max-[40rem]/resources:before:mr-1.5 @max-[40rem]/resources:before:text-xs @max-[40rem]/resources:before:font-normal @max-[40rem]/resources:before:text-muted-foreground @max-[40rem]/resources:before:content-[attr(data-label)]',
} as const
