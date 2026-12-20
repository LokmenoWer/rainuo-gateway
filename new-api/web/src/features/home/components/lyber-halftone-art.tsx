/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { cn } from '@/lib/utils'

interface LyberHalftoneArtProps {
  className?: string
  variant?: 'hero' | 'cta'
}

interface HalftoneCell {
  x: number
  y: number
  size: number
  accent: boolean
  opacity: number
}

function buildHalftoneMatrix(
  cols: number,
  rows: number,
  step: number,
  variant: 'hero' | 'cta'
): HalftoneCell[] {
  const cells: HalftoneCell[] = []
  const focusX = cols * 0.72
  const focusY = variant === 'hero' ? rows * 0.34 : rows * 0.5

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const dx = (col - focusX) / cols
      const dy = (row - focusY) / rows
      const dist = Math.hypot(dx, dy)
      const wave = Math.sin(col * 0.65 + row * 0.45) * 0.14
      const intensity = Math.max(0, 1 - dist * 1.35 + wave)

      if (intensity < 0.12) {
        continue
      }

      const size = Number((1.5 + intensity * 5.2).toFixed(2))
      const isActiveNode =
        (col === 11 && row === 3) ||
        (col === 14 && row === 6) ||
        (col === 8 && row === 5) ||
        (col === 13 && row === 2)

      cells.push({
        x: col * step + (step - size) / 2,
        y: row * step + (step - size) / 2,
        size,
        accent: isActiveNode,
        opacity: isActiveNode
          ? 0.95
          : Number((0.16 + intensity * 0.52).toFixed(2)),
      })
    }
  }

  return cells
}

const HERO_CELLS = buildHalftoneMatrix(16, 10, 18, 'hero')
const CTA_CELLS = buildHalftoneMatrix(16, 8, 18, 'cta')

export function LyberHalftoneArt(props: LyberHalftoneArtProps) {
  const variant = props.variant ?? 'hero'
  const cells = variant === 'cta' ? CTA_CELLS : HERO_CELLS
  const height = variant === 'cta' ? 144 : 180

  return (
    <svg
      aria-hidden='true'
      viewBox={`0 0 288 ${height}`}
      className={cn('pointer-events-none select-none', props.className)}
      fill='none'
    >
      {/* Deterministic rectilinear signal paths linking gateway routing nodes */}
      <path
        d='M148 95 H203 V59 H239 M203 95 V113 H257'
        stroke='#ffd700'
        strokeOpacity='0.45'
        strokeWidth='1'
        strokeDasharray='2 2'
      />

      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={cell.x}
          y={cell.y}
          width={cell.size}
          height={cell.size}
          fill={cell.accent ? '#ffd700' : 'currentColor'}
          fillOpacity={cell.opacity}
        />
      ))}
    </svg>
  )
}
