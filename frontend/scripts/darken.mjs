// One-off helper: converts the light palette in styles.css to a green/black dark palette.
import fs from 'node:fs'

const file = new URL('../src/styles.css', import.meta.url)
let css = fs.readFileSync(file, 'utf8')

function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2
  let h = 0, s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  return [h, s, l]
}
function hsl2rgb(h, s, l) {
  const k = n => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return [f(0), f(8), f(4)].map(v => Math.round(v * 255))
}
function convert(r, g, b) {
  let [h, s, l] = rgb2hsl(r, g, b)
  const bluish = h >= 185 && h <= 290
  const accent = s > 0.4 && l > 0.25 && l < 0.78
  if (bluish) h = 155
  if (accent) {
    if (bluish) { h = 158; l = Math.min(0.5, Math.max(0.4, l)) }
    return hsl2rgb(h, s, l)
  }
  s = Math.min(s, 0.3)
  if (l > 0.8) l = 0.02 + (l - 0.8) / 0.2 * 0.08      // light backgrounds -> near black
  else l = 0.95 - l * 0.45                              // dark/mid text -> light text
  if (bluish) h = 150
  return hsl2rgb(h, s, l)
}
const hex = n => n.toString(16).padStart(2, '0')

css = css.replace(/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/g, (_, c) => {
  if (c.length === 3) c = c.split('').map(x => x + x).join('')
  const [r, g, b] = convert(parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16))
  return '#' + hex(r) + hex(g) + hex(b)
})
css = css.replace(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)/g, (_, r, g, b, a) => {
  // Dark translucent colours are shadows/overlays: keep them dark.
  const lum = rgb2hsl(+r, +g, +b)[2]
  if (a !== undefined && lum < 0.4) return `rgba(0,0,0,${a})`
  const [R, G, B] = convert(+r, +g, +b)
  return a === undefined ? `rgb(${R},${G},${B})` : `rgba(${R},${G},${B},${a})`
})
fs.writeFileSync(file, css)
console.log('done')
