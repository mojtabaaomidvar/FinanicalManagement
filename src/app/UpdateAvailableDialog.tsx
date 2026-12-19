import { Modal } from "@/shared/ui/Modal";
import "./UpdateAvailableDialog.css";

export function UpdateAvailableDialog({ open, onUpdate, onDismiss }: {
  open: boolean;
  onUpdate: () => void;
  onDismiss: () => void;
}) {
  return (
    <Modal open={open} onClose={onDismiss} title="نسخهٔ جدید موجود است" sheetClassName="update-available-sheet">
      <p className="modal-sub update-available-text">
        نسخهٔ تازه‌ای از خانه‌یار منتشر شده است. می‌توانید همین حالا به‌روزرسانی کنید یا فعلاً با همین نسخه ادامه دهید.
      </p>
      <div className="modal-actions update-available-actions">
        <button type="button" className="btn-secondary" onClick={onDismiss}>فعلاً نه</button>
        <button type="button" className="btn-primary" onClick={onUpdate}>به‌روزرسانی</button>
      </div>
    </Modal>
  );
}
