import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 24, height: 20 }

/** The 观照 lotus path, shared with consumers that compose custom entrance effects and masks. */
export const FISH_LOGO_PATH = 'M12 2.4c4.6 3.7 5.4 7.7 2.5 11.1-.7.9-1.6 1.7-2.5 2.4-.9-.7-1.8-1.5-2.5-2.4C6.6 10.1 7.4 6.1 12 2.4Zm0 2.3c-3.1 2.9-3.6 5.6-1.3 8.2l1.3 1.3 1.3-1.3c2.3-2.6 1.8-5.3-1.3-8.2Zm-9.7 3C5 8 6.4 8.6 7 9.2l.2 2.4c-.8-.9-1.8-1.5-3.2-1.8.6 4.3 3.1 7 8 7 4.9 0 7.4-2.7 8-7-1.4.3-2.4.9-3.2 1.8l.2-2.4c.6-.6 2-1.2 4.7-1.5.1 6.7-3.6 10.7-9.7 10.7S2.2 14.4 2.3 7.7Z'

/**
 * Render the 观照 mark.
 * @param props.size - width in px (default 24; height follows the path aspect ratio).
 * @param props.className - extra class for layout placement.
 * @returns the logo svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={(size * FISH_LOGO_VIEWBOX.height) / FISH_LOGO_VIEWBOX.width}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path d={FISH_LOGO_PATH} fill="currentColor" />
    </svg>
  )
}
