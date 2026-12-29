import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import {
  Download,
  Ellipsis,
  Heart,
  HeartMinus,
  ListEnd,
  ListPlus,
  MinusCircle,
  Play,
  Shuffle,
  Trash2,
  X,
} from 'lucide-react'
import type { Library } from './library'
import type { Playlist, Track } from './model'
import type { Player } from './player'
import { Modal } from './shared'

export function useLongPress(enter: (id: string) => void) {
  const press = useRef<{ timer: number; x: number; y: number } | undefined>(undefined)
  const held = useRef(false)
  function cancel() {
    clearTimeout(press.current?.timer)
    press.current = undefined
  }
  useEffect(() => cancel, [])
  return (id: string, selecting: boolean) => ({
    onPointerDown(e: PointerEvent) {
      cancel()
      held.current = false
      if (selecting || !e.isPrimary || e.button !== 0) return
      const timer = window.setTimeout(() => {
        held.current = true
        enter(id)
      }, 480)
      press.current = { timer, x: e.clientX, y: e.clientY }
    },
    onPointerMove(e: PointerEvent) {
      const point = press.current
      if (point && Math.hypot(e.clientX - point.x, e.clientY - point.y) > 10) cancel()
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture(e: React.MouseEvent) {
      if (held.current && e.detail) {
        e.preventDefault()
        e.stopPropagation()
      }
      held.current = false
    },
  })
}

type SelectionProps = {
  library: Library
  player: Player
  list: Track[]
  ids: string[]
  playlist?: Playlist
  downloadsPage: boolean
  setSelection: (ids?: Set<string>) => void
  choose: () => void
  download: () => void
}

export function SelectionBar({
  library: lib,
  player,
  list,
  ids,
  playlist,
  downloadsPage,
  setSelection,
  choose,
  download,
}: SelectionProps) {
  const [sheet, show] = useState<'more' | 'downloads' | 'playlist'>()
  const header = useRef<HTMLDivElement>(null)
  const actions = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Reveal the selection and the first rows on short screens, including landscape.
    function reveal() {
      const top = header.current!.getBoundingClientRect()
      const bottom = actions.current!.getBoundingClientRect().top
      const checked = document
        .querySelector('.song-info[aria-checked="true"]')
        ?.getBoundingClientRect()
      if (top.bottom + 150 > bottom && top.top > 12) window.scrollBy(0, top.top - 12)
      else if (checked && checked.top < window.innerHeight && checked.bottom > bottom)
        window.scrollBy(0, checked.bottom - bottom + 8)
    }
    reveal()
    window.addEventListener('orientationchange', reveal)
    return () => window.removeEventListener('orientationchange', reveal)
  }, [])
  const close = () => show(undefined)
  const exit = () => setSelection(undefined)
  const empty = !ids.length
  const selected = new Set(ids)
  const liked = lib.prefs.favorites.filter((id) => selected.has(id)).length
  const saved = ids.filter((id) => lib.tracks.get(id)?.offline)
  const allLiked = !empty && liked === ids.length
  const canRemove = saved.length > 0 && (!lib.local || downloadsPage)
  const canDownload = !lib.local && saved.length < ids.length
  const removeAction = downloadsPage ? 'downloads' : playlist ? 'playlist' : undefined
  const label = lib.local ? 'Remove local copies' : 'Remove downloads'
  const play = (mix: boolean) => {
    player.play(lib.resolve(ids), mix ? Math.floor(Math.random() * ids.length) : 0, mix)
    exit()
  }
  async function favorite(add: boolean) {
    const changed = lib.setFavorites(ids, add)
    if (!(await lib.saved)) return close()
    lib.notify(
      (add ? 'Added ' : 'Removed ') + changed + (add ? ' to Favorites' : ' from Favorites'),
    )
    exit()
  }
  const removePlaylist = (
    <button onClick={() => show('playlist')} className="destructive">
      <MinusCircle /> Remove from playlist
    </button>
  )
  const removeCopies = (
    <button onClick={() => show('downloads')} className="destructive">
      <Trash2 /> {label}
    </button>
  )
  return (
    <>
      <div ref={header} className="selection-bar" role="group" aria-label="Song selection">
        <h2 aria-live="polite">{ids.length} selected</h2>
        <button
          disabled={ids.length === list.length}
          onClick={() => setSelection(new Set(list.map((t) => t.id)))}
        >
          Select All
        </button>
        <button disabled={empty} onClick={() => setSelection(new Set())}>
          Deselect All
        </button>
        <button className="control" aria-label="Cancel" onClick={exit}>
          <X size={20} />
        </button>
      </div>
      <div ref={actions} className="bulk-actions" role="group" aria-label="Selected song actions">
        <button aria-label="Play selected" disabled={empty} onClick={() => play(false)}>
          <Play fill="currentColor" /> Play
        </button>
        <button aria-label="Shuffle selected" disabled={empty} onClick={() => play(true)}>
          <Shuffle /> Shuffle
        </button>
        <button aria-label="Add to playlist" disabled={empty} onClick={choose}>
          <ListPlus /> Playlist
        </button>
        {removeAction ? (
          <button
            disabled={empty || (downloadsPage && !canRemove)}
            aria-label={downloadsPage ? label : 'Remove from playlist'}
            onClick={() => show(removeAction)}
          >
            <MinusCircle /> Remove
          </button>
        ) : lib.local ? (
          <button
            disabled={empty}
            aria-label={allLiked ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => favorite(!allLiked)}
          >
            {allLiked ? <HeartMinus /> : <Heart />} {allLiked ? 'Unfavorite' : 'Favorite'}
          </button>
        ) : (
          <button aria-label="Download selected" disabled={!canDownload} onClick={download}>
            <Download /> Download
          </button>
        )}
        <button disabled={empty} aria-label="More actions" onClick={() => show('more')}>
          <Ellipsis /> More
        </button>
      </div>
      {sheet === 'more' && (
        <Modal title={ids.length + ' selected'} close={close}>
          <div className="menu">
            <button
              disabled={empty}
              onClick={() => {
                player.enqueue(ids)
                exit()
              }}
            >
              <ListEnd /> Add to queue
            </button>
            {liked < ids.length && (
              <button onClick={() => favorite(true)}>
                <Heart /> Add to favorites
              </button>
            )}
            {liked > 0 && (
              <button onClick={() => favorite(false)}>
                <HeartMinus /> Remove from favorites
              </button>
            )}
            {canDownload && (
              <button onClick={download}>
                <Download /> Download selected
              </button>
            )}
            {canRemove && removeCopies}
            {playlist && !empty && removePlaylist}
          </div>
        </Modal>
      )}
      {(sheet === 'downloads' || sheet === 'playlist') && (
        <Modal title={sheet === 'playlist' ? 'Remove from playlist?' : label + '?'} close={close}>
          <p className="detail">
            {sheet === 'playlist'
              ? 'Remove ' +
                ids.length +
                (ids.length === 1 ? ' song' : ' songs') +
                ' from “' +
                playlist?.name +
                '”? Your library and other playlists will stay intact.'
              : lib.local
                ? 'Remove ' +
                  saved.length +
                  (saved.length === 1 ? ' imported copy' : ' imported copies') +
                  ' from this browser’s library? Your original files stay untouched.'
                : 'Remove ' +
                  saved.length +
                  (saved.length === 1 ? ' download' : ' downloads') +
                  ' from this device? Your files stay in Google Drive, your library and playlists.'}
          </p>
          <button
            className="primary mt-6 w-full"
            disabled={sheet === 'playlist' ? empty : !saved.length}
            onClick={async () => {
              if (sheet === 'playlist' && playlist) {
                lib.removeFromPlaylist(playlist.id, ids)
                if (!(await lib.saved)) return close()
                lib.notify('Removed ' + ids.length + ' from ' + playlist.name)
              } else if (sheet === 'downloads') await lib.removeDownloads(saved)
              exit()
            }}
          >
            Confirm removal
          </button>
        </Modal>
      )}
    </>
  )
}
