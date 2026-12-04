/**
 * The novel workbench glyph, as the guide-entry icon: a right-Sidebar guide card
 * renders it with `size` and `className`, so it is a component rather than a
 * size-taking function.
 */

/** Props a right-Sidebar guide card passes to an entry icon. */
interface GlyphProps {
  size?: number
  className?: string
}

/** The novel continuation glyph: an open book. */
export function NovelGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden className={className}>
      <path d="M10 5.4C8.7 4.4 6.9 3.8 4.7 3.8c-.7 0-1.4.06-2 .17v11c.6-.11 1.3-.17 2-.17 2.2 0 4 .6 5.3 1.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 5.4c1.3-1 3.1-1.6 5.3-1.6.7 0 1.4.06 2 .17v11c-.6-.11-1.3-.17-2-.17-2.2 0-4 .6-5.3 1.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10 5.4v11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.5" />
    </svg>
  )
}
