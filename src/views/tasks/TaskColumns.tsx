import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { ResizeHandle } from '../../components/ResizeHandle';
import { defaults, labels, minimum, maximum, type Column, type useTaskColumns } from './useTaskColumns';

type Layout = ReturnType<typeof useTaskColumns>;
function HeaderCell({ col, layout }: { col: Column; layout: Layout }) {
  const sort = useSortable({ id: col, disabled: { draggable: col === 'title', droppable: col === 'title' } });
  const width = layout.widths[col];
  return <div ref={sort.setNodeRef} className="relative flex items-center px-2 py-2"
    style={{ transform: CSS.Translate.toString(sort.transform), transition: sort.transition,
      zIndex: sort.isDragging ? 2 : undefined, background: sort.isDragging ? 'var(--bg-surface)' : undefined,
      boxShadow: sort.isDragging ? 'var(--shadow-card)' : undefined,
      borderLeft: sort.isOver && !sort.isDragging ? '2px solid var(--accent)' : undefined }}>
    {col === 'title' ? labels.title : <button type="button" {...sort.attributes} {...sort.listeners}
      className="flex touch-none items-center gap-0.5 whitespace-nowrap cursor-grab" aria-label={`调整${labels[col]}列顺序`}>
      <GripVertical size={11} />{labels[col]}
    </button>}
    <ResizeHandle label={`${labels[col]}列宽`} value={width} min={minimum[col]} max={maximum(col)}
      onDrag={(w) => layout.resize(col, w, false)} onDragEnd={(w) => layout.resize(col, w, true)}
      onReset={() => layout.resize(col, defaults[col], true)} onStep={(dx) => layout.resize(col, width + dx, true)} />
  </div>;
}

export function TaskTableHeader({ layout }: { layout: Layout }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  return <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
    const from = layout.order.indexOf(active.id as Column);
    const to = layout.order.indexOf(over?.id as Column);
    if (from > 0 && to > 0 && from !== to) layout.saveOrder(arrayMove(layout.order, from, to));
  }}>
    <SortableContext items={layout.order.slice(1)} strategy={horizontalListSortingStrategy}>
      <div className="grid border-b border-[var(--hairline)] bg-[var(--bg-sidebar)] px-2 text-[11.5px] font-semibold text-[var(--ink-muted)]" style={{ gridTemplateColumns: layout.template }}>
        {layout.order.map((c) => <HeaderCell key={c} col={c} layout={layout} />)}
      </div>
    </SortableContext>
  </DndContext>;
}
