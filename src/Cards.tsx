import { ArrowDownToLine, Heart } from 'lucide-react'
import type { Album } from './collections'
import { Cover } from './Playback'
import { mixes, type Mix } from './mixes'

const count = (n: number) => n + ' song' + (n === 1 ? '' : 's')

export function AlbumCards({
  albums,
  open,
  row = false,
}: {
  albums: Album[]
  open: (key: string) => void
  row?: boolean
}) {
  return (
    <div className={row ? 'card-row' : 'card-grid'}>
      {albums.map((album) => (
        <button className="album-card" key={album.key} onClick={() => open(album.key)}>
          <Cover large track={album.tracks.find((t) => t.artwork) || album.tracks[0]} />
          <strong className="truncate">{album.name}</strong>
          <span className="truncate">{album.artist}</span>
        </button>
      ))}
    </div>
  )
}

export function Shortcut({
  kind,
  title,
  total,
  open,
}: {
  kind: 'liked' | 'saved'
  title: string
  total: number
  open: () => void
}) {
  const Icon = kind === 'liked' ? Heart : ArrowDownToLine
  return (
    <button className={'shortcut shortcut-' + kind} onClick={open}>
      <span className="shortcut-art">
        <Icon size={20} fill={kind === 'liked' ? 'currentColor' : 'none'} />
      </span>
      <span className="min-w-0">
        <strong className="truncate">{title}</strong>
        <span>{count(total)}</span>
      </span>
    </button>
  )
}

export function MixArt({ mix }: { mix: Mix }) {
  const { Icon } = mixes[mix]
  return (
    <span className={'mix-art mix-' + mix} aria-hidden="true">
      <Icon />
    </span>
  )
}
