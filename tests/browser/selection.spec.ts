import { expect, test, type Page } from '@playwright/test'

// Keep the Drive fixtures in Playwright. Offline service worker behavior is covered in app.spec.ts.
test.use({ serviceWorkers: 'block' })
async function openLibrary(page: Page, total: number, scope = 'local') {
  await page.addInitScript((id) => localStorage.setItem('scope', id), scope)
  let connected = false
  if (scope !== 'local') {
    await page.route('**/api/status', (route) =>
      route.fulfill({
        json: {
          configured: true,
          account: connected ? { id: scope, email: 'test@example.org' } : null,
        },
      }),
    )
    await page.route('**/api/library?*', (route) =>
      route.fulfill({
        json: {
          root: 'root',
          folders: [],
          tracks: Array.from({ length: total }, (_, i) => ({
            id: String(i + 1),
            name: i + 1 + '.mp3',
            size: 100,
            modified: new Date((total - i - 1) * 1000).toISOString(),
          })),
        },
      }),
    )
  }
  await page.goto('/')
  await expect(page.getByText('No songs yet')).toBeVisible()
  // Seed metadata in the app's own database without importing hundreds of audio files.
  await page.evaluate(async (size) => {
    const request = indexedDB.open('auren-' + localStorage.getItem('scope'))
    await new Promise<void>((resolve, reject) => {
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('tracks', 'readwrite')
        for (let i = 1; i <= size; i++) {
          tx.objectStore('tracks').put({
            id: String(i),
            name: i + '.mp3',
            title: 'Track ' + i,
            artist: i === 2 ? 'Other artist' : 'Midnight',
            album: 'Sessions',
            folder: 'Local',
            modified: new Date((size - i) * 1000).toISOString(),
            size: 100,
            tagged: true,
          })
        }
        tx.onabort = () => reject(tx.error)
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
      }
    })
  }, total)
  connected = true
  await page.reload()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  return (name: string) => page.getByRole('button', { name, exact: true })
}

test('Library selects without playing and adds in list order to new and existing playlists', async ({
  page,
}) => {
  const button = await openLibrary(page, 4)
  const boxes = page.getByRole('checkbox')
  const add = button('Add to playlist')
  await button('Options for Track 2').click()
  await button('Close').click()
  await button('Select').click()
  await expect(add).toBeDisabled()
  await boxes.nth(3).tap()
  await boxes.nth(0).tap()
  await boxes.nth(0).tap()
  await expect(boxes.nth(0)).not.toBeChecked()
  await boxes.nth(2).tap()
  await expect(page.getByText('2 selected')).toBeVisible()
  await expect(button('Now playing')).toHaveCount(0)
  await add.click()
  await button('Close').click()
  await expect(boxes.nth(3)).toBeChecked()
  await add.click()
  await button('New playlist').click()
  await page.getByPlaceholder('Playlist name').fill('Night drive')
  await button('Create').click()
  await expect(boxes).toHaveCount(0)
  await expect(page.getByRole('status')).toContainText('Added 2 songs')

  await button('Select').click()
  await button('Select All').click()
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(4)
  await button('Deselect All').click()
  await expect(add).toBeDisabled()
  await button('Select All').click()
  await add.click()
  await page.getByText('Night drive', { exact: true }).click()
  await expect(page.getByRole('status')).toContainText(
    'Added 2 songs to Night drive · 2 already there',
  )
  await button('Options for Track 1').click()
  await add.click()
  await page.getByText('Night drive', { exact: true }).click()
  await expect(page.getByRole('status')).toContainText('Already in Night drive')
  await page.reload()
  await button('Library').click()
  await button('Playlists').click()
  await page.getByText('Night drive', { exact: true }).click()
  await expect(page.locator('.song strong')).toHaveText([
    'Track 3',
    'Track 4',
    'Track 1',
    'Track 2',
  ])
  await button('Rename playlist').tap()
  await page.getByPlaceholder('Playlist name').fill('Renamed')
  await button('Save').tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible()
  await page.reload()
  await button('Library').tap()
  await button('Playlists').tap()
  await page.getByText('Renamed', { exact: true }).tap()
  await expect(page.locator('.song strong')).toHaveText([
    'Track 3',
    'Track 4',
    'Track 1',
    'Track 2',
  ])
  await button('Delete playlist').tap()
  await button('Confirm').tap()
  await expect(page.getByRole('dialog')).toBeHidden()
  await page.reload()
  await button('Library').tap()
  await button('Playlists').tap()
  await expect(page.getByText('No playlists yet')).toBeVisible()
  await button('Library').tap()
  await expect(page.locator('.song')).toHaveCount(4)
})

