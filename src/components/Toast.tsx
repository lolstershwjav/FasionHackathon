import { useStore } from '../store';

export function Toast() {
  const toast = useStore((s) => s.toast);
  return (
    <div className="toast-region" aria-live="polite">
      {toast && (
        <div className="toast" key={toast}>
          {toast}
        </div>
      )}
    </div>
  );
}
