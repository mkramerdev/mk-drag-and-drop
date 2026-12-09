import {
  Profiler,
  StrictMode,
  Suspense,
  startTransition,
  useContext,
  useLayoutEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { renderToString } from "react-dom/server";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DragProvider,
  useCancelDrag,
  useDraggable,
  useDroppable,
  useIsDragging,
  maxPointerDistanceToRect,
  useRemeasureDropTargets,
  type DragOverlayInput,
  type OverlayReleaseMode,
  type PointerConfiguration,
} from "../src/index.js";
import { DragContext } from "../src/drag-context.js";
import type { DraggedItemStore } from "../src/dragged-item-store.js";
import {
  createRect,
  dispatchKeyDown,
  dispatchPointerCancel,
  dispatchPointerDown,
  dispatchPointerMove,
  dispatchPointerUp,
  installMockRaf,
  stubBoundingClientRect,
} from "./test-utils.js";

type ActEnvironment = { IS_REACT_ACT_ENVIRONMENT?: boolean };

const itemIds = ["a", "b", "c", "d", "e"] as const;
const itemHeight = 20;
const itemGap = 10;
const targetRect = createRect({ left: 200, top: 0, width: 50, height: 50 });

function itemTop(index: number): number {
  return index * (itemHeight + itemGap);
}

function stubItemsAndTarget(): void {
  itemIds.forEach((id, index) => {
    const element = document.querySelector<HTMLElement>(
      `[data-testid="item-${id}"]`,
    );

    if (element) {
      stubBoundingClientRect(
        element,
        createRect({ left: 0, top: itemTop(index), width: 20, height: 20 }),
      );
    }
  });

  const target = document.querySelector<HTMLElement>('[data-testid="target"]');

  if (target) {
    stubBoundingClientRect(target, targetRect);
  }
}

function Target() {
  const { ref } = useDroppable({ dropTargetId: "target" });

  return <div data-testid="target" ref={ref} />;
}

