import { memo, useState } from 'react';
import { Check, Film, Heart, ImageOff } from 'lucide-react';
import type { MediaItem } from '../shared/types.ts';
import { formatDuration } from '../utils/format.ts';

interface MediaTileProps {
  item: MediaItem;
  size: number;
  selected: boolean;
  onOpen: (item: MediaItem) => void;
  onToggleSelect: (id: number) => void;
  onToggleFavorite: (id: number) => void;
}

export const MediaTile = memo(function MediaTile({
  item,
  size,
  selected,
  onOpen,
  onToggleSelect,
  onToggleFavorite,
}: MediaTileProps) {
  const [failed, setFailed] = useState(false);

  return (
    <div
      style={{ width: size, height: size }}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey) {
          onToggleSelect(item.id);
        } else {
          onOpen(item);
        }
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(item);
        }
      }}
      className={`group relative rounded-lg overflow-hidden bg-zinc-900 border transition-all cursor-pointer select-none ${
        selected
          ? 'border-sky-500 ring-2 ring-sky-500/50 scale-[0.97]'
          : 'border-zinc-800/70 hover:border-zinc-600'
      }`}
      title={item.filePath}
    >
      {!failed ? (
        <img
          src={`thumb://item/${item.id}`}
          alt={item.fileName}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-zinc-600 p-2">
          {item.mediaType === 'video' ? (
            <Film className="w-6 h-6" />
          ) : (
            <ImageOff className="w-6 h-6" />
          )}
          <span className="text-[10px] text-center truncate w-full px-1">
            {item.fileName}
          </span>
        </div>
      )}

      {/* Subtle hover vignette */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/30 opacity-0 group-hover:opacity-100 transition-opacity" />

      {/* Selection checkbox */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect(item.id);
        }}
        aria-label={selected ? 'Deselect item' : 'Select item'}
        className={`absolute top-2 left-2 w-5 h-5 rounded-full flex items-center justify-center border transition-opacity cursor-pointer ${
          selected
            ? 'bg-sky-500 border-sky-400 text-white opacity-100'
            : 'bg-black/50 border-white/40 text-transparent opacity-0 group-hover:opacity-100 hover:border-white'
        }`}
      >
        <Check className="w-3 h-3" />
      </button>

      {/* Favorite button */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFavorite(item.id);
        }}
        aria-label={item.isFavorite ? 'Remove from favorites' : 'Add to favorites'}
        className={`absolute top-2 right-2 p-1 rounded-full bg-black/50 backdrop-blur-sm transition-opacity cursor-pointer ${
          item.isFavorite
            ? 'opacity-100 text-rose-400'
            : 'opacity-0 group-hover:opacity-100 text-zinc-200 hover:text-rose-400'
        }`}
      >
        <Heart className={`w-3.5 h-3.5 ${item.isFavorite ? 'fill-rose-400' : ''}`} />
      </button>

      {/* Video badge */}
      {item.mediaType === 'video' && (
        <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-medium text-zinc-100 flex items-center gap-1 tabular-nums">
          <Film className="w-2.5 h-2.5 text-sky-400" />
          <span>{formatDuration(item.durationSec) || 'VIDEO'}</span>
        </div>
      )}

      {/* Filename on hover */}
      <div className="pointer-events-none absolute bottom-1.5 left-2 right-12 text-[11px] text-zinc-100 truncate opacity-0 group-hover:opacity-100 transition-opacity">
        {item.fileName}
      </div>
    </div>
  );
});
