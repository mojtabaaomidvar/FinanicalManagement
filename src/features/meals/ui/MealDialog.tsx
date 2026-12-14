import { type ReactNode } from "react";
import { Modal } from "@/shared/ui";

/** Meal dialogs use the same viewport, focus and scroll policy as other forms. */
export function MealDialog({ open, title, onClose, children, fullscreenOnMobile }: {
  open: boolean; title: ReactNode; onClose: () => void; children: ReactNode;
  fullscreenOnMobile?: boolean;
}) {
  return <Modal open={open} onClose={onClose} title={title} sheetClassName="meals-sheet" dragToClose fullscreenOnMobile={fullscreenOnMobile}>
    {children}
  </Modal>;
}
