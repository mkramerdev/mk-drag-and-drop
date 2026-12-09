import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";

import type { DragRect } from "@mk-drag-and-drop/dom";
import type {
  DragOverlayPhase,
  DragState,
} from "@mk-drag-and-drop/dom/integration";

export type DragOverlayInput = {
  dragState: DragState;
} & (
  | {
      phase: Extract<DragOverlayPhase, "dragging">;
      remeasureOverlay: () => void;
      removeOverlay?: never;
    }
  | {
      phase: Extract<DragOverlayPhase, "released">;
      remeasureOverlay: () => void;
      removeOverlay: () => void;
    }
);

export type DragOverlayHostHandle = {
  move: (dragState: DragState) => void;
  remeasure: () => void;
};

export const DragOverlayHost = memo(function DragOverlayHost({
  dragState,
  children,
  contentId,
  onHostReady,
  onOverlayRectChange,
}: {
  dragState: DragState;
  children: ReactNode;
  contentId: number;
  onHostReady?: (host: DragOverlayHostHandle | null) => void;
  onOverlayRectChange?: (overlayRect: DragRect | null) => void;
}) {
  const overlayWrapperRef = useRef<HTMLDivElement | null>(null);

  const measureOverlayElement = useCallback((): void => {
    const wrapper = overlayWrapperRef.current;

    if (!wrapper) {
      onOverlayRectChange?.(null);
      return;
    }

    const measuredElement = getMeasuredOverlayElement(wrapper);

    if (!measuredElement.isConnected) {
      return;
    }

    onOverlayRectChange?.(
      domRectToDragRect(measuredElement.getBoundingClientRect()),
    );
  }, [onOverlayRectChange]);

  // The wrapper's transform is written only through `host.move`, by the
  // provider, which moves a ready host to the latest drag state it holds. The
  // `dragState` this host was rendered with can be older than that (a pointer
  // update can reach the provider before React commits the overlay), so it is
  // never used to place the wrapper, neither here nor in the rendered style.
  useLayoutEffect(() => {
    const wrapper = overlayWrapperRef.current;

    if (!wrapper) {
      onHostReady?.(null);
      return;
    }

    onHostReady?.({
      move: (nextDragState: DragState): void => {
        moveOverlayWrapper(wrapper, nextDragState);
      },
      remeasure: measureOverlayElement,
    });

    return () => {
      onHostReady?.(null);
    };
  }, [measureOverlayElement, onHostReady]);

  useLayoutEffect(() => {
    const wrapper = overlayWrapperRef.current;

    if (!wrapper) {
      onOverlayRectChange?.(null);
      return;
    }

    const measuredElement = getMeasuredOverlayElement(wrapper);

    measureOverlayElement();

    // The cleanup reports nothing. A replayed effect (StrictMode) or new
    // content measures again right away, and the provider clears the
    // measurement itself when it removes the overlay. Reporting `null` here
    // made the runtime run a targeting pass with the translated source rect
    // in the middle of a drag.
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const resizeObserver = new ResizeObserver(() => {
      measureOverlayElement();
    });
    resizeObserver.observe(measuredElement);

    return () => {
      resizeObserver.disconnect();
    };
  }, [contentId, measureOverlayElement, onOverlayRectChange]);

  return (
    <div
      ref={overlayWrapperRef}
      style={{
        position: "fixed",
        left: dragState.sourceRect.left,
        top: dragState.sourceRect.top,
        width: dragState.sourceRect.width,
        height: dragState.sourceRect.height,
        pointerEvents: "none",
        zIndex: 9999,
      }}
    >
      {children}
    </div>
  );
});

function getMeasuredOverlayElement(wrapper: HTMLElement): Element {
  return wrapper.firstElementChild ?? wrapper;
}

function moveOverlayWrapper(wrapper: HTMLElement, dragState: DragState): void {
  const x = dragState.pointerPosition.x - dragState.startPointerPosition.x;
  const y = dragState.pointerPosition.y - dragState.startPointerPosition.y;

  wrapper.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function domRectToDragRect(rect: DOMRectReadOnly): DragRect {
  return {
    x: rect.x,
    y: rect.y,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    left: rect.left,
    width: rect.width,
    height: rect.height,
  };
}
