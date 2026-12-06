'use client'

import Image from 'next/image'
import { cn } from '@/lib/utils'
import symbolAsset from '@/assets/lonvita-symbol.png'

type Variant = 'on-light' | 'on-dark' | 'on-purple'
type Size = 'sm' | 'md' | 'lg' | 'xl'

const sizeMap: Record<Size, { symbol: number; wordmark: string; gap: string }> = {
  sm: { symbol: 24, wordmark: 'text-xl', gap: 'gap-2' },
  md: { symbol: 32, wordmark: 'text-2xl', gap: 'gap-2.5' },
  lg: { symbol: 44, wordmark: 'text-4xl', gap: 'gap-3' },
  xl: { symbol: 72, wordmark: 'text-7xl', gap: 'gap-4' },
}

export function LonvitaLogo({
  variant = 'on-light',
  size = 'md',
  wordmark = true,
  className,
}: {
  variant?: Variant
  size?: Size
  wordmark?: boolean
  className?: string
}) {
  const { symbol, wordmark: wmSize, gap } = sizeMap[size]
  const wmColor =
    variant === 'on-dark'
      ? 'text-ivory'
      : variant === 'on-purple'
        ? 'text-white'
        : 'text-foreground'

  return (
    <span className={cn('inline-flex items-center', gap, className)}>
      <Image
        src={symbolAsset}
        alt="Lonvita"
        width={symbol}
        height={symbol}
        style={{ width: symbol, height: symbol }}
        className="shrink-0"
        priority
      />
      {wordmark && (
        <span className={cn('font-display leading-none', wmSize, wmColor)}>Lonvita</span>
      )}
    </span>
  )
}

/** The brand vlnka — a round-capped stroke with two crests. `animated` draws it in once
 * (still under reduced motion); keep it at 10–25 % opacity when it sits behind content. */
export function BrandWave({
  className,
  color,
  strokeWidth = 52,
  animated = false,
}: {
  className?: string
  color?: string
  strokeWidth?: number
  animated?: boolean
}) {
  return (
    <svg
      className={cn('pointer-events-none', animated && 'wave-draw', className)}
      viewBox="0 0 600 400"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M30 80 C120 20, 220 160, 340 100 C460 40, 540 178, 640 122"
        stroke={color ?? 'hsl(var(--brand-purple))'}
        strokeWidth={strokeWidth}
        fill="none"
        strokeLinecap="round"
        pathLength={1}
      />
    </svg>
  )
}
