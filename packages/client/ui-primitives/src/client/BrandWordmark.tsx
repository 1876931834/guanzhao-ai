import { FishLogo } from './FishLogo.tsx'
import type { IconProps } from './icons/props.ts'

/** Display options for the official brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading brand mark; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the full brand wordmark.
 * @param props.size - height in px (default 24; width follows the selected artwork).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading brand mark.
 * @returns the 观照 wordmark element.
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  return (
    <span className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, height: size, fontSize: size * 0.75, fontWeight: 700, whiteSpace: 'nowrap', fontFamily: '"Songti SC", "Noto Serif CJK SC", SimSun, serif', letterSpacing: '0.09em' }}>
      {includeMark && <FishLogo size={size} />}
      观照
    </span>
  )
}
