import { createContext } from "react";

import type { DragRuntimeScope } from "@mk-drag-and-drop/dom/integration";

import type { DraggedItemStore } from "./dragged-item-store.js";

export type DragContextValue = {
  runtime: DragRuntimeScope;
  keyboardDragEnabled: boolean;
  remeasureOverlay: () => void;
  draggedItemStore: DraggedItemStore;
};

export const DragContext = createContext<DragContextValue | null>(null);
