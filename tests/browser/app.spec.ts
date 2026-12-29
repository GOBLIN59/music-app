import { readFileSync } from 'node:fs'
import { expect, test, type TestInfo } from '@playwright/test'
import { execFileSync } from 'node:child_process'

test('only public shell and configuration status are available anonymously', async ({
  page,
  request,
}) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /Your music/ })).toBeVisible()
  await page.getByText('Continue with Google').click()
  await expect(page.getByText('Google sign-in isn’t configured')).toBeVisible()
  await page.getByText('Got it').click()
  await page.getByText('Private by design').click()
  await expect(page.getByText('Read-only Drive access')).toBeVisible()
  for (const path of ['/api/library', '/api/audio/unknown']) {
    const res = await request.get(path)
    expect(res.status()).toBe(401)
    expect(res.headers()['cache-control']).toContain('no-store')
  }
  expect((await request.post('/api/login')).status()).toBe(403)
  const callback = await request.get('/api/callback?code=invalid&state=no-session', {
    maxRedirects: 0,
  })
  expect(callback.headers().location).toBe('/?auth=state')
  const vars = await request.get('/.dev.vars')
  expect(vars.status()).toBe(404)
})

function decoderFiles(info: TestInfo) {
  // Temporary silence with embedded tags for decoder tests. Never bundled.
  return ['mp3', 'm4a'].map((ext, i) => {
    const filename = info.outputPath('audio.' + ext)
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-i',
      'public/icon-512.png',
      '-map',
      '0:a',
      '-map',
      '1:v',
      '-t',
      '32',
      '-c:a',
      i ? 'aac' : 'libmp3lame',
      '-c:v',
      'copy',
      '-disposition:v',
      'attached_pic',
      '-metadata',
      'title=Decoder ' + (i + 1),
      '-metadata',
      'artist=Audio test',
      '-metadata',
      'album=Codec checks',
      filename,
    ])
    return filename
  })
}

test('real browser import, tags, playback, seek, playlists, queue and offline restart', async ({
  page,
  context,
}, info) => {
  const files = decoderFiles(info)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.locator('input[type=file]').setInputFiles(files)
  await expect(page.getByText('Decoder 1')).toBeVisible()
  await expect(page.getByText('Decoder 2')).toBeVisible()
  await expect(page.locator('.song img')).toHaveCount(2)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Search').click()
  await page.getByRole('searchbox').fill('decoder 1')
  await expect(page.locator('.song')).toHaveCount(1)
  await button('Add to favorites').click()
  await button('Options for Decoder 1').click()
  await button('Add to playlist').click()
  await button('New playlist').click()
  await page.getByPlaceholder('Playlist name').fill('Browser test')
  await button('Create').click()
  await button('Library').click()
  await button('Playlists').click()
  await page.getByText('Browser test', { exact: true }).click()
  await expect(button('Play Decoder 1')).toBeVisible()
  await button('Library').click()
  await button('Favorites').click()
  await button('Play Decoder 1').click()
  await expect(button('Pause')).toBeVisible()
  await button('Now playing').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('slider').fill('12')
  await expect(page.getByText('0:12', { exact: true })).toBeVisible()
  await button('Repeat off').click()
  await expect(button('Repeat all')).toBeVisible()
  await button('Close').click()
  await button('Library').click()
  await button('Select').tap()
  const second = page.getByRole('checkbox', { name: /Decoder 2/ })
  await second.tap()
  await expect(button('Now playing')).toContainText('Decoder 1')
  await button('Now playing').click()
  await button('Song options').click()
  await page.getByRole('dialog', { name: 'Song options' }).getByText('Add to playlist').click()
  await page.getByText('Browser test', { exact: true }).click()
  await expect(dialog.getByRole('status')).toHaveText('Already in Browser test')
  await button('Close').click()
  await expect(second).toBeChecked()
  await button('Cancel').click()
  await button('Options for Decoder 2').click()
  await button('Play next').click()
  await button('Queue').click()
  await expect(dialog.getByText('Decoder 2')).toBeVisible()
  await button('Close').click()
  await context.setOffline(true)
  await page.reload()
  await expect(button('Now playing')).toBeVisible()
  await button('Now playing').click()
  await expect(page.getByText('0:12', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(dialog.getByText('0:13', { exact: true })).toBeVisible()
  // The offline session adds one play to the original, even after seeking.
  const plays = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('auren-local')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const prefs = db.transaction('settings').objectStore('settings').get('prefs')
          prefs.onerror = () => reject(prefs.error)
          prefs.onsuccess = () => resolve(prefs.result?.listening?.totals[0]?.plays)
          db.close()
        }
      }),
  )
  expect(plays).toBe(2)
  await button('Close').click()
  await button('Next').click()
  await expect(page.locator('.mini-title')).toContainText('Decoder 2')
  if (await page.evaluate(() => !!new Audio().canPlayType('audio/mp4; codecs="mp4a.40.2"'))) {
    await button('Now playing').click()
    await expect(dialog.getByText('0:01', { exact: true })).toBeVisible()
    await button('Close').click()
  }
  await button('Library').click()
  await button('Downloaded').click()
  await expect(page.locator('.song')).toHaveCount(2)
  await button('Select').tap()
  await page.getByRole('checkbox', { name: /Decoder 1/ }).tap()
  await button('Play selected').tap()
  await expect(button('Now playing')).toContainText('Decoder 1')
  await expect(button('Pause')).toBeVisible()
  await button('Queue').click()
  await expect(dialog.locator('.label strong')).toHaveText(['Decoder 1'])
  await button('Close').click()
  await button('Select').tap()
  await button('Select All').tap()
  await button('Shuffle selected').tap()
  await button('Queue').click()
  await expect(button('Shuffle queue')).toHaveAttribute('aria-pressed', 'true')
  await expect(dialog.locator('.label strong')).toHaveCount(2)
  await expect(dialog.getByText('Decoder 1')).toBeVisible()
  await expect(dialog.getByText('Decoder 2')).toBeVisible()
  expect(errors).toEqual([])
})

