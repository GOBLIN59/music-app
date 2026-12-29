import { useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import {
  FolderPlus,
  Heart,
  House,
  LibraryBig,
  Search,
  Play,
  Shuffle,
  Settings,
  RefreshCw,
  CircleArrowDown,
  Plus,
  ArrowLeft,
  Trash2,
  ArrowDownToLine,
  ListPlus,
  ListChecks,
  ListEnd,
  ListStart,
  Disc3,
  LoaderCircle,
  ChevronRight,
  Music2,
  Pencil,
  MinusCircle,
} from 'lucide-react'
import { search, type Playlist, type Track } from './model'
import { albums, artists, dailyMix } from './collections'
import { AlbumCards, MixArt, Shortcut } from './Cards'
import { mixes, mixKeys, type Mix } from './mixes'
import { mostPlayed } from './listening'
import { SettingsSheet } from './Settings'
import { SleepSheet } from './SleepTimer'
import { SongList } from './SongList'
import type { Library } from './library'
import type { Player } from './player'
import { Cover, Label, Playback, QueueList } from './Playback'
import { SelectionBar, useLongPress } from './Selection'
import { DownloadPanel, DownloadSummary } from './DownloadPanel'
import { Brand, Guide, login, Modal, type GuideName } from './shared'

const pages = [
  ['Home', House],
  ['Search', Search],
  ['Library', LibraryBig],
] as const
type Page = (typeof pages)[number][0]
const views = ['Songs', 'Favorites', 'Downloaded', 'Playlists', 'Albums'] as const
type View = (typeof views)[number]
type Sheet =
  | 'downloads'
  | 'settings'
  | 'queue'
  | 'sleep'
  | 'menu'
  | 'choose'
  | 'playlist'
  | 'delete'
  | 'exit'
  | 'remove'
  | GuideName
type Props = {
  library: Library
  player: Player
  onExit: (clear: boolean) => void
}
const count = (n: number) => n + ' song' + (n === 1 ? '' : 's')

export function Music({ library: lib, player: p, onExit }: Props) {
  useSyncExternalStore(lib.drive.subscribe, lib.drive.snapshot)
  const { online, connected, checking } = lib.drive
  const version = useSyncExternalStore(lib.subscribe, lib.snapshot)
  const [page, setPage] = useState<Page>('Home')
  const [view, setView] = useState<View>('Songs')
  const [picked, pick] = useState<string>()
  const [albumKey, openKey] = useState<string>()
  const [mix, pickMix] = useState<Mix>()
  const [savedOnly, setSavedOnly] = useState(false)
  const [term, setTerm] = useState('')
  const [sheet, show] = useState<Sheet>()
  const [menuId, setMenuId] = useState<string>()
  const [selection, setSelection] = useState<Set<string>>()
  const press = useLongPress((id) => {
    setMenuId(id)
    show('menu')
  })
  const [expanded, expand] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState(false)
  const [limit, setLimit] = useState(100)
  const picker = useRef<HTMLInputElement>(null)
  const { favorites, playlists } = lib.prefs
  const playlist = playlists.find((x) => x.id === picked)
  const item = menuId ? lib.tracks.get(menuId) : undefined
  // Tag and download updates replace records without changing their order.
  const orderedIds = useMemo(
    () =>
      [...lib.tracks.values()]
        .sort((a, b) => b.modified.localeCompare(a.modified))
        .map((t) => t.id),
    [lib.tracks, lib.tracks.size],
  )
  const { all, offline } = useMemo(() => {
    const all = lib.resolve(orderedIds)
    return { all, offline: all.filter((t) => t.offline) }
  }, [lib, orderedIds, version])
  const allAlbums = useMemo(() => albums(all), [all])
  const album = allAlbums.find((x) => x.key === albumKey)
  const detail = !!(playlist || album || mix)
  const recentAlbums = allAlbums.slice(0, 10)
  const names = useMemo(() => artists(all).slice(0, 20), [all])
  const rediscover = useMemo(
    () => (all.length > 12 ? dailyMix(all.slice(6), 5, new Date().toDateString()) : []),
    [all],
  )
  // Listening history changes the library version, which refreshes every mix.
  const history = useMemo(
    () =>
      Object.fromEntries(mixKeys.map((key) => [key, mixes[key].tracks(lib)])) as Record<
        Mix,
        Track[]
      >,
    [lib, version, page, mix],
  )
  const plays = useMemo(
    () => new Map(mostPlayed(lib).map((row) => [row.track.id, row.plays])),
    [lib, version],
  )
  const playNote = (id: string) => {
    const n = plays.get(id) || 0
    return n + (n === 1 ? ' play' : ' plays')
  }
  const list = useMemo(() => {
    const keep = (tracks: Track[]) => (savedOnly ? tracks.filter((t) => t.offline) : tracks)
    if (playlist) return keep(lib.resolve(playlist.songs))
    if (album) return keep(album.tracks)
    if (mix) return keep(history[mix])
    if (page === 'Search') return search(all, term)
    if (page === 'Library' && view === 'Favorites') return lib.resolve(favorites)
    if (page === 'Library' && view === 'Downloaded') return offline
    return all
  }, [lib, all, offline, playlist, album, mix, history, savedOnly, page, view, term, favorites])
  const isLists = page === 'Library' && !detail && view === 'Playlists'
  const isAlbums = page === 'Library' && !detail && view === 'Albums'
  const isHome = page === 'Home'
  // Use the whole result set in display order, independent of tap order and Show more.
  const selectedIds = selection ? list.filter((t) => selection.has(t.id)).map((t) => t.id) : []
  const songsToAdd = menuId ? (item ? [item.id] : []) : selectedIds
  const allowSync = connected && !lib.local
  const active = useSyncExternalStore(p.subscribe, () => p.current?.id + '-' + p.playing)
  const busy = !!lib.syncStatus
  const close = () => {
    show(undefined)
    setMenuId(undefined)
  }
  const reset = () => {
    pick(undefined)
    openKey(undefined)
    pickMix(undefined)
    setSavedOnly(false)
    setSelection(undefined)
    setTerm('')
    setLimit(100)
    close()
    window.scrollTo(0, 0)
  }
  const navigate = (next: Page, nextView: View = 'Songs') => {
    setPage(next)
    setView(nextView)
    reset()
  }
  const openPlaylist = (id: string) => {
    navigate('Library', 'Playlists')
    pick(id)
  }
  const openAlbum = (key: string) => {
    navigate('Library', 'Albums')
    openKey(key)
  }
  const openMix = (key: Mix) => {
    navigate('Library', 'Playlists')
    pickMix(key)
  }
  function menu(t: Track) {
    setMenuId(t.id)
    show('menu')
  }
  function toggleTrack(id: string) {
    const next = new Set(selection)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelection(next)
  }
  function startSelecting(id: string) {
    // Home has no selection bar, so move to the song list first.
    if (isHome) navigate('Library')
    setSelection(new Set([id]))
    close()
  }
  function download(ids: string[]) {
    if (!menuId) setSelection(undefined)
    setMenuId(undefined)
    lib.downloads.enqueue(ids)
    show('downloads')
  }
  async function addTo(existing?: Playlist) {
    if (!songsToAdd.length && (menuId || selection)) {
      lib.notify('The selected songs are no longer available.')
      close()
      return
    }
    const pl = existing ?? lib.createPlaylist(name.trim(), songsToAdd)
    const added = existing ? lib.addToPlaylist(pl.id, songsToAdd) : pl.songs.length
    const skipped = songsToAdd.length - added
    if (!(await lib.saved)) {
      close()
      return
    }
    if (!songsToAdd.length) lib.notify('Playlist created')
    else if (!added) lib.notify('Already in ' + pl.name)
    else if (menuId) lib.notify('Added to ' + pl.name)
    else {
      const summary = 'Added ' + count(added) + ' to ' + pl.name
      lib.notify(skipped ? summary + ' · ' + skipped + ' already there' : summary)
    }
    if (!menuId) setSelection(undefined)
    close()
  }
  function create(edit = false) {
    setName(edit ? playlist?.name || '' : '')
    setEditing(edit)
    show('playlist')
  }
  async function submit() {
    if (!name.trim()) return
    if (!editing) return addTo()
    lib.update(({ playlists }) => ({
      playlists: playlists.map((x) => (x.id === picked ? { ...x, name: name.trim() } : x)),
    }))
    await lib.saved
    close()
  }
  const connect = () => login(() => show('setup'), lib.notify)
  const add = (
    <button className="secondary" disabled={busy} onClick={() => picker.current?.click()}>
      <Plus size={18} />
      Add files
    </button>
  )
  const sync = (
    <button
      className="secondary"
      disabled={busy || checking || !online}
      onClick={() => void lib.sync()}
    >
      <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
      Sync
    </button>
  )
  const newPlaylist = (
    <button className={sheet === 'choose' ? 'secondary' : 'primary'} onClick={() => create()}>
      <Plus size={19} />
      New playlist
    </button>
  )
  const cards = (isLists || sheet === 'choose' ? playlists : []).map((pl) => {
    const tracks = lib.resolve(pl.songs)
    return (
      <button
        className="playlist-row"
        key={pl.id}
        onClick={() => (sheet === 'choose' ? addTo(pl) : openPlaylist(pl.id))}
      >
        <Cover track={tracks[0]} />
        <div className="grow min-w-0">
          <h3 className="truncate">{pl.name}</h3>
          <p>{count(tracks.length)}</p>
        </div>
        <ChevronRight size={19} />
      </button>
    )
  })
  const blank = lib.local
    ? 'Add MP3 and M4A files from this device.'
    : 'Upload MP3 or M4A files to My Music in Google Drive, then tap Sync.'
  const emptyText = detail
    ? savedOnly
      ? 'Nothing here is downloaded yet.'
      : mix
        ? mixes[mix].empty
        : 'Tap Select in Library or Search, then choose Add to playlist.'
    : page === 'Search'
      ? term
        ? 'Try a different song, artist or album.'
        : blank
      : view === 'Favorites'
        ? 'Tap the heart on any song to keep it here.'
        : view === 'Downloaded'
          ? 'Choose Download in a song’s menu to keep it on this device.'
          : view === 'Playlists'
            ? 'Create a playlist to collect songs for any mood.'
            : view === 'Albums'
              ? 'Songs with an album tag are grouped here.'
              : blank
  const empty = (
    <div className="empty">
      {busy ? (
        <LoaderCircle className="animate-spin" size={32} />
      ) : isLists ? (
        <FolderPlus size={34} />
      ) : (
        <Disc3 size={34} />
      )}
      <h2>
        {busy
          ? lib.syncStatus
          : isLists
            ? 'No playlists yet'
            : isAlbums
              ? 'No albums yet'
              : page === 'Search' && term
                ? 'No matches'
                : mix
                  ? 'Nothing here yet'
                  : 'No songs yet'}
      </h2>
      {!busy && <p className="detail">{emptyText}</p>}
      {!busy && !detail && (isHome || (page === 'Library' && view === 'Songs'))
        ? lib.local
          ? add
          : allowSync
            ? sync
            : null
        : null}
    </div>
  )
  const songs = (tracks: Track[], queue?: Track[], note?: (id: string) => string) => (
    <SongList
      note={note}
      library={lib}
      player={p}
      tracks={tracks}
      queue={queue}
      selection={selection}
      press={press}
      toggle={toggleTrack}
      menu={menu}
    />
  )
  const shuffleAll = (tracks: Track[]) =>
    p.play(tracks, Math.floor(Math.random() * tracks.length), true)
  const home = !all.length ? (
    empty
  ) : (
    <>
      <div className="shortcuts">
        <Shortcut
          kind="liked"
          title="Favorites"
          total={lib.resolve(favorites).length}
          open={() => navigate('Library', 'Favorites')}
        />
        <Shortcut
          kind="saved"
          title="On this device"
          total={offline.length}
          open={() => navigate('Library', 'Downloaded')}
        />
        {playlists.slice(0, 4).map((pl) => {
          const tracks = lib.resolve(pl.songs)
          return (
            <button className="shortcut" key={pl.id} onClick={() => openPlaylist(pl.id)}>
              <Cover track={tracks[0]} />
              <span className="min-w-0">
                <strong className="truncate">{pl.name}</strong>
                <span>{count(tracks.length)}</span>
              </span>
            </button>
          )
        })}
      </div>
      <button className="primary shuffle-all" onClick={() => shuffleAll(all)}>
        <Shuffle size={17} />
        Shuffle everything
      </button>
      {!!history.recent.length && (
        <>
          <section>
            <div className="section-head">
              <h2>Recently played</h2>
              <button onClick={() => openMix('recent')}>Show all</button>
            </div>
            {songs(history.recent.slice(0, 4), history.recent)}
          </section>
          <section>
            <h2>Made for you</h2>
            <div className="card-row">
              {mixKeys
                .filter((key) => key !== 'recent' && history[key].length)
                .map((key) => (
                  <button className="album-card" key={key} onClick={() => openMix(key)}>
                    <MixArt mix={key} />
                    <strong className="truncate">{mixes[key].title}</strong>
                    <span className="truncate">{count(history[key].length)}</span>
                  </button>
                ))}
            </div>
          </section>
        </>
      )}
      {!!recentAlbums.length && (
        <section>
          <h2>Recent albums</h2>
          <AlbumCards albums={recentAlbums} open={openAlbum} row />
        </section>
      )}
      <section>
        <h2>New in your library</h2>
        {songs(all.slice(0, 6), all)}
      </section>
      {!history.recent.length && !!rediscover.length && (
        <section>
          <h2>Play something older</h2>
          {songs(rediscover)}
        </section>
      )}
    </>
  )
  const total = count(list.length)
  const size =
    page === 'Library' && !detail && view === 'Downloaded'
      ? ' · ' + (offline.reduce((sum, t) => sum + t.size, 0) / 1048576).toFixed(1) + ' MB'
      : ''
  const tone = { '--tone': list.find((t) => t.color)?.color || '#4b3a75' } as CSSProperties
  const status =
    lib.syncStatus ||
    (lib.local
      ? ''
      : !online
        ? 'Offline'
        : checking
          ? 'Checking Drive…'
          : connected
            ? ''
            : 'Disconnected')
  return (
    <div
      className={'workspace' + (p.current ? ' has-player' : '') + (selection ? ' selecting' : '')}
      data-active={active}
    >
      <aside>
        <Brand />
        <nav aria-label="Main">
          {pages.map(([label, Icon]) => (
            <button
              key={label}
              aria-current={page === label ? 'page' : undefined}
              onClick={() => navigate(label)}
            >
              <Icon size={23} />
              {label}
            </button>
          ))}
        </nav>
        <button className="settings-link" onClick={() => show('settings')}>
          <Settings size={20} />
          Settings
        </button>
      </aside>
      <main className="library">
        <header>
          {detail ? (
            <button
              className="back-link"
              onClick={() => navigate('Library', album ? 'Albums' : 'Playlists')}
            >
              <ArrowLeft size={18} />
              {album ? 'Albums' : 'Playlists'}
            </button>
          ) : (
            <h1>{page}</h1>
          )}
          <span className="status">{status}</span>
          {lib.local ? (
            add
          ) : allowSync ? (
            sync
          ) : checking ? null : (
            <button className="secondary" onClick={connect}>
              Reconnect
            </button>
          )}
          <button aria-label="Settings" className="circle" onClick={() => show('settings')}>
            <Settings size={20} />
          </button>
        </header>
        {page === 'Library' && !detail && (
          <div className="chips" role="group" aria-label="Library filters">
            {views.map((name) => (
              <button
                key={name}
                aria-pressed={view === name}
                onClick={() => navigate('Library', name)}
              >
                {name}
              </button>
            ))}
          </div>
        )}
        {page === 'Search' && (
          <label className="search">
            <Search size={20} />
            <input
              type="search"
              autoFocus
              aria-label="Search your music"
              placeholder="Songs, artists, albums or folders"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value)
                if (selection) setSelection(new Set())
                setLimit(100)
              }}
            />
          </label>
        )}
        {!lib.local && <DownloadSummary manager={lib.downloads} open={() => show('downloads')} />}
        {!online && !lib.local && (
          <p className="notice">Offline · {count(offline.length)} saved on this device</p>
        )}
        {lib.error && (
          <p className="notice" role="alert">
            {lib.error}
          </p>
        )}
        {!connected && !checking && !lib.local && online && (
          <p className="notice">Reconnect Google Drive to stream and sync your music.</p>
        )}
        {detail && (
          <section className="collection" style={tone}>
            {mix ? (
              <MixArt mix={mix} />
            ) : (
              <Cover large track={list.find((t) => t.artwork) || list[0]} />
            )}
            <div className="min-w-0">
              <h1>{mix ? mixes[mix].title : playlist?.name || album?.name}</h1>
              {mix && <p className="detail">{mixes[mix].blurb}</p>}
              <p className="detail">{album ? album.artist + ' · ' + total : total}</p>
            </div>
          </section>
        )}
        {!isHome && !isLists && !isAlbums && (page !== 'Search' || term || selection) && (
          <div className="actions">
            {!selection && !!list.length && (
              <>
                <button className="primary" onClick={() => p.play(list, 0, false)}>
                  <Play size={17} fill="currentColor" />
                  Play
                </button>
                <button className="secondary" onClick={() => shuffleAll(list)}>
                  <Shuffle size={17} />
                  Shuffle
                </button>
              </>
            )}
            {!selection && detail && !lib.local && (
              <button
                className="circle toggle"
                aria-label="Downloaded only"
                aria-pressed={savedOnly}
                onClick={() => setSavedOnly(!savedOnly)}
              >
                <CircleArrowDown size={19} />
              </button>
            )}
            {!selection && playlist && (
              <>
                <button
                  className="circle"
                  aria-label="Rename playlist"
                  onClick={() => create(true)}
                >
                  <Pencil size={17} />
                </button>
                <button
                  className="circle"
                  aria-label="Delete playlist"
                  onClick={() => show('delete')}
                >
                  <Trash2 size={17} />
                </button>
              </>
            )}
            {!selection && !!list.length && (
              <button
                className="circle select"
                aria-label="Select"
                onClick={() => setSelection(new Set())}
              >
                <ListChecks size={20} />
              </button>
            )}
          </div>
        )}
        {!detail &&
          !isLists &&
          !isAlbums &&
          !isHome &&
          !selection &&
          !!list.length &&
          (page !== 'Search' || term) && (
            <p className="total">
              {total}
              {size}
            </p>
          )}
        {selection && (
          <SelectionBar
            library={lib}
            player={p}
            list={list}
            ids={selectedIds}
            playlist={playlist}
            downloadsPage={page === 'Library' && view === 'Downloaded' && !detail}
            setSelection={setSelection}
            choose={() => show('choose')}
            download={() => download(selectedIds)}
          />
        )}
        {page === 'Search' && !term && !selection && !!all.length && (
          <>
            {!!recentAlbums.length && (
              <section>
                <h2>Browse albums</h2>
                <AlbumCards albums={recentAlbums} open={openAlbum} row />
              </section>
            )}
            {!!names.length && (
              <section>
                <h2>Artists</h2>
                <div className="chips">
                  {names.map((artist) => (
                    <button key={artist} onClick={() => setTerm(artist)}>
                      {artist}
                    </button>
                  ))}
                </div>
              </section>
            )}
            <h2>All songs</h2>
          </>
        )}
        {isLists && (
          <section aria-label="Made by Auren" className="mix-list">
            {mixKeys.map((key) => (
              <button className="playlist-row" key={key} onClick={() => openMix(key)}>
                <MixArt mix={key} />
                <div className="grow min-w-0">
                  <h3 className="truncate">{mixes[key].title}</h3>
                  <p>{count(history[key].length)}</p>
                </div>
                <ChevronRight size={19} />
              </button>
            ))}
            <h2>Your playlists</h2>
          </section>
        )}
        {isHome ? (
          home
        ) : isLists ? (
          playlists.length ? (
            <>
              <div className="actions">{newPlaylist}</div>
              <div>{cards}</div>
            </>
          ) : (
            <>
              {empty}
              <div className="actions center">{newPlaylist}</div>
            </>
          )
        ) : isAlbums ? (
          allAlbums.length ? (
            <>
              <AlbumCards albums={allAlbums.slice(0, limit)} open={openAlbum} />
              {limit < allAlbums.length && (
                <button className="secondary mt-5" onClick={() => setLimit(limit + 100)}>
                  Show more
                </button>
              )}
            </>
          ) : (
            empty
          )
        ) : list.length ? (
          <>
            {songs(list.slice(0, limit), list, mix === 'most' ? playNote : undefined)}
            {limit < list.length && (
              <button className="secondary mt-5" onClick={() => setLimit(limit + 100)}>
                Show more
              </button>
            )}
          </>
        ) : (
          empty
        )}
        <input
          hidden
          type="file"
          ref={picker}
          aria-label="Import music"
          multiple
          accept=".mp3,.m4a,audio/mpeg,audio/mp4"
          onChange={(e) => {
            void lib.add(Array.from(e.target.files || []))
            e.target.value = ''
            navigate('Library')
          }}
        />
      </main>
      <Playback
        player={p}
        open={() => expand(true)}
        close={() => expand(false)}
        expanded={expanded}
        queue={() => show('queue')}
        sleep={() => show('sleep')}
        menu={menu}
      />
      {sheet === 'downloads' && <DownloadPanel library={lib} close={close} />}
      {sheet === 'queue' && <QueueList player={p} close={close} />}
      {sheet === 'menu' && item && (
        <Modal title="Song options" close={close}>
          <div className="flex gap-3 items-center">
            <Cover track={item} />
            <Label track={item} />
          </div>
          <p className="detail mb-4">
            {item.folder} · {item.name.split('.').at(-1)?.toUpperCase()} ·{' '}
            {(item.size / 1048576).toFixed(1)} MB
          </p>
          <div className="menu">
            {!selection && !expanded && (
              <button onClick={() => startSelecting(item.id)}>
                <ListChecks />
                Select songs
              </button>
            )}
            <button
              onClick={() => {
                lib.favorite(item.id)
                close()
              }}
            >
              <Heart fill={favorites.includes(item.id) ? 'currentColor' : 'none'} />
              {favorites.includes(item.id) ? 'Remove from favorites' : 'Add to favorites'}
            </button>
            <button
              onClick={() => {
                p.enqueue(item.id, true)
                close()
              }}
            >
              <ListStart />
              Play next
            </button>
            <button
              onClick={() => {
                p.enqueue(item.id, false)
                close()
              }}
            >
              <ListEnd />
              Add to queue
            </button>
            <button onClick={() => show('choose')}>
              <ListPlus />
              Add to playlist
            </button>
            {playlist?.songs.includes(item.id) && (
              <button
                onClick={async () => {
                  lib.removeFromPlaylist(playlist.id, [item.id])
                  await lib.saved
                  close()
                }}
              >
                <MinusCircle />
                Remove from playlist
              </button>
            )}
            <button onClick={() => (item.offline ? show('remove') : download([item.id]))}>
              {item.offline ? (
                <>
                  <Trash2 />
                  {lib.local ? 'Remove from device' : 'Remove download'}
                </>
              ) : (
                <>
                  <ArrowDownToLine />
                  {lib.downloads.jobs.has(item.id) ? 'Manage downloads' : 'Download'}
                </>
              )}
            </button>
          </div>
        </Modal>
      )}
      {sheet === 'choose' && (
        <Modal title="Add to playlist" close={close}>
          {!menuId && <p className="detail mb-4">{count(songsToAdd.length)} selected</p>}
          <div className="mb-4">{newPlaylist}</div>
          {cards}
        </Modal>
      )}
      {sheet === 'playlist' && (
        <Modal title={editing ? 'Rename playlist' : 'New playlist'} close={close}>
          {selection && !menuId && (
            <p className="detail mb-4">{count(selectedIds.length)} selected</p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <label className="search flex items-center gap-3 mb-5">
              <Music2 size={20} />
              <input
                required
                autoFocus
                maxLength={80}
                placeholder="Playlist name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button disabled={!name.trim()} className="primary w-full">
              {editing ? 'Save' : 'Create'}
            </button>
          </form>
        </Modal>
      )}
      {sheet === 'sleep' && <SleepSheet player={p} close={close} />}
      {sheet === 'settings' && (
        <SettingsSheet
          library={lib}
          close={close}
          connect={connect}
          guide={show}
          downloads={() => show('downloads')}
          exit={() => show('exit')}
          leave={() => onExit(false)}
        />
      )}
      {(sheet === 'privacy' || sheet === 'install' || sheet === 'setup') && (
        <Guide name={sheet} close={close} />
      )}
      {(sheet === 'delete' || sheet === 'exit' || sheet === 'remove') && (
        <Modal
          title={
            sheet === 'delete'
              ? 'Delete playlist?'
              : sheet === 'remove'
                ? lib.local
                  ? 'Remove song?'
                  : 'Remove download?'
                : lib.local
                  ? 'Clear local library?'
                  : 'Sign out?'
          }
          close={close}
        >
          <p className="detail">
            {sheet === 'delete'
              ? 'Your songs will stay in the library.'
              : sheet === 'remove'
                ? lib.local
                  ? 'This removes the imported copy from this browser.'
                  : 'Only the saved copy on this device will be removed. Your Google Drive file stays untouched.'
                : 'This clears this library’s downloads, playlists, favorites and queue on this device. Your original files stay untouched.'}
          </p>
          <button
            className="primary mt-6 w-full"
            onClick={async () => {
              if (sheet === 'delete') {
                lib.update(({ playlists }) => ({
                  playlists: playlists.filter((pl) => pl.id !== picked),
                }))
                if (await lib.saved) navigate('Library', 'Playlists')
              } else if (sheet === 'remove') {
                if (item) await lib.removeDownloads([item.id])
              } else if (sheet === 'exit') void onExit(true)
              close()
            }}
          >
            Confirm
          </button>
        </Modal>
      )}
      {lib.note && !expanded && (
        <div className="toast" role="status">
          {lib.note}
        </div>
      )}
    </div>
  )
}