test('Search selects all matches beyond Show more and clears selection on filter or page changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const button = await openLibrary(page, 104)
  await button('Search').click()
  const query = page.getByRole('searchbox')
  await query.fill('Other')
  await button('Select').click()
  await button('Select All').click()
  await query.fill('no matches')
  await expect(button('Add to playlist')).toBeDisabled()
  await expect(button('Select All')).toBeDisabled()
  await query.fill('midnight sessions')
  await expect(page.locator('.song')).toHaveCount(100)
  await button('Select All').tap()
  await expect(page.getByText('103 selected')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await button('Show more').scrollIntoViewIfNeeded()
  await expect(button('Add to playlist')).toBeInViewport()
  await button('Add to playlist').tap()
  await button('New playlist').click()
  await page.getByPlaceholder('Playlist name').fill('Filtered')
  await button('Create').click()
  await button('Select').click()
  await button('Select All').click()
  await button('Show more').click()
  await expect(page.getByRole('checkbox').last()).toBeChecked()
  await button('Cancel').click()
  await expect(page.getByRole('checkbox')).toHaveCount(0)
  await button('Select').click()
  await expect(button('Add to playlist')).toBeDisabled()
  await button('Select All').click()
  await button('Library').click()
  await expect(button('Play Track 2')).toBeVisible()
  await button('Library').click()
  await button('Playlists').click()
  await page.getByText('Filtered', { exact: true }).click()
  await button('Show more').click()
  await expect(page.locator('.song')).toHaveCount(103)
  await expect(button('Play Track 2')).toHaveCount(0)
  await expect(button('Play Track 104')).toBeVisible()
})

test('long press opens the song menu to start selection, a scroll cancels the hold and bulk edits stay scoped', async ({
  page,
}) => {
  const button = await openLibrary(page, 3)
  const boxes = page.getByRole('checkbox')
  const rows = page.locator('.song strong')
  const first = button('Play Track 1')
  const pointer = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, clientY: 120 }
  await first.dispatchEvent('pointerdown', pointer)
  await first.dispatchEvent('pointermove', { ...pointer, clientY: 151 })
  await page.waitForTimeout(550)
  await first.dispatchEvent('pointercancel', pointer)
  await expect(boxes).toHaveCount(0)
  await first.dispatchEvent('pointerdown', pointer)
  const options = page.getByRole('dialog', { name: 'Song options' })
  await expect(options).toBeVisible()
  // Lifting the finger must neither close the menu nor play the song.
  await first.dispatchEvent('pointerup', pointer)
  await first.dispatchEvent('click', { detail: 1 })
  await options.dispatchEvent('click', { detail: 1 })
  await expect(options).toBeVisible()
  await options.getByText('Select songs').click()
  await expect(boxes.first()).toBeChecked()
  await expect(button('Now playing')).toHaveCount(0)
  await boxes.nth(2).tap()
  await button('Add to favorites').tap()
  await button('Library').click()
  await button('Favorites').click()
  await expect(rows).toHaveText(['Track 1', 'Track 3'])
  await button('Select').tap()
  await button('Select All').tap()
  await button('Add to playlist').tap()
  await button('New playlist').click()
  await page.getByPlaceholder('Playlist name').fill('Morning')
  await button('Create').click()
  await button('Select').tap()
  await button('Select All').tap()
  await button('More actions').tap()
  await page.getByRole('dialog').getByText('Add to queue').click()
  await expect(button('Now playing')).toContainText('Track 1')
  await button('Queue').click()
  await expect(page.getByRole('dialog').locator('.label strong')).toHaveText(['Track 1', 'Track 3'])
  await button('Close').click()
  await button('Select').tap()
  await boxes.nth(1).tap()
  await button('Remove from favorites').tap()
  await expect(rows).toHaveText(['Track 1'])
  await button('Library').tap()
  await button('Playlists').tap()
  await page.getByText('Morning', { exact: true }).click()
  await expect(rows).toHaveText(['Track 1', 'Track 3'])
  await button('Select').tap()
  await boxes.first().tap()
  await button('Remove from playlist').tap()
  await button('Confirm removal').click()
  await expect(rows).toHaveText(['Track 3'])
  await page.reload()
  await button('Library').tap()
  await expect(rows).toHaveCount(3)
  await button('Library').tap()
  await button('Favorites').tap()
  await expect(rows).toHaveText(['Track 1'])
  await button('Library').tap()
  await button('Playlists').tap()
  await page.getByText('Morning', { exact: true }).click()
  await expect(rows).toHaveText(['Track 3'])
})

