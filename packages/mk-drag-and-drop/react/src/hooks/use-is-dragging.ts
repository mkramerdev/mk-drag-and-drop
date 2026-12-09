import { useContext, useLayoutEffect, useRef, useState } from "react";

import { DragContext } from "../drag-context.js";
import type { DraggedItemStore } from "../dragged-item-store.js";

export type UseIsDraggingOptions = {
  draggableId: string;
  group?: string;
};

const defaultDraggableGroup = "default";

type IsDraggingState = {
  store: DraggedItemStore;
  draggableId: string;
  group: string;
  isDragging: boolean;
};

/**
 * Whether the item `draggableId` in `group` is the one the nearest
 * `DragProvider` drags: true from the start of its drag until nothing stands
 * in for it any more. That is the end of the drag, or with
 * `overlayRelease="manual"` and a `dragOverlay` the removal of the released
 * overlay. The component renders only when this answer changes.
 */
export function useIsDragging({
  draggableId,
  group = defaultDraggableGroup,
}: UseIsDraggingOptions): boolean {
  const context = useContext(DragContext);

  if (!context) {
    throw new Error("useIsDragging must be used inside DragProvider");
  }

  const store = context.draggedItemStore;
  const [state, setState] = useState<IsDraggingState>(() => ({
    store,
    draggableId,
    group,
    isDragging: store.isDragged(draggableId, group),
  }));
  let currentState = state;

  // A new item (or provider) is answered in this render: React renders the
  // component again at once with the new state, before anything is committed.
  if (
    state.store !== store ||
    state.draggableId !== draggableId ||
    state.group !== group
  ) {
    currentState = {
      store,
      draggableId,
      group,
      isDragging: store.isDragged(draggableId, group),
    };
    setState(currentState);
  }

  // The latest answer this component asked React for, committed or not. Only
  // a different answer calls `setState`, so a store change renders no other
  // item, whether or not React could bail out of an equal update early. It is
  // never set to the committed answer: an update can still be pending (in a
  // suspended transition, say) while the component commits an older answer,
  // and forgetting the pending one would let it land later unchallenged.
  const latestStateRef = useRef(currentState);
  // The answer this render computed, for the effect below to start from when
  // the store, draggableId or group are new.
  const renderedState = currentState;

  useLayoutEffect(() => {
    const latest = latestStateRef.current;

    if (
      latest.store !== store ||
      latest.draggableId !== draggableId ||
      latest.group !== group
    ) {
      latestStateRef.current = renderedState;
    }

    const update = (): void => {
      const isDragging = store.isDragged(draggableId, group);
      const latestState = latestStateRef.current;

      if (
        latestState.store === store &&
        latestState.draggableId === draggableId &&
        latestState.group === group &&
        latestState.isDragging === isDragging
      ) {
        return;
      }

      const nextState = { store, draggableId, group, isDragging };
      latestStateRef.current = nextState;
      setState(nextState);
    };
    const unsubscribe = store.subscribe(update);

    // The store can have changed between this component's render and now.
    update();

    return unsubscribe;
  }, [draggableId, group, store]);

  return currentState.isDragging;
}
