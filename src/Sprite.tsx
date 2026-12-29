/** Draws a small mirrored creature from the agent id, so every agent gets its own face. */
export function Sprite({ seed }: { seed: string }) {
  let hash = 2166136261
  const next = (n: number) => {
    hash = Math.imul(hash ^ n, 16777619)
    hash ^= hash >>> 13
    return (hash >>> 0) / 2 ** 32
  }
  for (const char of seed) next(char.charCodeAt(0))

  const cells: string[] = []
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 4; x++) {
      const body = y > 0 && y < 6 && x > 0
      const eye = y === 3 && x === 2
      const filled = next(y * 4 + x) < (body ? 0.85 : 0.4)
      if (filled && !eye) cells.push(`M${x} ${y}h1v1h-1z`, `M${7 - x} ${y}h1v1h-1z`)
    }
  }
  return (
    <svg className="sprite" viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true">
      <path d={cells.join('')} fill="currentColor" />
    </svg>
  )
}