test('Drive batches show progress, retry a failed track, skip saved files and remove only device copies', async ({
  page,
}) => {
  const calls: string[] = []
  await page.route('**/api/audio/*', (route) => {
    const request = route.request()
    const id = request.url().split('/').pop()!
    calls.push(request.method() + ' ' + id)
    if (id === '2' && calls.filter((c) => c === 'GET 2').length === 1)
      return route.fulfill({ status: 503 })
    return route.fulfill({ body: Buffer.alloc(100, Number(id)) })
  })
  const button = await openLibrary(page, 3, 'drive-fixture')
  const boxes = page.getByRole('checkbox')
  const dialog = page.getByRole('dialog', { name: 'Download manager' })
  await button('Select').tap()
  await boxes.first().tap()
  await boxes.nth(1).tap()
  await button('Download selected').tap()
  await expect(dialog.getByText('1 of 2 saved')).toBeVisible()
  await expect(dialog.getByRole('progressbar', { name: 'Download progress' })).toHaveAttribute(
    'value',
    '100',
  )
  await button('Retry Track 2').click()
  await expect(dialog.getByText('2 of 2 saved')).toBeVisible()
  await button('Close').tap()
  await button('Select').tap()
  await button('Select All').tap()
  await button('Download selected').tap()
  await expect(dialog.getByText('1 of 1 saved')).toBeVisible()
  await button('Clear finished').click()
  await button('Close').tap()
  await button('Library').tap()
  await button('Downloaded').tap()
  await expect(page.locator('.song')).toHaveCount(3)
  await button('Select').tap()
  await boxes.first().tap()
  await boxes.nth(2).tap()
  await button('Remove downloads').click()
  await expect(page.getByText(/stay in Google Drive/)).toBeVisible()
  await button('Confirm removal').click()
  await expect(page.locator('.song strong')).toHaveText(['Track 2'])
  await page.reload()
  await button('Library').tap()
  await expect(page.locator('.song')).toHaveCount(3)
  await button('Library').tap()
  await button('Downloaded').tap()
  await expect(page.locator('.song strong')).toHaveText(['Track 2'])
  expect(calls.sort()).toEqual(['GET 1', 'GET 2', 'GET 2', 'GET 3'])
})

test('Settings syncs once and reconnect resumes an offline request without duplicate scans', async ({
  page,
  context,
}) => {
  let scans = 0
  page.on('request', (request) => {
    if (request.url().includes('/api/library?')) scans++
  })
  await page.route('**/api/audio/*', (route) => route.fulfill({ body: Buffer.alloc(100) }))
  const button = await openLibrary(page, 2, 'reconnect-fixture')
  await expect(button('Sync')).toBeEnabled()
  expect(scans).toBe(1)
  await button('Settings').click()
  await button('Sync now').click()
  await expect.poll(() => scans).toBe(2)
  await expect(button('Sync now')).toBeEnabled()
  await expect(page.getByText(/^Last synced/)).toBeVisible()
  await button('Close').click()
  await context.setOffline(true)
  await expect(page.getByText(/^Offline ·/)).toBeVisible()
  await button('Options for Track 1').click()
  await button('Add to queue').click()
  await button('Queue').click()
  await expect(page.getByRole('dialog').getByLabel('Play Track 1')).toBeDisabled()
  await button('Close').click()
  await button('Options for Track 1').click()
  await button('Download').click()
  await expect(page.getByRole('dialog')).toContainText('Waiting for connection')
  await button('Close').click()
  await expect(button('Manage downloads')).toContainText('Waiting for connection')
  await context.setOffline(false)
  await expect(button('Manage downloads')).toContainText('Downloads complete')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await button('Settings').click()
  await expect(page.getByText('1 song, 100 B')).toBeVisible()
  expect(scans).toBe(3)
})

