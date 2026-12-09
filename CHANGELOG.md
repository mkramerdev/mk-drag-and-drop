# Changelog

All notable package changes will be documented here.

This project is still early, so release notes may stay brief until the public
API settles.

## Unreleased

## 0.5.8

### Fixed

- A pointer drag cancelled while the button is still down (as by Escape
  through `useCancelDrag()` or `cancelDrag()`) no longer ends in a click on
  the dragged item when the button is released. The cancel stopped listening
  to the pointer, so its release went unnoticed and the browser clicked the
  item as if it had simply been clicked: an entry that opens on click opened
  after Escape and release. The runtime now waits for that pointer's release
  and swallows the click that follows, exactly as after a drop. A
  `pointercancel` from the browser or a new press stops the wait without
  swallowing anything, and a press released before the drag activated still
  clicks.

## 0.5.7

### Added

- React: added `useIsDragging({ draggableId, group })`, which tells an item
  whether it is the one the nearest `DragProvider` drags: from the start of the
  drag until the drag ends, or with `overlayRelease="manual"` until the
  released overlay is removed. Give the dragged item its look (hidden, dimmed,
  a placeholder) through this hook in the item instead of keeping the dragged
  ID in state set from `onDragStart`: that state rendered the component holding
  it and every item below it at the pickup and at the end, while the hook
  renders only the dragged item, and nothing has to be memoized. Its answer
  changes in the same commit as the overlay appears or goes, and as the
  application's own state from `onDragEnd` and `onDrop`. Apps that keep their
  own state keep working as before. The examples now use the hook.

## 0.5.6

### Fixed

- React: the drag overlay no longer jumps back to where the source stood when
  a pointer drag starts. The overlay host placed its wrapper at the drag state
  it was rendered with, after the provider had already placed it at the latest
  one. When the pointer moved on before React committed the overlay (as when a
  drag starts by activation distance, or by holding while the pointer drifts),
  that wrote an older place. Without StrictMode a later write hid it; under
  StrictMode's effect replay the overlay stayed at the older place until the
  next pointer move (since 0.5.4). The overlay is now placed only at the latest
  drag state, from the moment it appears. Because the overlay was also
  measured at that older place, the `overlayRect` the runtime reports (in
  `onDragUpdate`, and used by rect targeting such as
  `maxOverlayCenterDistanceToRect`) was off by the distance the pointer had
  moved before the drag started: until the overlay's first resize observation
  without StrictMode, and for the rest of the drag (or until the overlay was
  remeasured) under StrictMode. It now matches the overlay on screen.

## 0.5.5

### Added

- React: added `useCancelDrag`, which returns the controller's `cancelDrag()`
  for the nearest `DragProvider`. It is a no-op when idle, cancels pending
  activation or an active pointer or keyboard drag, never produces a drop, and
  reports `canceled` to `onDragEnd`. Applications can use it to cancel pointer
  drags on Escape.

## 0.5.4

### Fixed

- React: the overlay host no longer reports a missing overlay measurement from
  its effect cleanup. Under StrictMode effect replay, and when the overlay
  content changed, that made the runtime run one targeting pass with the
  translated source rect in the middle of a drag, which picked a wrong target
  for a source that had become smaller after the drag started.

## 0.5.3

### Fixed

- Enabled pointer drags from links in draggables without a dedicated handle,
  including when the draggable is an anchor. Native link dragging is suppressed
  while activation is pending or active. A quick click and Enter still follow
  the link, and an activated drag suppresses its generated click.

## 0.5.2

### Added

- Added explicit best-effort pointer capture with idempotent cleanup and
  reacquisition after package-owned sortable movement.
- Exported the stable `domDragHandleAttribute` from the DOM and React package
  roots and documented the required mobile handle style contract.

### Fixed

- Suppressed both standard and WebKit text selection during pending and active
  pointer input, with coordinated document ownership and exact inline-property
  restoration.
- Updated shipped handle examples to establish `touch-action: none` before
  mobile gestures begin.

## 0.5.1

### Added

- Added the stable `data-dnd-pointer-drag-active="true"` document-root contract
  for active pointer drags and exported its
  `domPointerDragActiveAttribute` name from both packages.
- Added consumer cursor guidance for overriding explicit descendant cursors
  without injecting package presentation styles.

### Fixed

- Coordinated active pointer-drag markers across multiple runtime scopes in one
  document, with idempotent cleanup and exact restoration of pre-existing
  attribute state after the final lease releases.