function captureErrors(): { errors: unknown[]; restore: () => void } {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent): void => {
    errors.push(event.error);
    event.preventDefault();
  };
  window.addEventListener("error", onError);
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  return {
    errors,
    restore: () => {
      window.removeEventListener("error", onError);
      consoleError.mockRestore();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Render counts
// ---------------------------------------------------------------------------

type AnswerSource = "hook" | "parent-state";

type RenderCounts = {
  // Commits in which the component rendered: a layout effect without
  // dependencies runs once per such commit, also under StrictMode (which
  // replays effects only when a component mounts, before counting starts).
  commits: Map<string, number>;
  // Calls of the component function. StrictMode calls it twice per render, so
  // these are compared only without it.
  calls: Map<string, number>;
  answers: Map<string, boolean>;
};

function createRenderCounts(): RenderCounts {
  return { commits: new Map(), calls: new Map(), answers: new Map() };
}

function increment(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function useCountRenders(counts: RenderCounts, key: string): void {
  increment(counts.calls, key);
  useLayoutEffect(() => {
    increment(counts.commits, key);
  });
}

function CountedItem({
  draggableId,
  counts,
  answerFromParent,
}: {
  draggableId: string;
  counts: RenderCounts;
  answerFromParent: boolean | undefined;
}) {
  useCountRenders(counts, draggableId);
  const answerFromHook = useIsDragging({ draggableId });
  const isDragging = answerFromParent ?? answerFromHook;
  const draggableProps = useDraggable<HTMLDivElement>({ draggableId });

  useLayoutEffect(() => {
    counts.answers.set(draggableId, isDragging);
  });

  return (
    <div
      data-testid={`item-${draggableId}`}
      data-dragging={String(isDragging)}
      style={{ opacity: isDragging ? 0 : 1 }}
      {...draggableProps}
    />
  );
}

let remeasureDropTargets: (() => void) | null = null;

function RemeasureProbe() {
  const remeasure = useRemeasureDropTargets();
  remeasureDropTargets = () => remeasure();
  return null;
}

// Not memoized, and nothing in it is memoized: every prop of every item is a
// new value whenever it renders.
function CountedBoard({
  answerSource,
  counts,
}: {
  answerSource: AnswerSource;
  counts: RenderCounts;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  useCountRenders(counts, "parent");

  return (
    <DragProvider
      dragOverlay={({ dragState }) => (
        <div data-testid="overlay">{dragState.draggableId}</div>
      )}
      onDragStart={
        answerSource === "parent-state"
          ? ({ draggableId }) => setActiveId(draggableId)
          : undefined
      }
      onDragEnd={
        answerSource === "parent-state" ? () => setActiveId(null) : undefined
      }
    >
      {itemIds.map((id) => (
        <CountedItem
          key={id}
          draggableId={id}
          counts={counts}
          answerFromParent={
            answerSource === "parent-state" ? activeId === id : undefined
          }
        />
      ))}
      <Target />
      <RemeasureProbe />
    </DragProvider>
  );
}

function snapshot(map: Map<string, number>): Record<string, number> {
  return Object.fromEntries(
    ["parent", ...itemIds].map((key) => [key, map.get(key) ?? 0]),
  );
}

function difference(
  after: Record<string, number>,
  before: Record<string, number>,
): Record<string, number> {
  return Object.fromEntries(
    Object.keys(after).map((key) => [key, after[key]! - (before[key] ?? 0)]),
  );
}

function expectedRenders(renderedIds: readonly string[]): Record<string, number> {
  return Object.fromEntries(
    ["parent", ...itemIds].map((key) => [
      key,
      renderedIds.includes(key) ? 1 : 0,
    ]),
  );
}

type DragInput = "pointer" | "keyboard";

// Runs a drag of item "b" and checks the renders of each phase. Throws (an
// assertion error) when a phase renders anything but what the hook promises.
function runCountedDrag({
  answerSource,
  input,
  strict,
}: {
  answerSource: AnswerSource;
  input: DragInput;
  strict: boolean;
}): void {
  const raf = installMockRaf();
  const counts = createRenderCounts();
  const board = (
    <CountedBoard answerSource={answerSource} counts={counts} />
  );

  try {
    render(strict ? <StrictMode>{board}</StrictMode> : board);
    stubItemsAndTarget();
    const source = screen.getByTestId("item-b");
    const measure = (): {
      commits: Record<string, number>;
      calls: Record<string, number>;
    } => ({ commits: snapshot(counts.commits), calls: snapshot(counts.calls) });
    const expectPhase = (
      phase: string,
      before: ReturnType<typeof measure>,
      renderedIds: readonly string[],
    ): void => {
      const after = measure();
      expect(
        difference(after.commits, before.commits),
        `${phase}: commits in which each component rendered`,
      ).toEqual(expectedRenders(renderedIds));

      if (!strict) {
        expect(
          difference(after.calls, before.calls),
          `${phase}: calls of each component`,
        ).toEqual(expectedRenders(renderedIds));
      }
    };

    // Pickup.
    let before = measure();
    act(() => {
      if (input === "pointer") {
        dispatchPointerDown(source, { clientX: 5, clientY: 35 });
      } else {
        source.focus();
        dispatchKeyDown(source, "Space");
      }
    });
    expect(screen.getByTestId("overlay")).toBeInTheDocument();
    expect(counts.answers.get("b")).toBe(true);
    expectPhase("pickup", before, ["b"]);

    // Moves, a change of drop target in and out, and a remeasure.
    before = measure();
    act(() => {
      if (input === "pointer") {
        dispatchPointerMove(window, { clientX: 100, clientY: 35 });
        raf.flush();
        dispatchPointerMove(window, { clientX: 210, clientY: 10 });
        raf.flush();
        dispatchPointerMove(window, { clientX: 400, clientY: 300 });
        raf.flush();
        dispatchPointerMove(window, { clientX: 220, clientY: 20 });
        raf.flush();
      } else {
        for (let step = 0; step < 9; step += 1) {
          dispatchKeyDown(window, "ArrowRight");
          raf.flush();
        }
      }
    });
    act(() => {
      remeasureDropTargets?.();
      raf.flush();
    });
    expectPhase("moves", before, []);

    // The end.
    before = measure();
    act(() => {
      if (input === "pointer") {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      } else {
        dispatchKeyDown(window, "Enter");
      }
    });
    expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
    expect(counts.answers.get("b")).toBe(false);
    expectPhase("end", before, ["b"]);
  } finally {
    raf.restore();
  }
}

describe("useIsDragging render counts", () => {
  for (const input of ["pointer", "keyboard"] as const) {
    for (const strict of [false, true]) {
      const label = `${input} drag${strict ? " in StrictMode" : ""}`;

      it(`renders only the dragged item, at pickup and at the end: ${label}`, () => {
        runCountedDrag({ answerSource: "hook", input, strict });
      });

      it(`the same measurement fails when the answer comes from state in the parent: ${label}`, () => {
        expect(() =>
          runCountedDrag({ answerSource: "parent-state", input, strict }),
        ).toThrow(/pickup: commits in which each component rendered/);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// One commit
// ---------------------------------------------------------------------------

type CommitRecord = {
  itemDragging: boolean;
  overlay: boolean;
  overlayPhase: string | null;
  app: string;
};

type StartKind = "immediate" | "distance" | "delay" | "keyboard";
type EndKind =
  | "drop"
  | "drop-outside"
  | "escape"
  | "cancel-from-timer"
  | "cancel-in-transition";
type OverlayKind = "auto" | "manual" | "none";

const wait = (ms = 0): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function settle(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await wait();
  }
}

function readCommit(): CommitRecord {
  const item = document.querySelector('[data-testid="item-b"]');
  const overlay = document.querySelector('[data-testid="overlay"]');

  return {
    itemDragging: item?.getAttribute("data-dragging") === "true",
    overlay: overlay !== null,
    overlayPhase: overlay?.getAttribute("data-phase") ?? null,
    app: document.querySelector('[data-testid="app"]')?.textContent ?? "",
  };
}

function OneCommitItem({ draggableId }: { draggableId: string }) {
  const isDragging = useIsDragging({ draggableId });
  const draggableProps = useDraggable<HTMLDivElement>({ draggableId });

  return (
    <div
      data-testid={`item-${draggableId}`}
      data-dragging={String(isDragging)}
      {...draggableProps}
    />
  );
}

let cancelDragFromApp: (() => void) | null = null;
let removeOverlayFromApp: (() => void) | null = null;

function CancelProbe() {
  cancelDragFromApp = useCancelDrag();
  return null;
}

function ManualOverlay({ input }: { input: DragOverlayInput }) {
  removeOverlayFromApp = input.phase === "released" ? input.removeOverlay : null;

  return <div data-testid="overlay" data-phase={input.phase} />;
}

// Far from the target is no target, so a drop there ends with "no-target".
const nearTargetsOnly = maxPointerDistanceToRect({ maxDistance: 50 });

function OneCommitApp({
  overlay,
  pointerConfiguration,
}: {
  overlay: OverlayKind;
  pointerConfiguration: PointerConfiguration | undefined;
}) {
  const [app, setApp] = useState("idle");
  const overlayRelease: OverlayReleaseMode =
    overlay === "manual" ? "manual" : "auto";

  return (
    <DragProvider
      dragOverlay={
        overlay === "none"
          ? undefined
          : (input) => <ManualOverlay input={input} />
      }
      overlayRelease={overlayRelease}
      pointerConfiguration={pointerConfiguration}
      targetingConstraint={nearTargetsOnly}
      onDragStart={() => setApp("dragging")}
      onDragEnd={({ result }) => setApp(`ended:${result}`)}
      onDrop={() => setApp("dropped")}
    >
      <span data-testid="app">{app}</span>
      {itemIds.map((id) => (
        <OneCommitItem key={id} draggableId={id} />
      ))}
      <Target />
      <CancelProbe />
    </DragProvider>
  );
}

async function recordOneCommitDrag({
  start,
  end,
  overlay,
  strict,
}: {
  start: StartKind;
  end: EndKind;
  overlay: OverlayKind;
  strict: boolean;
}): Promise<CommitRecord[]> {
  const commits: CommitRecord[] = [];
  const raf = installMockRaf();
  const environment = globalThis as ActEnvironment;
  const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
  let recording = false;
  const onRender = (): void => {
    if (recording) {
      commits.push(readCommit());
    }
  };
  const pointerConfiguration: PointerConfiguration | undefined =
    start === "distance"
      ? { activationDistance: 5 }
      : start === "delay"
        ? { activationDelay: 20 }
        : undefined;
  const app = (
    <Profiler id="root" onRender={onRender}>
      <OneCommitApp
        overlay={overlay}
        pointerConfiguration={pointerConfiguration}
      />
    </Profiler>
  );

  render(strict ? <StrictMode>{app}</StrictMode> : app);
  stubItemsAndTarget();
  const source = screen.getByTestId("item-b");

  // No `act`: React schedules every update as it does in a browser, at the
  // priority of the event (or timer) that caused it.
  environment.IS_REACT_ACT_ENVIRONMENT = false;
  recording = true;

  try {
    if (start === "keyboard") {
      source.focus();
      dispatchKeyDown(source, "Space");
    } else {
      dispatchPointerDown(source, { clientX: 5, clientY: 35 });

      if (start === "distance") {
        dispatchPointerMove(window, { clientX: 12, clientY: 35 });
      } else if (start === "delay") {
        await wait(40);
      }
    }
    await settle();

    // Into the target.
    if (start === "keyboard") {
      for (let step = 0; step < 9; step += 1) {
        dispatchKeyDown(window, "ArrowRight");
      }
      raf.flush();
    } else {
      dispatchPointerMove(window, { clientX: 220, clientY: 20 });
      raf.flush();
    }
    await settle();

    if (end === "drop-outside") {
      if (start === "keyboard") {
        for (let step = 0; step < 20; step += 1) {
          dispatchKeyDown(window, "ArrowDown");
        }
        raf.flush();
      } else {
        dispatchPointerMove(window, { clientX: 600, clientY: 600 });
        raf.flush();
      }
      await settle();
    }

    if (end === "drop" || end === "drop-outside") {
      if (start === "keyboard") {
        dispatchKeyDown(window, "Enter");
      } else if (end === "drop-outside") {
        dispatchPointerUp(window, { clientX: 600, clientY: 600 });
      } else {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      }
    } else if (end === "escape") {
      dispatchKeyDown(window, "Escape");
    } else if (end === "cancel-from-timer") {
      setTimeout(() => cancelDragFromApp?.(), 0);
    } else {
      startTransition(() => {
        cancelDragFromApp?.();
      });
    }
    await settle();

    if (overlay === "manual") {
      // The released overlay finishes its animation and removes itself.
      setTimeout(() => removeOverlayFromApp?.(), 0);
      await settle();
    }

    return commits;
  } finally {
    recording = false;
    environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    raf.restore();
  }
}

function expectOneCommit(
  commits: readonly CommitRecord[],
  overlay: OverlayKind,
  end: EndKind,
): void {
  expect(commits.length).toBeGreaterThan(0);
  expect(commits.some((commit) => commit.itemDragging)).toBe(true);
  expect(commits.at(-1)?.itemDragging).toBe(false);

  for (const commit of commits) {
    if (overlay === "none") {
      expect(commit.overlay).toBe(false);
      // The app's own state from onDragStart, onDragEnd and onDrop is in the
      // same commits as the item's look.
      expect(commit, JSON.stringify(commits)).toMatchObject({
        itemDragging: commit.app === "dragging",
      });
    } else {
      expect(commit, JSON.stringify(commits)).toMatchObject({
        itemDragging: commit.overlay,
      });

      if (overlay === "auto") {
        expect(commit, JSON.stringify(commits)).toMatchObject({
          itemDragging: commit.app === "dragging",
        });
      }
    }
  }

  const expectedApp =
    end === "drop"
      ? "dropped"
      : end === "drop-outside"
        ? "ended:no-target"
        : "ended:canceled";
  const firstCommitWithItemBack = commits.findIndex(
    (commit, index) => index > 0 && !commit.itemDragging &&
      commits[index - 1]!.itemDragging,
  );
  expect(firstCommitWithItemBack).toBeGreaterThan(0);

  if (overlay === "manual") {
    // The drop's own update arrives while the released overlay still stands in
    // for the item; the item comes back with the overlay's removal.
    expect(commits.some((commit) => commit.app === expectedApp &&
      commit.itemDragging && commit.overlayPhase === "released")).toBe(true);
  }

  expect(commits[firstCommitWithItemBack]!.app).toBe(expectedApp);
}

describe("useIsDragging and the overlay change in one commit", () => {
  const starts: StartKind[] = ["immediate", "distance", "delay", "keyboard"];
  const overlays: OverlayKind[] = ["auto", "manual", "none"];

  for (const strict of [false, true]) {
    for (const start of starts) {
      for (const overlay of overlays) {
        it(`start by ${start}, overlay ${overlay}, drop${strict ? ", StrictMode" : ""}`, async () => {
          const commits = await recordOneCommitDrag({
            start,
            end: "drop",
            overlay,
            strict,
          });
          expectOneCommit(commits, overlay, "drop");
        });
      }
    }

    const ends: EndKind[] = [
      "drop-outside",
      "escape",
      "cancel-from-timer",
      "cancel-in-transition",
    ];

    for (const end of ends) {
      for (const overlay of overlays) {
        const start: StartKind = end === "escape" ? "keyboard" : "distance";

        it(`start by ${start}, overlay ${overlay}, end by ${end}${strict ? ", StrictMode" : ""}`, async () => {
          const commits = await recordOneCommitDrag({
            start,
            end,
            overlay,
            strict,
          });
          expectOneCommit(commits, overlay, end);
        });
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Behaviour
// ---------------------------------------------------------------------------

function AnswerProbe({
  draggableId,
  group,
  log,
  label = draggableId,
}: {
  draggableId: string;
  group?: string;
  log?: Array<[string, boolean]>;
  label?: string;
}) {
  const isDragging = useIsDragging({ draggableId, group });

  useLayoutEffect(() => {
    log?.push([label, isDragging]);
  });

  return <span data-testid={`answer-${label}`}>{String(isDragging)}</span>;
}

function DraggableBox({
  draggableId,
  group,
  testId = `item-${draggableId}`,
}: {
  draggableId: string;
  group?: string;
  testId?: string;
}) {
  const draggableProps = useDraggable<HTMLDivElement>({ draggableId, group });

  return <div data-testid={testId} {...draggableProps} />;
}

function answer(label: string): string {
  return screen.getByTestId(`answer-${label}`).textContent ?? "";
}

let capturedStore: DraggedItemStore | null = null;

function StoreProbe() {
  capturedStore = useContext(DragContext)?.draggedItemStore ?? null;
  return null;
}

function startKeyboardDrag(element: HTMLElement): void {
  act(() => {
    element.focus();
    dispatchKeyDown(element, "Space");
  });
}

describe("useIsDragging", () => {
  beforeEach(() => {
    capturedStore = null;
  });

  it("throws outside a DragProvider", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    expect(() => render(<AnswerProbe draggableId="a" />)).toThrow(
      "useIsDragging must be used inside DragProvider",
    );
    consoleError.mockRestore();
  });

  it("answers false on the server without a warning", () => {
    const consoleError = vi.spyOn(console, "error");
    const consoleWarn = vi.spyOn(console, "warn");

    const html = renderToString(
      <DragProvider>
        <AnswerProbe draggableId="a" />
      </DragProvider>,
    );

    expect(html).toContain(">false</span>");
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();
  });

  it("tells apart the same ID in another group, and uses the default group", () => {
    render(
      <DragProvider>
        <DraggableBox draggableId="a" group="left" />
        <DraggableBox draggableId="b" testId="item-b-default" />
        <AnswerProbe draggableId="a" group="left" label="a-left" />
        <AnswerProbe draggableId="a" group="right" label="a-right" />
        <AnswerProbe draggableId="a" label="a-default" />
        <AnswerProbe draggableId="b" group="default" label="b-default" />
      </DragProvider>,
    );

    startKeyboardDrag(screen.getByTestId("item-a"));
    expect(answer("a-left")).toBe("true");
    expect(answer("a-right")).toBe("false");
    expect(answer("a-default")).toBe("false");

    act(() => {
      dispatchKeyDown(window, "Escape");
    });
    expect(answer("a-left")).toBe("false");

    startKeyboardDrag(screen.getByTestId("item-b-default"));
    expect(answer("b-default")).toBe("true");
    act(() => {
      dispatchKeyDown(window, "Escape");
    });
  });

  it("answers for its nearest provider only", () => {
    render(
      <DragProvider>
        <AnswerProbe draggableId="a" label="outer" />
        <DraggableBox draggableId="a" testId="outer-a" />
        <DragProvider>
          <AnswerProbe draggableId="a" label="inner" />
          <DraggableBox draggableId="a" testId="inner-a" />
        </DragProvider>
      </DragProvider>,
    );

    startKeyboardDrag(screen.getByTestId("inner-a"));
    expect(answer("inner")).toBe("true");
    expect(answer("outer")).toBe("false");
    act(() => {
      dispatchKeyDown(window, "Escape");
    });
    expect(answer("inner")).toBe("false");

    startKeyboardDrag(screen.getByTestId("outer-a"));
    expect(answer("outer")).toBe("true");
    expect(answer("inner")).toBe("false");
    act(() => {
      dispatchKeyDown(window, "Escape");
    });
    expect(answer("outer")).toBe("false");
  });

  for (const strict of [false, true]) {
    const suffix = strict ? " (StrictMode)" : "";
    const wrap = (node: ReactNode): ReactNode =>
      strict ? <StrictMode>{node}</StrictMode> : node;

    it(`is true in the first render of an item mounted during its drag${suffix}`, () => {
      const log: Array<[string, boolean]> = [];
      let showLate: (show: boolean) => void = () => {};

      function Board() {
        const [late, setLate] = useState(false);
        showLate = setLate;

        return (
          <DragProvider dragOverlay={() => <div data-testid="overlay" />}>
            <DraggableBox draggableId="a" />
            {late ? <AnswerProbe draggableId="a" label="late" log={log} /> : null}
          </DragProvider>
        );
      }

      render(wrap(<Board />));
      startKeyboardDrag(screen.getByTestId("item-a"));
      act(() => {
        showLate(true);
      });

      expect(log.filter(([label]) => label === "late")).toEqual(
        strict
          ? [
              ["late", true],
              ["late", true],
            ]
          : [["late", true]],
      );
      act(() => {
        dispatchKeyDown(window, "Escape");
      });
      expect(answer("late")).toBe("false");
    });

    it(`answers for a changed draggableId or group in the same render${suffix}`, () => {
      const log: Array<[string, boolean]> = [];
      let setProbe: (probe: { draggableId: string; group: string }) => void =
        () => {};

      function Board() {
        const [probe, setProbeState] = useState({
          draggableId: "b",
          group: "items",
        });
        setProbe = setProbeState;

        return (
          <DragProvider>
            <DraggableBox draggableId="a" group="items" />
            <AnswerProbe
              draggableId={probe.draggableId}
              group={probe.group}
              label="probe"
              log={log}
            />
          </DragProvider>
        );
      }

      render(wrap(<Board />));
      startKeyboardDrag(screen.getByTestId("item-a"));
      expect(answer("probe")).toBe("false");

      log.length = 0;
      act(() => {
        setProbe({ draggableId: "a", group: "items" });
      });
      expect(log).toEqual([["probe", true]]);

      log.length = 0;
      act(() => {
        setProbe({ draggableId: "a", group: "other" });
      });
      expect(log).toEqual([["probe", false]]);

      log.length = 0;
      act(() => {
        setProbe({ draggableId: "a", group: "items" });
      });
      expect(log).toEqual([["probe", true]]);

      act(() => {
        dispatchKeyDown(window, "Escape");
      });
      expect(answer("probe")).toBe("false");
    });

    it(`does not lose a drag that starts in the commit that mounts the item${suffix}`, () => {
      const log: Array<[string, boolean]> = [];
      let mount: () => void = () => {};

      // Starts a keyboard drag of "a" from its layout effect, which runs in
      // the same commit as, and before, the layout effects of the probe
      // after it: the probe rendered before the drag started and subscribes
      // after it.
      let started = false;

      function StartDragOnMount() {
        useLayoutEffect(() => {
          // StrictMode runs this effect twice; a second Space would drop.
          if (started) {
            return;
          }

          started = true;
          const element = document.querySelector<HTMLElement>(
            '[data-testid="item-a"]',
          );
          element?.focus();
          dispatchKeyDown(element!, "Space");
        }, []);
        return null;
      }

      function Board() {
        const [mounted, setMounted] = useState(false);
        mount = () => setMounted(true);

        return (
          <DragProvider dragOverlay={() => <div data-testid="overlay" />}>
            <DraggableBox draggableId="a" />
            {mounted ? <StartDragOnMount /> : null}
            {mounted ? <AnswerProbe draggableId="a" label="new" log={log} /> : null}
          </DragProvider>
        );
      }

      render(wrap(<Board />));
      act(() => {
        mount();
      });

      expect(screen.getByTestId("overlay")).toBeInTheDocument();
      // The first commit rendered the answer from before the drag, and the
      // check after subscribing corrected it before the browser could paint.
      expect(log[0]).toEqual(["new", false]);
      expect(log.at(-1)).toEqual(["new", true]);
      expect(answer("new")).toBe("true");

      act(() => {
        dispatchKeyDown(window, "Escape");
      });
      expect(answer("new")).toBe("false");
    });

    it(`does not lose a drag that ends in the commit that mounts the item${suffix}`, () => {
      const log: Array<[string, boolean]> = [];
      let mount: () => void = () => {};

      function EndDragOnMount() {
        useLayoutEffect(() => {
          dispatchKeyDown(window, "Escape");
        }, []);
        return null;
      }

      function Board() {
        const [mounted, setMounted] = useState(false);
        mount = () => setMounted(true);

        return (
          <DragProvider dragOverlay={() => <div data-testid="overlay" />}>
            <DraggableBox draggableId="a" />
            {mounted ? <EndDragOnMount /> : null}
            {mounted ? <AnswerProbe draggableId="a" label="new" log={log} /> : null}
          </DragProvider>
        );
      }

      render(wrap(<Board />));
      startKeyboardDrag(screen.getByTestId("item-a"));
      act(() => {
        mount();
      });

      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      expect(log[0]).toEqual(["new", true]);
      expect(log.at(-1)).toEqual(["new", false]);
      expect(answer("new")).toBe("false");
    });
  }

  describe("is false after a drag, however it ended", () => {
    function Board({
      overlayRelease = "auto",
      withOverlay = true,
      onDragStart,
      onDrop,
    }: {
      overlayRelease?: OverlayReleaseMode;
      withOverlay?: boolean;
      onDragStart?: () => void;
      onDrop?: () => void;
    }) {
      return (
        <DragProvider
          dragOverlay={
            withOverlay
              ? (input) => <ManualOverlay input={input} />
              : undefined
          }
          overlayRelease={overlayRelease}
          onDragStart={onDragStart}
          onDrop={onDrop}
        >
          <DraggableBox draggableId="a" />
          <Target />
          <AnswerProbe draggableId="a" />
          <CancelProbe />
          <StoreProbe />
        </DragProvider>
      );
    }

    function pointerDragIntoTarget(raf: ReturnType<typeof installMockRaf>): void {
      stubBoundingClientRect(
        screen.getByTestId("item-a"),
        createRect({ width: 20, height: 20 }),
      );
      stubBoundingClientRect(screen.getByTestId("target"), targetRect);
      act(() => {
        dispatchPointerDown(screen.getByTestId("item-a"), {
          clientX: 5,
          clientY: 5,
        });
        dispatchPointerMove(window, { clientX: 220, clientY: 20 });
        raf.flush();
      });
      expect(answer("a")).toBe("true");
    }

    it("dropped on a target", () => {
      const raf = installMockRaf();
      render(<Board />);
      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("dropped outside any target", () => {
      const raf = installMockRaf();
      render(<Board />);
      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerMove(window, { clientX: 600, clientY: 600 });
        raf.flush();
        dispatchPointerUp(window, { clientX: 600, clientY: 600 });
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("cancelled by Escape, by pointercancel and by useCancelDrag", () => {
      const raf = installMockRaf();
      render(<Board />);

      startKeyboardDrag(screen.getByTestId("item-a"));
      expect(answer("a")).toBe("true");
      act(() => {
        dispatchKeyDown(window, "Escape");
      });
      expect(answer("a")).toBe("false");

      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerCancel(window, { clientX: 220, clientY: 20 });
      });
      expect(answer("a")).toBe("false");

      pointerDragIntoTarget(raf);
      act(() => {
        cancelDragFromApp?.();
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("with a manual release: true until the released overlay is removed", () => {
      const raf = installMockRaf();
      render(<Board overlayRelease="manual" />);
      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      });
      expect(screen.getByTestId("overlay")).toHaveAttribute(
        "data-phase",
        "released",
      );
      expect(answer("a")).toBe("true");

      act(() => {
        removeOverlayFromApp?.();
      });
      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      expect(answer("a")).toBe("false");

      // A cancel is released the same way.
      startKeyboardDrag(screen.getByTestId("item-a"));
      act(() => {
        dispatchKeyDown(window, "Escape");
      });
      expect(answer("a")).toBe("true");
      act(() => {
        removeOverlayFromApp?.();
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("with a manual release and no dragOverlay: false at the drop", () => {
      const raf = installMockRaf();
      render(<Board overlayRelease="manual" withOverlay={false} />);
      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("the overlay turned off during the drag: true until the drop", () => {
      const raf = installMockRaf();
      const { rerender } = render(<Board />);
      pointerDragIntoTarget(raf);

      rerender(<Board withOverlay={false} />);
      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      expect(answer("a")).toBe("true");

      act(() => {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      });
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("the overlay turned off while a released overlay is shown", () => {
      const raf = installMockRaf();
      const { rerender } = render(<Board overlayRelease="manual" />);
      pointerDragIntoTarget(raf);
      act(() => {
        dispatchPointerUp(window, { clientX: 220, clientY: 20 });
      });
      expect(answer("a")).toBe("true");

      rerender(<Board overlayRelease="manual" withOverlay={false} />);
      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("an error thrown by onDragStart", () => {
      const captured = captureErrors();
      render(
        <Board
          onDragStart={() => {
            throw new Error("start failed");
          }}
        />,
      );

      try {
        startKeyboardDrag(screen.getByTestId("item-a"));
      } catch (error) {
        captured.errors.push(error);
      }
      captured.restore();

      expect(captured.errors).toContainEqual(new Error("start failed"));
      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      expect(answer("a")).toBe("false");
      expect(capturedStore?.isDragged("a", "default")).toBe(false);
    });

    it("an error thrown by onDrop", () => {
      const raf = installMockRaf();
      const captured = captureErrors();
      render(
        <Board
          onDrop={() => {
            throw new Error("drop failed");
          }}
        />,
      );
      pointerDragIntoTarget(raf);

      try {
        act(() => {
          dispatchPointerUp(window, { clientX: 220, clientY: 20 });
        });
      } catch (error) {
        captured.errors.push(error);
      }
      captured.restore();

      expect(captured.errors).toContainEqual(new Error("drop failed"));
      expect(answer("a")).toBe("false");
      raf.restore();
    });

    it("the provider unmounted during the drag", () => {
      const raf = installMockRaf();
      const { unmount } = render(<Board />);
      const store = capturedStore;
      pointerDragIntoTarget(raf);
      expect(store?.isDragged("a", "default")).toBe(true);

      // The runtime tears the drag down (onActiveDragReset) and clears the
      // overlay host, which clears the dragged item.
      unmount();
      expect(store?.isDragged("a", "default")).toBe(false);
      raf.restore();
    });

    it("the provider remounted: the new provider's items are false", () => {
      const raf = installMockRaf();
      const { rerender } = render(
        <div key="first">
          <Board />
        </div>,
      );
      pointerDragIntoTarget(raf);
      rerender(
        <div key="second">
          <Board />
        </div>,
      );
      expect(answer("a")).toBe("false");
      expect(screen.queryByTestId("overlay")).not.toBeInTheDocument();
      raf.restore();
    });
  });
});

// ---------------------------------------------------------------------------
// An answer requested but not yet committed
// ---------------------------------------------------------------------------

describe("useIsDragging keeps an answer it asked for until React commits it", () => {
  let cancelInTransition: (() => void) | null = null;
  let setSuspended: ((suspended: boolean) => void) | null = null;
  let rerenderItem: (() => void) | null = null;
  let suspension: Promise<void> | null = null;

  function TransitionCancelProbe() {
    cancelInTransition = useCancelDrag();
    return null;
  }

  function Suspender() {
    const [suspended, setSuspendedState] = useState(false);
    setSuspended = setSuspendedState;

    if (suspended && suspension !== null) {
      throw suspension;
    }

    return null;
  }

  function PendingAnswerItem({ draggableId }: { draggableId: string }) {
    const [count, setCount] = useState(0);

    if (draggableId === "b") {
      rerenderItem = () => setCount((current) => current + 1);
    }

    const isDragging = useIsDragging({ draggableId });
    const draggableProps = useDraggable<HTMLDivElement>({ draggableId });

    return (
      <div
        data-testid={`item-${draggableId}`}
        data-dragging={String(isDragging)}
        data-count={count}
        {...draggableProps}
      />
    );
  }

  function PendingAnswerApp() {
    return (
      <DragProvider dragOverlay={() => <div data-testid="overlay" />}>
        {["a", "b", "c"].map((id) => (
          <PendingAnswerItem key={id} draggableId={id} />
        ))}
        <TransitionCancelProbe />
        <Suspense fallback={null}>
          <Suspender />
        </Suspense>
      </DragProvider>
    );
  }

  function readItemB(): { item: string | null; overlay: boolean } {
    return {
      item: screen.getByTestId("item-b").getAttribute("data-dragging"),
      overlay: screen.queryByTestId("overlay") !== null,
    };
  }

  for (const strict of [false, true]) {
    for (const renderInBetween of [false, true]) {
      const label = `${renderInBetween ? "the item renders in between, " : ""}${strict ? "StrictMode" : "no StrictMode"}`;

      it(`a drag cancelled in a suspended transition, then picked up again: ${label}`, async () => {
        let releaseSuspension: () => void = () => {};
        suspension = new Promise<void>((resolve) => {
          releaseSuspension = resolve;
        });
        const app = <PendingAnswerApp />;
        render(strict ? <StrictMode>{app}</StrictMode> : app);
        ["a", "b", "c"].forEach((id, index) => {
          stubBoundingClientRect(
            screen.getByTestId(`item-${id}`),
            createRect({ left: 0, top: index * 30, width: 20, height: 20 }),
          );
        });
        const environment = globalThis as ActEnvironment;
        const previousActEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
        environment.IS_REACT_ACT_ENVIRONMENT = false;

        try {
          const source = screen.getByTestId("item-b");
          source.focus();
          dispatchKeyDown(source, "Space");
          await settle();
          expect(readItemB()).toEqual({ item: "true", overlay: true });

          // The cancel is made in a transition that suspends, so its updates
          // (the item's false among them) stay pending.
          startTransition(() => {
            cancelInTransition?.();
            setSuspended?.(true);
          });
          await settle();
          expect(readItemB()).toEqual({ item: "true", overlay: true });

          if (renderInBetween) {
            // The item commits again, still with its old answer.
            flushSync(() => {
              rerenderItem?.();
            });
            await settle();
            expect(readItemB()).toEqual({ item: "true", overlay: true });
          }

          // Picked up again: true is asked for again over the pending false.
          source.focus();
          dispatchKeyDown(source, "Space");
          await settle();
          expect(readItemB()).toEqual({ item: "true", overlay: true });

          // The transition gets through; the second drag is still going on.
          suspension = null;
          releaseSuspension();
          await settle();
          await wait(50);
          await settle();
          expect(readItemB()).toEqual({ item: "true", overlay: true });
        } finally {
          environment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
          suspension = null;
          releaseSuspension();
          act(() => {
            dispatchKeyDown(window, "Escape");
          });
        }

        expect(readItemB()).toEqual({ item: "false", overlay: false });
      });
    }
  }
});