test('manager pauses a whole batch, resumes after reload and cancels queued work', async ({
  page,
}) => {
  let stalled = true
  const waiting: Array<() => void> = []
  await page.route('**/api/audio/*', async (route) => {
    if (stalled) await new Promise<void>((resolve) => waiting.push(resolve))
    await route.fulfill({ body: Buffer.alloc(100) })
  })
  const button = await openLibrary(page, 4, 'paused-fixture')
  await button('Select').click()
  await button('Select All').click()
  await button('Download selected').click()
  await expect.poll(() => waiting.length).toBe(2)
  await button('Pause all').click()
  await expect(page.getByRole('dialog').getByText('Paused · 0%', { exact: true })).toHaveCount(4)
  await button('Cancel Track 4').click()
  await expect(page.getByRole('dialog').getByText('0 of 3 saved')).toBeVisible()
  stalled = false
  waiting.forEach((release) => release())
  await button('Close').click()
  await page.reload()
  await button('Manage downloads').click()
  await expect(page.getByRole('dialog').getByText('Paused · 0%', { exact: true })).toHaveCount(3)
  await button('Resume all').click()
  await expect(page.getByRole('dialog').getByText('3 of 3 saved')).toBeVisible()
  await button('Close').click()
  await button('Library').click()
  await button('Downloaded').click()
  await expect(page.locator('.song strong')).toHaveText(['Track 1', 'Track 2', 'Track 3'])
})

async function swipe(page: Page, selector: string, dx: number, dy = 0) {
  const target = page.locator(selector).first()
  const from = { pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0 }
  await target.dispatchEvent('pointerdown', { ...from, clientX: 160, clientY: 300 })
  const to = { ...from, clientX: 160 + dx, clientY: 300 + dy }
  await target.dispatchEvent('pointermove', to)
  await target.dispatchEvent('pointerup', to)
}

test('swipes queue a song, change tracks and close Now Playing', async ({ page }) => {
  await page.route('**/api/audio/*', (route) => route.fulfill({ body: Buffer.alloc(100) }))
  const button = await openLibrary(page, 3, 'swipe-fixture')
  await swipe(page, '.song', 30)
  await expect(button('Now playing')).toHaveCount(0)
  await swipe(page, '.song', 90)
  await expect(button('Now playing')).toContainText('Track 1')
  await swipe(page, '.song:nth-child(2)', 90)
  await swipe(page, '.mini', -90)
  await expect(button('Now playing')).toContainText('Track 2')
  await swipe(page, '.mini', 90)
  await expect(button('Now playing')).toContainText('Track 1')
  await swipe(page, '.mini', 0, -90)
  const dialog = page.getByRole('dialog', { name: 'Now playing' })
  await expect(dialog).toBeVisible()
  await swipe(page, '.now-art', 0, 90)
  await expect(dialog).toHaveCount(0)
})

test('Home, albums and the downloaded filter lead to the same songs', async ({ page }) => {
  const button = await openLibrary(page, 8, 'browse-fixture')
  await button('Home').click()
  await expect(page.getByRole('heading', { name: 'New in your library' })).toBeVisible()
  await expect(page.locator('.song')).toHaveCount(6)
  await page.locator('.album-card').click()
  await expect(page.getByRole('heading', { name: 'Sessions' })).toBeVisible()
  await expect(page.locator('.song')).toHaveCount(8)
  await button('Downloaded only').click()
  await expect(page.locator('.song')).toHaveCount(0)
  await expect(page.getByText('Nothing here is downloaded yet.')).toBeVisible()
  await button('Albums').click()
  await expect(page.locator('.album-card')).toHaveCount(1)
  await button('Search').click()
  await button('Midnight').click()
  await expect(page.locator('.song')).toHaveCount(7)
})
