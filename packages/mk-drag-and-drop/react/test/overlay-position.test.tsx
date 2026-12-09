import { StrictMode, type ReactNode } from "react";

import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DragProvider,
  useDraggable,
  type DragProviderProps,
  type DragUpdateEvent,
} from "../src/index.js";
import {
  createRect,
  dispatchKeyDown,
  dispatchPointerDown,
  dispatchPointerMove,
  dispatchPointerUp,
  installMockRaf,
  stubBoundingClientRect,
} from "./test-utils.js";

const sourceRect = createRect({ left: 20, top: 30, width: 40, height: 25 });

// The overlay wrapper is the `position: fixed` element DragOverlayHost renders;
// its transform is the only one written in these tests.
describe("drag overlay position", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe.each([
    { mode: "without StrictMode", strict: false },
    { mode: "in StrictMode", strict: true },
  ])("$mode", ({ strict }) => {
    it("places the overlay at the pointer that started a distance-activated drag, with no further move", () => {
      const raf = installMockRaf();
      const writes = recordTransformWrites();
      renderFixture({
        strict,
        pointerConfiguration: { activationDistance: 4 },
      });

      act(() => {
        dispatchPointerDown(screen.getByTestId("draggable"), {
          clientX: 4,
          clientY: 6,
        });
      });
      act(() => {
        dispatchPointerMove(window, { clientX: 4, clientY: 9 });
      });

      expect(screen.queryByTestId("overlay")).toBeNull();

      // Browsers dispatch a pointermove right before the animation frame
      // callbacks of the same frame, so the runtime's queued pointer update
      // reaches the provider before React commits the requested overlay.
      act(() => {
        dispatchPointerMove(window, { clientX: 4, clientY: 12 });
        raf.flush();
      });

      expect(getOverlayWrapper().style.transform).toBe(
        "translate3d(0px, 6px, 0)",
      );
      expect(writes).not.toHaveLength(0);
      expect(
        writes.filter((write) => write !== "translate3d(0px, 6px, 0)"),
      ).toEqual([]);

      writes.length = 0;
      act(() => {
        dispatchPointerMove(window, { clientX: 4, clientY: 15 });
        raf.flush();
      });

      expect(writes).toEqual(["translate3d(0px, 9px, 0)"]);
      raf.restore();
    });

    it("places the overlay at the latest pointer when the drag starts by holding", () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const raf = installMockRaf();
      const writes = recordTransformWrites();
      renderFixture({
        strict,
        pointerConfiguration: { activationDistance: 4, activationDelay: 150 },
      });

      act(() => {
        dispatchPointerDown(screen.getByTestId("draggable"), {
          clientX: 4,
          clientY: 6,
        });
      });
      act(() => {
        dispatchPointerMove(window, { clientX: 5, clientY: 8 });
      });

      expect(screen.queryByTestId("overlay")).toBeNull();

      // The activation timer starts the drag at the pressed position and
      // queues the pointer position reached while holding; a frame can run
      // before React commits the overlay.
      act(() => {
        vi.advanceTimersByTime(150);
        raf.flush();
      });

      expect(getOverlayWrapper().style.transform).toBe(
        "translate3d(1px, 2px, 0)",
      );
      expect(writes).not.toHaveLength(0);
      expect(
        writes.filter((write) => write !== "translate3d(1px, 2px, 0)"),
      ).toEqual([]);
      raf.restore();
    });

    it("measures the overlay where it stands at pickup", () => {
      const raf = installMockRaf();
      const onDragUpdate = vi.fn<(event: DragUpdateEvent) => void>();
      renderFixture({
        strict,
        onDragUpdate,
        pointerConfiguration: { activationDistance: 4 },
        overlay: <LaidOutOverlay />,
      });

      act(() => {
        dispatchPointerDown(screen.getByTestId("draggable"), {
          clientX: 4,
          clientY: 6,
        });
      });
      act(() => {
        dispatchPointerMove(window, { clientX: 4, clientY: 12 });
        raf.flush();
      });

      const overlayRectAtPickup = createRect({
        left: 20,
        top: 36,
        width: 40,
        height: 25,
      });
      expect(screen.getByTestId("overlay").getBoundingClientRect()).toEqual(
        overlayRectAtPickup,
      );
      expect(onDragUpdate.mock.lastCall?.[0].overlayRect).toEqual(
        overlayRectAtPickup,
      );

      act(() => {
        dispatchPointerMove(window, { clientX: 4, clientY: 20 });
        raf.flush();
      });

      expect(onDragUpdate.mock.lastCall?.[0].overlayRect).toEqual(
        createRect({ left: 20, top: 44, width: 40, height: 25 }),
      );
      raf.restore();
    });

    it("keeps a keyboard drag overlay at the latest position", () => {
      const writes = recordTransformWrites();
      renderFixture({ strict, keyboardConfiguration: { moveDistance: 10 } });
      const source = screen.getByTestId("draggable");

      act(() => {
        source.focus();
        dispatchKeyDown(source, "Space");
      });

      expect(getOverlayWrapper().style.transform).toBe(
        "translate3d(0px, 0px, 0)",
      );
      expect(
        writes.filter((write) => write !== "translate3d(0px, 0px, 0)"),
      ).toEqual([]);

      writes.length = 0;
      act(() => {
        dispatchKeyDown(source, "ArrowDown");
      });

      expect(writes).toEqual(["translate3d(0px, 10px, 0)"]);
      expect(getOverlayWrapper().style.transform).toBe(
        "translate3d(0px, 10px, 0)",
      );
    });

    it("keeps a manually released overlay where it was released", () => {
      const raf = installMockRaf();
      const writes = recordTransformWrites();
      renderFixture({ strict, overlayRelease: "manual" });

      act(() => {
        dispatchPointerDown(screen.getByTestId("draggable"), {
          clientX: 4,
          clientY: 6,
        });
      });
      act(() => {
        dispatchPointerMove(window, { clientX: 14, clientY: 21 });
        raf.flush();
      });

      writes.length = 0;
      act(() => {
        dispatchPointerMove(window, { clientX: 24, clientY: 31 });
        dispatchPointerUp(window, { clientX: 24, clientY: 31 });
      });

      expect(screen.getByTestId("overlay")).toHaveAttribute(
        "data-phase",
        "released",
      );
      expect(getOverlayWrapper().style.transform).toBe(
        "translate3d(20px, 25px, 0)",
      );
      expect(writes).not.toHaveLength(0);
      expect(
        writes.filter((write) => write !== "translate3d(20px, 25px, 0)"),
      ).toEqual([]);
      raf.restore();
    });
  });
});

