# @mk-drag-and-drop/react

React provider and hooks for `@mk-drag-and-drop/dom`. React forwards the DOM
runtime's public lifecycle events unchanged and re-exports the same event,
placement, targeting, modifier, input, geometry, and overlay types.

```tsx
import {
  DragProvider,
  domPointerDragActiveAttribute,
  useDragHandle,
  useRecomputeActiveDrag,
  useRemeasureDropTargets,
  useSortable,
  type DragUpdateEvent,
  type SortablePreview,
} from "@mk-drag-and-drop/react";
```

There is no separate React preview channel or React placement type.

## Provider scope

One `DragProvider` creates one drag-and-drop scope. Hooks use the nearest
provider, and nested providers are isolated scopes. Nested-provider
coordination is not a special public feature.

Groups within one provider are both target boundaries and lifecycle-routing
identifiers:

```tsx
<DragProvider
  onDragUpdate={(event) => {
    switch (event.group) {
      case "document-blocks":
        break;
      case "table-rows":
        break;
      case "table-columns":
        break;
    }
  }}
>
  <EditorAndTable />
</DragProvider>
```

Do not encode the interaction domain into `draggableId` and do not create
separate providers merely to distinguish rows from columns.

## Final lifecycle contract

```ts
type SortablePreview =
  | { status: "inactive" }
  | { status: "source"; placement: SortableDropPlacement }
  | { status: "projected"; placement: SortableDropPlacement };

type DragStartEvent = {
  draggableId: string;
  group: string;
  source: DragSource;
  pointerPosition: DragPoint;
  sourceRect: DragRect;
};

type DragUpdateEvent = {
  draggableId: string;
  group: string;
  source: DragSource;
  pointerPosition: DragPoint;
  overlayRect: DragRect | null;
  activeDropTargetId: string | null;
  previousDropTargetId: string | null;
  sortablePreview: SortablePreview;
};

type DragEndEvent = {
  draggableId: string;
  group: string;
  source: DragSource;
  result: DragEndResult;
  overlayRect: DragRect | null;
  dropTargetId: string | null;
};

type DropEvent = {
  draggableId: string;
  group: string;
  source: DragSource;
  dropTargetId: string;
  sortablePlacement?: SortableDropPlacement;
};

type ActiveDragResetEvent = {
  draggableId: string;
  group: string;
  source: DragSource;
};
```

The group is captured at successful activation and is unchanged for the whole
session, including announcements and adapter reset. Registration changes can
invalidate the source or target, but cannot alter the event group.

Every normal update includes `sortablePreview`:

| Status      | Meaning                                                                                                                 |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| `inactive`  | The drag is plain or its source is no longer a valid sortable registration in the captured group.                       |
| `source`    | The normalized preview equals the captured source position, including initial/no-target/no-op/returned placement.       |
| `projected` | The normalized preview differs from source, including cross-container, container-only, and retained no-target movement. |

`source` placement has canonical source anchors and null target/side.
Container-only projected placement also has null target/side while container
and sibling anchors identify the projected location.

The provider callback observes the package after sortable preview mutation and
normalization. `DropEvent.sortablePlacement` is produced by that same
normalizer; a successful source/no-op drop omits it. Package carrier DOM has
already been restored when public `onDragEnd` and `onDrop` run. Cancellation
does not synthesize a last update; invalid release produces `invalid-target` and
does not invoke `onDrop`.

## Sortable projection

```tsx
function Row({ id }: { id: string }) {
  const sortable = useSortable<HTMLDivElement>({
    draggableId: id,
    group: "table-rows",
    axis: "vertical",
  });

  return <div {...sortable}>{id}</div>;
}
```

Project application presentation from normalized anchors only:

```ts
function getProjectedOrder(
  canonicalOrder: readonly string[],
  event: DragUpdateEvent,
): readonly string[] {
  if (event.sortablePreview.status === "inactive") return canonicalOrder;
  if (event.sortablePreview.status === "source") return canonicalOrder;

  return applySortablePlacement(
    canonicalOrder,
    event.draggableId,
    event.sortablePreview.placement,
  );
}
```

