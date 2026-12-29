import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

// A short silent WAV is enough for the browser to report real playback.
// The mark keeps each file unique, because imports skip identical content.
function silence(seconds: number, mark: number) {
  const rate = 8000
  const data = Buffer.alloc(rate * seconds * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + data.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(data.length, 40)
  data.writeInt16LE(mark, 0)
  return Buffer.concat([head, data])
}

async function open(page: Page) {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(
    ['One', 'Two', 'Three'].map((name, i) => ({
      name: name + '.mp3',
      mimeType: 'audio/wav',
      buffer: silence(30, i + 1),
    })),
  )
  await expect(page.locator('.song')).toHaveCount(3)
  return (name: string) => page.getByRole('button', { name, exact: true })
}

test('listening history fills Home and the smart playlists', async ({ page }) => {
  const button = await open(page)
  await button('Home').click()
  await expect(page.getByRole('heading', { name: 'Recently played' })).toHaveCount(0)
  await button('Library').click()
  for (const title of ['One', 'Three', 'One']) {
    await button('Play ' + title).click()
    await expect(page.locator('.mini-title')).toContainText(title)
    // The Pause button is also available while buffering. Wait for actual playback.
    await expect(button('Pause').locator('svg:not(.animate-spin)')).toBeVisible()
  }
  await button('Home').click()
  await expect(page.getByRole('heading', { name: 'Recently played' })).toBeVisible()
  await button('Show all').click()
  // Repeated plays appear once, newest first.
  await expect(page.locator('.song strong')).toHaveText(['One', 'Three'])
  await button('Playlists').first().click()
  await page.getByRole('button', { name: /^Most played/ }).click()
  await expect(page.locator('.song').first()).toContainText('2 plays')
  await button('Playlists').first().click()
  await page.getByRole('button', { name: /^On repeat/ }).click()
  await expect(page.locator('.song strong')).toHaveText(['One'])
  await button('Playlists').first().click()
  await page.getByRole('button', { name: /^Not played yet/ }).click()
  await expect(page.locator('.song strong')).toHaveText(['Two'])
  await button('Playlists').first().click()
  await page.getByRole('button', { name: /^Rediscover/ }).click()
  await expect(page.getByText('Nothing here yet')).toBeVisible()
})

test('sleep timer can be set, replaced and turned off from Now Playing', async ({ page }) => {
  const button = await open(page)
  await button('Play One').click()
  await button('Now playing').click()
  await button('Sleep timer').click()
  await button('15 minutes').click()
  await expect(button('Sleep timer, 15 min left')).toBeVisible()
  await button('Sleep timer, 15 min left').click()
  await button('End of this track').click()
  await expect(button('Sleep timer, End of track')).toBeVisible()
  await button('Sleep timer, End of track').click()
  await button('Turn off timer').click()
  await expect(button('Sleep timer')).toBeVisible()
})

test('the open timer sheet clears when the track ends and playback stays paused', async ({ page }) => {
  const button = await open(page)
  await button('Play One').click()
  await button('Now playing').click()
  await button('Sleep timer').click()
  await button('End of this track').click()
  await page.getByRole('slider').fill('28')
  await button('Sleep timer, End of track').click()
  await expect(button('Turn off timer')).toBeVisible()
  await expect(page.getByText('Pause the music automatically.')).toBeVisible()
  await page.getByRole('dialog', { name: 'Sleep timer' }).getByLabel('Close').click()
  await expect(page.locator('.now-label strong')).toHaveText('One')
  await expect(page.locator('.now').getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect(page.getByRole('slider')).toHaveValue('0')
})

test('queue edits survive a restart and short screens keep the player controls visible', async ({
  page,
}) => {
  const button = await open(page)
  await button('Library').click()
  const [first, second, third] = await page.locator('.song strong').allTextContents()
  await button('Play').click()
  await button('Queue').click()
  const rows = page.getByRole('dialog').locator('.label strong')
  await button('Move down').first().click()
  await expect(rows).toHaveText([first, third, second])
  await button('Move up').last().click()
  await expect(rows).toHaveText([first, second, third])
  await button('Remove from queue').first().click()
  await page.reload()
  await button('Queue').click()
  await expect(rows).toHaveText([first, third])
  await button('Close').click()
  await button('Now playing').click()
  for (const [width, height] of [
    [320, 568],
    [375, 667],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(button('Sleep timer')).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.now-actions button').last()).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.now .transport')).toBeInViewport({ ratio: 1 })
  }
})

test('touch backup shares a collection file and respects cancellation', async ({ page }) => {
  const button = await open(page)
  await page.evaluate(() => {
    let shared = false
    Object.defineProperties(navigator, {
      canShare: { value: () => true },
      share: {
        value: async ({ files }: ShareData) => {
          const file = files![0]
          document.body.dataset.backup = JSON.parse(await file.text()).format
          if (shared) throw new DOMException('Cancelled', 'AbortError')
          shared = true
        },
      },
    })
  })
  await button('Settings').click()
  await button('Back up').click()
  await expect(page.getByText('Backup shared.')).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-backup', 'auren-collection')
  await button('Back up').click()
  await expect(button('Back up')).toBeEnabled()
  await expect(page.getByText(/Backup shared|Backup saved/)).toHaveCount(0)
})

test('a backup restores favorites and replacing asks first', async ({ page }, info) => {
  const button = await open(page)
  await button('Add to favorites').first().click()
  await button('Settings').click()
  await expect(page.getByText(/^3 songs, /)).toBeVisible()
  // The test context has touch, so keep this run on the plain download path.
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: undefined }))
  const download = page.waitForEvent('download')
  await button('Back up').click()
  const path = info.outputPath('backup.json')
  await (await download).saveAs(path)
  expect(JSON.parse(readFileSync(path, 'utf8')).favorites).toHaveLength(1)
  await button('Close').click()
  await button('Add to favorites').first().click()
  await button('Settings').click()
  const file = page.getByLabel('Backup file')
  await file.setInputFiles(path)
  await expect(page.getByText('This backup has 1 favorite and 0 playlists.')).toBeVisible()
  await button('Add to what’s here').click()
  await expect(page.getByText('Favorites and playlists restored.')).toBeVisible()
  await button('Close').click()
  await expect(button('Remove from favorites')).toHaveCount(2)
  await button('Settings').click()
  await file.setInputFiles(path)
  await button('Replace instead').click()
  await expect(page.getByText(/This can’t be undone/)).toBeVisible()
  await button('Cancel').click()
  await file.setInputFiles({
    name: 'x.json',
    mimeType: 'application/json',
    buffer: Buffer.from('x'),
  })
  await expect(page.getByText('That file isn’t an Auren backup.')).toBeVisible()
  await file.setInputFiles(path)
  await button('Replace instead').click()
  await button('Replace now').click()
  await expect(page.getByText('Favorites and playlists restored.')).toBeVisible()
  await button('Close').click()
  await expect(button('Remove from favorites')).toHaveCount(1)
})