test('Drive downloads resume from the saved range and play after an offline restart', async ({
  page,
  context,
  browserName,
}, info) => {
  const files = decoderFiles(info).map((path) => readFileSync(path))
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const requests: string[] = []
  // WebKit bypasses Playwright's Drive fixtures once a service worker claims the page.
  // Let the real shell install after the transfers, before going offline.
  if (browserName === 'webkit')
    await page.addInitScript(() => {
      if (localStorage.getItem('scope')) return
      const sw = navigator.serviceWorker
      const register = sw.register.bind(sw)
      sw.register = async (...args) => {
        await new Promise<void>((resolve) =>
          window.addEventListener('downloads-complete', () => resolve(), { once: true }),
        )
        return register(...args)
      }
    })
  await page.route('**/api/status', (route) =>
    route.fulfill({
      json: { configured: true, account: { id: 'offline-fixture', email: 'test@example.org' } },
    }),
  )
  await page.route('**/api/library?*', (route) =>
    route.fulfill({
      json: {
        root: 'root',
        folders: [],
        tracks: files.map((file, i) => ({
          id: String(i),
          name: i ? 'second.m4a' : 'first.mp3',
          size: file.length,
          modified: '2026-01-01',
        })),
      },
    }),
  )
  await page.route('**/api/audio/*', (route) => {
    const id = route.request().url().split('/').pop()!
    const file = files[Number(id)]
    const range = route.request().headers().range
    if (range) {
      const [start, end] = range.slice(6).split('-')
      const last = end ? Number(end) : file.length - 1
      if (!end) requests.push(range)
      return route.fulfill({
        status: 206,
        headers: { 'Content-Range': 'bytes ' + start + '-' + last + '/' + file.length },
        body: file.subarray(Number(start), last + 1),
      })
    }
    return route.fulfill({ body: id === '0' ? file.subarray(0, 65536) : file })
  })
  await page.goto('/')
  await expect(button('Play Decoder 1')).toBeVisible()
  await expect(button('Play Decoder 2')).toBeVisible()
  await button('Library').tap()
  await button('Select').tap()
  await button('Select All').tap()
  await button('Download selected').tap()
  await button('Retry Decoder 1').click()
  await expect(page.getByRole('dialog').getByText('2 of 2 saved')).toBeVisible()
  expect(requests).toEqual(['bytes=65536-'])
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('downloads-complete'))
    await navigator.serviceWorker.ready
  })
  await context.setOffline(true)
  await page.reload()
  await button('Library').tap()
  await button('Downloaded').tap()
  await expect(page.locator('.song')).toHaveCount(2)
  await button('Play Decoder 1').click()
  await expect(button('Pause')).toBeVisible()
  await button('Now playing').click()
  await expect(page.getByText('0:01', { exact: true })).toBeVisible()

  const documentId = await page.evaluate(() => performance.timeOrigin)
  const status = page.waitForResponse('**/api/status')
  await context.setOffline(false)
  await status
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('0:02', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentId)
  if (await page.evaluate(() => !!new Audio().canPlayType('audio/mp4; codecs="mp4a.40.2"'))) {
    await page.getByRole('slider').fill('31')
    await expect(dialog.locator('.now-label strong')).toHaveText('Decoder 2')
    await expect(dialog.getByText('0:01', { exact: true })).toBeVisible()
  }
})
