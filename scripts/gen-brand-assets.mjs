// public/logo.svg is the source of truth. Regenerate the checked-in icons and
// sharing-card mark after editing it: npm run assets:brand.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = fileURLToPath(new URL('../', import.meta.url))
const logo = await readFile(path.join(root, 'public/logo.svg'), 'utf8')
const contents = logo.match(/<svg\b[^>]*viewBox="0 0 96 96"[^>]*>([\s\S]*?)<\/svg>/)?.[1]
if (!contents) throw new Error('Expected public/logo.svg to have a 96 × 96 viewBox.')
const mark = contents
  .replace(/\s*<(title|desc)\b[^>]*>[\s\S]*?<\/\1>/g, '')
  .replace(/\s*<!--[\s\S]*?-->/g, '')
  .trim()

const icon = (rounded = true) => `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96" role="img" aria-label="Theogony">
  <!-- Generated from logo.svg by npm run assets:brand. -->
  <rect width="96" height="96"${rounded ? ' rx="22"' : ''} fill="#07090f"/>
  ${mark}
</svg>
`

const socialPath = path.join(root, 'scripts/assets/social-card.svg')
const social = await readFile(socialPath, 'utf8')
const slot = /<!-- brand-mark:start -->[\s\S]*?<!-- brand-mark:end -->/
if (!slot.test(social)) throw new Error('Sharing card is missing its brand-mark slot.')

await writeFile(path.join(root, 'public/favicon.svg'), icon())
await sharp(Buffer.from(icon()), { density: 288 }).resize(32, 32).png().toFile(path.join(root, 'public/favicon-32.png'))
// Apple supplies the corner mask; give it an opaque, square background.
await sharp(Buffer.from(icon(false)), { density: 288 }).resize(180, 180).png().toFile(path.join(root, 'public/favicon-180.png'))
await writeFile(socialPath, social.replace(slot, `<!-- brand-mark:start -->
  <g transform="translate(850 148) scale(3.1)">
    ${mark}
  </g>
  <!-- brand-mark:end -->`))

console.log('Brand assets generated: SVG favicon, 32px PNG, 180px Apple icon, and sharing-card mark.')