function renderFixture({
  strict,
  overlay,
  ...providerProps
}: {
  strict: boolean;
  overlay?: ReactNode;
} & Omit<DragProviderProps, "children" | "dragOverlay">) {
  const tree = (
    <DragProvider
      {...providerProps}
      dragOverlay={({ phase }) =>
        overlay ?? (
          <div data-phase={phase} data-testid="overlay">
            Overlay
          </div>
        )
      }
    >
      <DraggableBox />
    </DragProvider>
  );
  const result = render(strict ? <StrictMode>{tree}</StrictMode> : tree);

  stubBoundingClientRect(screen.getByTestId("draggable"), sourceRect);

  return result;
}

function DraggableBox() {
  const draggable = useDraggable({ draggableId: "item-1", group: "items" });

  return (
    <div {...draggable} data-testid="draggable">
      Drag me
    </div>
  );
}

// Lays the overlay out like a browser would: at the wrapper's fixed position,
// moved by the wrapper's current transform.
function LaidOutOverlay() {
  return (
    <div
      data-testid="overlay"
      ref={(element) => {
        if (!element) {
          return;
        }

        vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => {
          const wrapper = element.parentElement as HTMLElement;
          const { x, y } = parseTranslate(wrapper.style.transform);

          return createRect({
            left: parseFloat(wrapper.style.left) + x,
            top: parseFloat(wrapper.style.top) + y,
            width: parseFloat(wrapper.style.width),
            height: parseFloat(wrapper.style.height),
          }) as DOMRect;
        });
      }}
    >
      Overlay
    </div>
  );
}

function getOverlayWrapper(): HTMLElement {
  const wrapper = screen.getByTestId("overlay").parentElement;

  if (!wrapper) {
    throw new Error("Expected the overlay wrapper");
  }

  return wrapper;
}

function parseTranslate(transform: string): { x: number; y: number } {
  const match = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px, 0\)/.exec(transform);

  return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
}

// Records every value written to any element's `style.transform`, including
// the one React writes when it renders the overlay wrapper.
function recordTransformWrites(): string[] {
  const writes: string[] = [];
  const descriptor = Object.getOwnPropertyDescriptor(
    CSSStyleDeclaration.prototype,
    "transform",
  );
  const setTransform = descriptor?.set;

  if (!setTransform) {
    throw new Error("Expected a transform setter on CSSStyleDeclaration");
  }

  vi.spyOn(
    CSSStyleDeclaration.prototype,
    "transform",
    "set",
  ).mockImplementation(function (this: CSSStyleDeclaration, value: string) {
    writes.push(value);
    setTransform.call(this, value);
  });

  return writes;
}