```tsx
<DragProvider
  onDragUpdate={(event) => {
    if (event.group === tableColumnGroup) {
      setProjectedColumns(getProjectedOrder(canonicalColumns, event));
    }
  }}
  onDragEnd={(event) => {
    if (event.result !== "dropped") clearProjection(event.group);
  }}
  onDrop={(event) => {
    if (event.group === tableColumnGroup && event.sortablePlacement) {
      commitColumnsOnce(event.sortablePlacement);
    }
    clearProjection(event.group);
  }}
>
  <Table />
</DragProvider>
```

`onDragEnd` precedes `onDrop`, so retain successful projected state until the
drop callback commits. Do not mutate canonical React state from
`onDragUpdate`, and do not inspect carrier DOM. `applySortablePlacement` removes
the dragged id and uses target/side or previous/next anchors; it does not run
target selection, midpoint, direction, or hysteresis logic.

## Geometry synchronization hooks

```tsx
function GeometrySync({ group }: { group: string }) {
  const remeasureDropTargets = useRemeasureDropTargets();
  const recomputeActiveDrag = useRecomputeActiveDrag();

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      remeasureDropTargets({ group });
      recomputeActiveDrag();
    });
    return () => cancelAnimationFrame(frame);
  }, [group, remeasureDropTargets, recomputeActiveDrag]);

  return null;
}
```

Remeasurement only refreshes cached geometry. Recompute reuses the last raw
pointer, reapplies modifiers, and publishes via the same completed preview path;
it does not implicitly remeasure. Schedule after projected DOM commit, skip
unchanged orders, allow at most one pending frame, and cancel it on end/unmount.

## Cancelling from the application

`useCancelDrag` returns the controller's `cancelDrag()` for the nearest
provider: it is an idle-safe no-op, cancels pending activation or an active
pointer or keyboard drag, and never produces a drop. `onDragEnd` reports
`canceled`. Pointer drags have no cancel key of their own; an application that
wants Escape to cancel one listens for it and calls this.

## The dragged item's look

An item that looks different while it is dragged (hidden, dimmed, a
placeholder) asks the provider whether it is the dragged one:

```tsx
function Card({ id }: { id: string }) {
  const sortable = useSortable({ draggableId: id, group: "cards" });
  const isDragging = useIsDragging({ draggableId: id, group: "cards" });

  return (
    <div {...sortable} className={isDragging ? "card cardDragging" : "card"} />
  );
}
```

`useIsDragging({ draggableId, group })` (`group` defaults to `"default"`, as in
`useDraggable`) answers for the nearest `DragProvider` and throws outside one.
The same ID in another group is another item. It is true from the start of the
drag until nothing stands in for the item any more:

- with `dragOverlay` and `overlayRelease="auto"`, or without `dragOverlay`:
  until the drag ends, whether it is dropped, dropped on no target, or
  cancelled;
- with `dragOverlay` and `overlayRelease="manual"`: until the released overlay
  is removed with `removeOverlay()`, so the item stays hidden while its
  overlay animates to it;
- a drag that is torn down (the provider unmounts, a lifecycle callback
  throws) ends it as well. If `dragOverlay` is turned off during a drag, it
  stays true until the drag ends; if it is turned off while a released
  overlay is shown, the answer turns false before the browser paints.

It is false before a pointer drag activates, and false on the server. An item
that mounts during its drag is true in its first render.

