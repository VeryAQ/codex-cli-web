import { useEffect, type Dispatch, type SetStateAction } from "react";

export function useSidebarDrawerEffects(input: {
  isNarrow: boolean;
  sidebarDrawerOpen: boolean;
  setSidebarDrawerOpen: Dispatch<SetStateAction<boolean>>;
}) {
  useEffect(() => {
    if (input.isNarrow) input.setSidebarDrawerOpen(false);
  }, [input.isNarrow, input.setSidebarDrawerOpen]);

  useEffect(() => {
    if (!input.isNarrow || !input.sidebarDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") input.setSidebarDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [input.isNarrow, input.sidebarDrawerOpen, input.setSidebarDrawerOpen]);
}

