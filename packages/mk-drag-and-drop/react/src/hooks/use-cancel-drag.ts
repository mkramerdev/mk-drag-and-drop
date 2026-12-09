import { useCallback, useContext } from "react";

import { DragContext } from "../drag-context.js";

export function useCancelDrag(): () => void {
  const context = useContext(DragContext);

  if (!context) {
    throw new Error("useCancelDrag must be used inside DragProvider");
  }

  const { runtime } = context;
  return useCallback(() => {
    runtime.cancelDrag();
  }, [runtime]);
}
