/**
 * The assembly workbench glyph, as the guide-entry icon: a right-Sidebar guide
 * card renders it with `size` and `className`, so it is a component rather than
 * a size-taking function.
 */

/** Props a right-Sidebar guide card passes to an entry icon. */
interface GlyphProps {
  size?: number
  className?: string
}

/** The App Studio assembly glyph: a 2x2 module grid. */
export function StudioGlyph({ size = 18, className }: GlyphProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden className={className}>
      <rect x="2.5" y="2.5" width="6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <rect x="11.5" y="2.5" width="6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2.5" y="11.5" width="6" height="6" rx="1.4" stroke="currentColor" strokeWidth="1.4" />
      <rect x="11.5" y="11.5" width="6" height="6" rx="1.4" fill="currentColor" opacity="0.55" />
    </svg>
  )
}
