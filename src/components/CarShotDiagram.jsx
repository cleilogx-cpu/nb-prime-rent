/**
 * Desenho de referência (carro visto de cima, frente para cima) mostrando
 * de onde tirar cada uma das 10 fotos. SVG leve, sem imagem externa.
 */
const W = 30
const L = 60
const FRONT_WHEEL_Y = -(L / 2 - 13)
const REAR_WHEEL_Y = L / 2 - 13

const SHOTS = {
  1: { cam: [0, -L / 2 - 16], to: [0, -L / 2 - 2] },
  2: { cam: [-W / 2 - 18, 0], to: [-W / 2 - 4, 0] },
  3: { cam: [0, L / 2 + 16], to: [0, L / 2 + 2] },
  4: { cam: [W / 2 + 18, 0], to: [W / 2 + 4, 0] },
  5: { cam: [0, 10], to: [0, -12] },
  6: { cam: [-W / 2 - 14, 6], to: [-3, 2] },
  7: { cam: [-W / 2 - 13, FRONT_WHEEL_Y - 12], to: [-W / 2 - 2, FRONT_WHEEL_Y - 3], wheel: 'DE' },
  8: { cam: [W / 2 + 13, FRONT_WHEEL_Y - 12], to: [W / 2 + 2, FRONT_WHEEL_Y - 3], wheel: 'DD' },
  9: { cam: [-W / 2 - 13, REAR_WHEEL_Y + 12], to: [-W / 2 - 2, REAR_WHEEL_Y + 3], wheel: 'TE' },
  10: { cam: [W / 2 + 13, REAR_WHEEL_Y + 12], to: [W / 2 + 2, REAR_WHEEL_Y + 3], wheel: 'TD' },
}
const WHEELS = { DE: [-1, FRONT_WHEEL_Y], DD: [1, FRONT_WHEEL_Y], TE: [-1, REAR_WHEEL_Y], TD: [1, REAR_WHEEL_Y] }
const GOLD = '#D4AF37'

export default function CarShotDiagram({ slot, className = '' }) {
  const shot = SHOTS[slot]
  const [cx, cy] = [0, 0]
  const [x1, y1] = shot.cam
  const [x2, y2] = shot.to
  const length = Math.hypot(x2 - x1, y2 - y1) || 1
  const sx = x1 + ((x2 - x1) * 4.2) / length
  const sy = y1 + ((y2 - y1) * 4.2) / length
  const angle = Math.atan2(y2 - y1, x2 - x1)
  const head = 3
  const p1 = [x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45)]
  const p2 = [x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45)]

  return (
    <svg viewBox="-42 -54 84 108" className={className} role="img" aria-label={`Posição da foto ${slot}`}>
      <text x="7" y="-45" fontSize="4" fill="#94a3b8" fontWeight="700">FRENTE</text>
      {Object.entries(WHEELS).map(([key, [side, wy]]) => (
        <rect
          key={key}
          x={cx + side * (W / 2) - 2.5}
          y={cy + wy - 5}
          width="5"
          height="10"
          rx="1"
          fill={shot.wheel === key ? GOLD : '#3f3f46'}
          stroke={shot.wheel === key ? '#96731a' : '#27272a'}
          strokeWidth="0.4"
        />
      ))}
      <rect x={-W / 2} y={-L / 2} width={W} height={L} rx="7" fill="#e5e7eb" stroke="#52525b" strokeWidth="0.5" />
      <rect x={-W / 2 + 3} y={-L / 2 + 13} width={W - 6} height="8" rx="2" fill="#bfd0e0" stroke="#52525b" strokeWidth="0.3" />
      <rect x={-W / 2 + 3} y={-L / 2 + 21} width={W - 6} height="24" fill="#d4d4d8" stroke="#52525b" strokeWidth="0.3" />
      <rect x={-W / 2 + 3.5} y={L / 2 - 15} width={W - 7} height="6" rx="2" fill="#bfd0e0" stroke="#52525b" strokeWidth="0.3" />
      <rect x={-W / 2 + 3} y={-L / 2 + 1.2} width="6" height="2.2" fill="#fde68a" />
      <rect x={W / 2 - 9} y={-L / 2 + 1.2} width="6" height="2.2" fill="#fde68a" />
      <rect x={-W / 2 + 3} y={L / 2 - 3.4} width="6" height="2.2" fill="#dc2626" />
      <rect x={W / 2 - 9} y={L / 2 - 3.4} width="6" height="2.2" fill="#dc2626" />
      <line x1={sx} y1={sy} x2={x2} y2={y2} stroke={GOLD} strokeWidth="0.9" strokeDasharray="1.6 1" />
      <polygon points={`${x2},${y2} ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}`} fill={GOLD} />
      <circle cx={x1} cy={y1} r="4" fill="#111111" stroke={GOLD} strokeWidth="0.7" />
      <text x={x1} y={y1 + 1.5} textAnchor="middle" fontSize="4.4" fontWeight="700" fill={GOLD}>{slot}</text>
    </svg>
  )
}
