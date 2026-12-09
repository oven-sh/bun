// Text helpers, written without semicolons. Imported by module.mjs and view.jsx.
import { KILOGRAM } from './units.mjs'

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

function price (cents, symbol = '€') {
  const whole = Math.floor(cents / 100)
  const rest = String(cents % 100).padStart(2, '0')
  return symbol + whole + '.' + rest
}

function weight (grams) {
  if (grams >= KILOGRAM) return `${grams / KILOGRAM} kg`
  return `${grams} g`
}

function season (from, to) {
  ;[from, to] = [Math.min(from, to), Math.max(from, to)]
  return `${months[from - 1]}–${months[to - 1]}`
}

export { capitalize, plural, price as formatPrice, weight as formatWeight, season, months }

export default function (rows) {
  const width = Math.max(...rows.map(([label]) => label.length))
  return rows
    .map(([label, value]) => `${label.padEnd(width)}  ${value}`)
    .join('\n')
}