- Bound pending and active pointer listeners, timers, animation frames,
  post-drag click suppression, and text-selection suppression to the initiating
  element's document and window so iframe-owned drags release correctly.
- Removed active pointer state before drag-end callbacks and manual overlay
  release rendering, including cancellation, invalid targets, failures, and
  provider/runtime cleanup.

## 0.5.0

### Breaking

- Added the activation-captured `group` to every drag lifecycle event and active
  reset event.
- Added the discriminated `SortablePreview` value to every
  `DragUpdateEvent`. Its `inactive`, `source`, and `projected` states replace
  target-id inference with normalized live placement.
- Sortable updates are now published only after the package-owned preview DOM
  has moved and the current placement has been normalized. Live preview and
  final drop use the same `SortableDropPlacement` normalization path.
- Removed the superseded sortable lifecycle subscription path and any alternate
  preview event shape.

### Added

- Added `DragController.cancelDrag()` so Vanilla owners can cancel pending or
  active input and restore package-owned preview DOM before teardown.
- Added live placement to `recomputeActiveDrag()`, including the documented
  `remeasureDropTargets({ group })` then recompute workflow.
- Added coordinated DOM and React exports and unchanged lifecycle forwarding for
  `SortablePreview` and captured drag groups.
- Added carrier-backed row and logical-column table examples for Vanilla DOM and
  React, with ordinary vertical and horizontal sortables as parity references.
- Added shared six-browser Playwright parity coverage for live projection,
  unequal dimensions, continuous midpoint/reversal trajectories, re-entry,
  cancellation, one-time commits without a drop-time jump, all overlay groups,
  two-axis autoscroll synchronization, and behavior-changing
  remeasure/recompute without another pointer movement.

### Changed

- An activated pointer drag suppresses only its related generated click, while
  a quick pre-activation release and later intentional clicks remain available.
- Interactive button handles remain pointer drag handles, but Space and Enter
  activate the button rather than starting keyboard dragging.

## 0.4.6

### Fixed

- Fixed active and pending pointer drags in the shared DOM runtime becoming
  stuck or using stale positions when descendant application handlers stop
  pointer-event propagation. Global pointer lifecycle events are now observed
  in capture phase for both direct DOM usage and React bindings.

## 0.4.5

### Fixed

- Fixed cross-container sortable preview state so midpoint entry applies to the
  first target in a newly entered list, including container-to-item transitions
  after active-drag recomputes, and subsequent targets in that list return to
  normal sortable placement.
- Fixed the first same-target move after midpoint-based cross-container entry so
  it holds position during same-position recomputes and establishes normal
  movement-responsive placement instead of being delayed by reversal hysteresis.
- Fixed cross-container sortable preview measurement refresh so source and
  destination list items shifted by a preview move do not keep stale target
  rects when a column grows or shrinks.
- Fixed `restrictToContainer` so active drags remeasure the resolved bounds
  element during movement instead of clamping against stale setup-time bounds
  when the container grows or shrinks.
- Fixed sortable preview direction tracking so placement shifts caused only by
  modifier remeasurement do not move a cross-container midpoint preview down
  when the raw pointer has not moved.

## 0.4.2

### Fixed

- Fixed Kanban-style cross-container sortable preview placement with rect-based
  targeting such as `centerToCenter` so the initial side uses the pointer
  position against the target midpoint while active target selection remains
  overlay-center based.
- Fixed cross-container detection after a container preview move by comparing
  against the drag-start source container instead of the live preview parent.

## 0.4.1

### Fixed

- Fixed cross-container sortable preview initial placement so items entering
  another container choose before/after from the target midpoint instead of the
  movement-responsive same-list placement behavior.
- Clarified sortable `placementBoundary` docs for cross-container entry vs
  reversal behavior.

## 0.4.0

### Added

- Added active-drag recompute behavior for rerunning targeting without pointer
  movement.
- Added DOM `controller.recomputeActiveDrag()`.
- Added React `useRecomputeActiveDrag()`.
- Clarified recompute vs remeasure behavior.

## 0.3.0

### Added

- Added `overlayRect: DragRect | null` to drag update and drag end lifecycle
  event data.
- Added DOM `controller.remeasureOverlay()` for manually refreshing cached
  overlay measurement.
- Added `remeasureOverlay` to the DOM `dragOverlay(...)` callback input.
- Added React `useRemeasureOverlay()`.
- Added `remeasureOverlay` to the React `dragOverlay` render input
  (`DragOverlayInput`).
