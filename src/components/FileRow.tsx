import { useState, type CSSProperties } from 'react';
import { orderBySource, sourceOrder, type PageRef, type Source } from '../model';
import type { Change } from '../history';
import { Icon } from './Icon';

interface Props {
  pages: PageRef[];
  sources: ReadonlyMap<string, Source>;
  change: Change;
  onPick: (sourceId: string) => void;
  onAdd: () => void;
}

const countLabel = (count: number, total: number) =>
  count === total ? `${count} ${count === 1 ? 'page' : 'pages'}` : `${count} of ${total} pages`;

/** The files being merged, in the order they will appear. */
export function FileRow({ pages, sources, change, onPick, onAdd }: Props) {
  const order = sourceOrder(pages);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const moveTo = (id: string, index: number) => {
    const next = order.filter((s) => s !== id);
    next.splice(index, 0, id);
    if (next.some((s, i) => s !== order[i])) change((p) => orderBySource(p, next));
  };

  return (
    <div className="files">
      <ol aria-label="Files, in order">
        {order.map((id, i) => {
          const { name, color, letter, pageCount } = sources.get(id)!;
          const count = pages.filter((p) => p.sourceId === id).length;
          const state = `${over === id && dragging !== id ? ' is-target' : ''}${dragging === id ? ' is-dragging' : ''}`;
          return (
            <li
              key={id}
              className={`file${state}`}
              style={{ '--file': color } as CSSProperties}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', name);
                e.dataTransfer.effectAllowed = 'move';
                setDragging(id);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                setOver(id);
              }}
              onDrop={(e) => {
                if (!dragging) return;
                e.preventDefault();
                if (dragging !== id) moveTo(dragging, i);
              }}
            >
              <button className="file-name" title={`Select the pages of ${name}`} onClick={() => onPick(id)}>
                {order.length > 1 && <span className="badge">{letter}</span>}
                <span className="file-title">{name}</span>
                <span className="file-count">{countLabel(count, pageCount)}</span>
              </button>
              {order.length > 1 && (
                <>
                  <button className="mini" aria-label={`Move ${name} earlier`} title="Move earlier" disabled={i === 0} onClick={() => moveTo(id, i - 1)}>
                    <Icon name="previous" />
                  </button>
                  <button className="mini" aria-label={`Move ${name} later`} title="Move later" disabled={i === order.length - 1} onClick={() => moveTo(id, i + 1)}>
                    <Icon name="next" />
                  </button>
                </>
              )}
              <button className="mini" aria-label={`Remove ${name}`} title="Remove file" onClick={() => change((p) => p.filter((x) => x.sourceId !== id))}>
                <Icon name="close" />
              </button>
            </li>
          );
        })}
      </ol>
      <button className="text-button" onClick={onAdd}><Icon name="plus" />Add PDFs</button>
    </div>
  );
}
