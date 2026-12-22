import { FishLogo } from './FishLogo.tsx'
import type { IconProps } from './icons/props.ts'

const productName = 'blinkharness'

/** Display options for the official brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading whale mark; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the full brand wordmark.
 * @param props.size - height in px (default 24; width follows the selected artwork).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading whale mark.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  return <span className={className} style={{ fontSize: size, fontWeight: 500, letterSpacing: '-0.04em', display: 'inline-flex', alignItems: 'center', gap: 6 }} aria-hidden="true">{includeMark && <FishLogo size={size} />}{productName}</span>
}
