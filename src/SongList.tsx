import { Check, CircleArrowDown, Ellipsis, ListEnd } from 'lucide-react'
import { clock, type Track } from './model'
import type { Library } from './library'
import type { Player } from './player'
import { Cover, Label, Like } from './Playback'
import { DownloadStatus } from './DownloadPanel'
import type { useLongPress } from './Selection'
import { useSwipe } from './gestures'

type Props = {
  library: Library
  player: Player
  tracks: Track[]
  // Playback continues through this list, which may be longer than the rows shown.
  queue?: Track[]
  // Extra text after the artist, such as a play count.
  note?: (id: string) => string
  selection?: Set<string>
  press: ReturnType<typeof useLongPress>
  toggle: (id: string) => void
  menu: (track: Track) => void
}

export function SongList({
  library: lib,
  player: p,
  tracks,
  queue = tracks,
  note,
  selection,
  press,
  toggle,
  menu,
}: Props) {
  const swipe = useSwipe()
  return (
    <div className="songs">
      {tracks.map((track) => {
        const current = !selection && p.current?.id === track.id
        const unavailable = !navigator.onLine && !track.offline
        return (
          <div
            className={'song' + (current ? ' selected' : '') + (unavailable ? ' unavailable' : '')}
            key={track.id}
            {...(selection ? {} : swipe({ right: () => p.enqueue(track.id, false) }))}
          >
            <span className="swipe-hint" aria-hidden="true">
              <ListEnd size={20} />
            </span>
            <button
              className="song-info"
              {...press(track.id, !!selection)}
              role={selection ? 'checkbox' : undefined}
              aria-checked={selection?.has(track.id)}
              aria-label={selection ? track.title + ' by ' + track.artist : 'Play ' + track.title}
              onClick={() => {
                if (selection) toggle(track.id)
                else if (!navigator.onLine && !track.offline)
                  lib.notify('This song isn’t downloaded.')
                else
                  p.play(
                    queue,
                    queue.findIndex((t) => t.id === track.id),
                  )
              }}
            >
              {selection && (
                <span className="song-check">{selection.has(track.id) && <Check size={16} />}</span>
              )}
              <Cover track={track} />
              <Label track={track} note={note?.(track.id)}>
                {!lib.local && <DownloadStatus manager={lib.downloads} id={track.id} />}
              </Label>
              {current && (
                <span className={'wave' + (p.playing ? ' moving' : '')} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
              )}
              <span className="album truncate">{track.album}</span>
              {!lib.local && track.offline && (
                <CircleArrowDown size={15} className="saved" aria-label="Downloaded" />
              )}
              <span className="duration">{track.duration ? clock(track.duration) : ''}</span>
            </button>
            {!selection && (
              <>
                <Like
                  active={lib.prefs.favorites.includes(track.id)}
                  click={() => lib.favorite(track.id)}
                />
                <button
                  className="control"
                  aria-label={'Options for ' + track.title}
                  onClick={() => menu(track)}
                >
                  <Ellipsis size={20} />
                </button>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