Keep the dragged look in the item, through this hook, and not in state above
the items set from `onDragStart`. Such state renders the component that holds
it, and with it every item, at the pickup and again at the end. With the hook
only the dragged item renders, once when its answer turns true and once when
it turns false; pointer moves, target changes and remeasurement render
nothing, and nothing needs to be memoized. The provider changes the answer in
the same synchronous step in which it mounts, releases or removes the overlay
and calls `onDragStart`, `onDragEnd` and `onDrop`, and every update made there
(the item's, the overlay's, the application's own `setState`) gets the same
React priority. So the item's look and the overlay change in one commit, and a
dropped item never shows at its old place for a frame. Keep application state
from `onDragStart` for what else needs it, such as what the overlay shows.

## Mobile pointer ownership

`useDragHandle` returns the stable `data-dnd-drag-handle` attribute. Dedicated
handles must declare touch gesture ownership before a gesture begins:

```css
[data-dnd-drag-handle] {
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
}
```

Add the rule to every document or shadow root that renders handles.
`preventDefault()` during `pointerdown`, active pointer capture, and runtime
selection suppression cannot retroactively change native pan/zoom ownership.

For a draggable without a handle, apply `touch-action` to the draggable surface
only if it should own touch movement. `touch-action: none` also prevents normal
page scrolling from gestures that begin on that surface. Axis-specific values
can preserve orthogonal native panning, but native scrolling and dragging
cannot both own the same-axis gesture. If the draggable is an inline anchor,
use a display value such as `inline-block` so `touch-action` applies.

## Descendant menu-button handles

```tsx
function Carrier({ id }: { id: string }) {
  const sortable = useSortable<HTMLDivElement>({
    draggableId: id,
    group: "table-columns",
    axis: "horizontal",
  });
  const handle = useDragHandle<HTMLButtonElement>();

  return (
    <div {...sortable}>
      <button {...handle} type="button" aria-label={`Column ${id} menu`}>
        Menu
      </button>
    </div>
  );
}
```

Pointer activation delay and distance use OR semantics. Without a dedicated
handle, pointer drags can start on links (`a[href]` and `role="link"`), including
when the draggable is itself a link. Buttons, inputs, selects, textareas, options,
elements with `role="button"` or `role="textbox"`, and content-editable elements
are protected from pointer drag starts. When a draggable has a dedicated handle,
pointer drags start only from that handle.

Native browser dragging is suppressed in the draggable subtree while pointer
activation is pending or active. A quick release before activation follows the
link as usual. After activation, the generated click on the initiating draggable
subtree is suppressed. Later intentional clicks work normally.

Keyboard drag starts protect links as well as the controls and editable elements
listed above. Enter on a focused link follows it. Space and Enter still activate
a button or menu when that button is also a pointer drag handle. Use another
appropriate handle or explicit commands for keyboard sorting.

### Active pointer cursor state

The underlying DOM runtime marks the initiating document root with
`data-dnd-pointer-drag-active="true"` only after pointer activation succeeds.
The marker is coordinated across providers in the same document and is removed
as soon as the drag ends, even when a manual overlay release animation
continues. Keyboard dragging never sets it.

Cursor presentation remains application owned:

```css
:root[data-dnd-pointer-drag-active="true"],
:root[data-dnd-pointer-drag-active="true"] *,
:root[data-dnd-pointer-drag-active="true"] *::before,
:root[data-dnd-pointer-drag-active="true"] *::after {
  cursor: grabbing !important;
}
```

The package re-exports `domPointerDragActiveAttribute` for JavaScript and
CSS-in-JS integrations. Shadow roots with explicit cursor styles and iframe
documents require the corresponding consumer CSS in their own style scope.

## Overlays

Sortable behavior does not require an overlay. Pointer targeting works without
one; rect-based targeting needs one. Route blank measurable elements using the
captured group:

```tsx
<DragProvider
  dragOverlay={({ dragState }) => (
    <div
      className={
        dragState.group === "table-rows" ? "rowOverlay" : "columnOverlay"
      }
      aria-hidden="true"
    />
  )}
>
  <Table />
</DragProvider>
```

The package wrapper is pointer-inert. A carrier's source rect, rather than a
thin button's rect, provides initial dimensions; before content measurement the
runtime uses the translated source rect. A returned real blank element can be
measured and may exceed button dimensions. Returning `null` from a configured
callback is not equivalent.

## Public hooks

- `useDraggable`
- `useDroppable`
- `useDropContainer`
- `useSortable`
- `useDragHandle`
- `useRemeasureDropTargets`
- `useRecomputeActiveDrag`
- `useCancelDrag`
- `useIsDragging`
- `useRemeasureOverlay`

`DragProvider` also accepts lifecycle callbacks, announcement callbacks,
pointer/keyboard configuration, targeting, modifiers, `dragOverlay`, and overlay
release configuration. Announcement callbacks receive the same group-bearing
lifecycle events as ordinary callbacks.

The carrier table is runnable at `/carrier-table` in both repository
playgrounds. Its React source is `apps/react-web/src/react/carrierTable.tsx`; the
Vanilla source is `apps/web/src/vanilla/carrierTable.ts`.
