import { useLayoutEffect, useRef, useState } from 'react'
import Icon from './Icon'

// The value font shrinks only while the value is wider than its tile; values that fit keep the design font size.
// If the value still does not fit at the floor, it wraps onto two lines ("R$" then the number) instead of clipping.
const MIN_RATIO = 0.6
const CURRENCY_PREFIX = /^(R\$) (.*)$/
const measureCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : null

function measureText(el, text, sizePx, letterSpacingPx) {
  const ctx = measureCanvas.getContext('2d')
  const cs = getComputedStyle(el)
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${sizePx}px ${cs.fontFamily}`
  ctx.letterSpacing = `${letterSpacingPx}px`
  return ctx.measureText(text).width
}

// Returns true when the value must wrap (its longest unbreakable part does not fit on one line even at the floor).
// Values whose words fit already wrap naturally at spaces, so they keep the design size.
function fitValue(el, text) {
  el.style.fontSize = ''
  const available = el.clientWidth
  if (!available) return false
  const cs = getComputedStyle(el)
  const base = parseFloat(cs.fontSize)
  const baseSpacing = parseFloat(cs.letterSpacing) || 0
  const words = text.split(' ').filter(Boolean)
  const longest = words.reduce((best, word) => (
    measureText(el, word, base, baseSpacing) > measureText(el, best, base, baseSpacing) ? word : best
  ), words[0] || '')
  if (measureText(el, longest, base, baseSpacing) <= available + 1) return false

  const ratio = Math.max(MIN_RATIO, (available / measureText(el, longest, base, baseSpacing)) * 0.98)
  const size = base * ratio
  if (measureText(el, longest, size, baseSpacing * ratio) <= available + 1) {
    el.style.fontSize = `${size}px`
    return false
  }
  el.style.fontSize = `${base * MIN_RATIO}px`
  return true
}

export default function MetricCard({ icon, title, value, hint }) {
  const valueRef = useRef(null)
  const [wrapped, setWrapped] = useState(false)
  const text = typeof value === 'string' ? value : null

  useLayoutEffect(() => {
    const el = valueRef.current
    if (!el) return undefined
    const apply = () => {
      if (text === null) {
        el.style.fontSize = ''
        setWrapped(false)
        return
      }
      setWrapped(fitValue(el, text))
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(apply)
    observer.observe(el.parentElement)
    return () => observer.disconnect()
  }, [text])

  const currency = wrapped && text !== null ? text.match(CURRENCY_PREFIX) : null

  return (
    <div className="metric-card" role="listitem">
      <div className="label"><Icon name={icon} size={14} />{title}</div>
      <div
        ref={valueRef}
        className={`value${wrapped ? ' is-wrapped' : ''}`}
        title={text ?? undefined}
        aria-label={text ?? undefined}
      >
        {currency ? (
          <>
            <span className="value-currency">{currency[1]}</span>{' '}
            <span className="value-number">{currency[2]}</span>
          </>
        ) : value}
      </div>
      {hint ? <p className="muted small metric-hint">{hint}</p> : null}
    </div>
  )
}
