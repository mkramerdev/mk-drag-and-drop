export type DraggedItem = {
  draggableId: string;
  group: string;
};

export type DraggedItemStore = {
  isDragged: (draggableId: string, group: string) => boolean;
  set: (item: DraggedItem | null) => void;
  subscribe: (listener: () => void) => () => void;
};

// Holds the item a provider's drag stands in for: from the start of the drag
// until nothing stands in for it any more. The provider sets it in the same
// synchronous call in which it sets its own overlay state and calls the app's
// lifecycle callbacks, and each `useIsDragging` turns that into a plain
// `setState`. React gives all of those updates the same priority, so they land
// in one commit, whatever input started or ended the drag.
export function createDraggedItemStore(): DraggedItemStore {
  let current: DraggedItem | null = null;
  const listeners = new Set<() => void>();

  return {
    isDragged: (draggableId, group) =>
      current !== null &&
      current.draggableId === draggableId &&
      current.group === group,
    set: (item) => {
      if (
        current === item ||
        (current !== null &&
          item !== null &&
          current.draggableId === item.draggableId &&
          current.group === item.group)
      ) {
        return;
      }

      current = item === null ? null : { ...item };

      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}
