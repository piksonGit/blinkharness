import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 100, height: 100 }

/** The fish silhouette path data, exported for consumers that compose their own svg (entrance effects, masks) around the same geometry. */
export const FISH_LOGO_PATH = 'M21 21Q21 16 26 16H36V42C41 38 46 36 52 36A27 27 0 1 1 21 63ZM36 63A14 14 0 1 0 64 63A14 14 0 1 0 36 63ZM72 7C75 21 78 24 92 27C78 30 75 33 72 47C69 33 66 30 52 27C66 24 69 21 72 7Z'

/**
 * Render the fish logo.
 * @param props.size - width in px (default 24; height keeps the 23.16:17.04 ratio).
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
      <rect width="100" height="100" rx="24" fill="#5145f5" /><path fillRule="evenodd" d="M21 21Q21 16 26 16H36V42C41 38 46 36 52 36A27 27 0 1 1 21 63ZM36 63A14 14 0 1 0 64 63A14 14 0 1 0 36 63Z" fill="white" /><path d="M72 7C75 21 78 24 92 27C78 30 75 33 72 47C69 33 66 30 52 27C66 24 69 21 72 7Z" fill="#baffcc" />
    </svg>
  )
}
