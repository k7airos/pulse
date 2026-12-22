import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

// New installs run the image named there, so a release must not leave the previous version in it
it('compose.yaml runs the image of this version', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  expect(readFileSync('compose.yaml', 'utf8')).toContain(`image: ghcr.io/k7airos/pulse:${version}\n`)
})
