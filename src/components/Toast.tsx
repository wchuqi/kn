import { runToastAction } from "../app/controller";
import { useStore } from "../lib/store";

export function Toast() {
  const message = useStore((s) => s.toast);
  const action = useStore((s) => s.toastAction);
  if (!message) return null;
  return (
    <div className="kn-toast" role="status" aria-live="polite">
      {message}
      {action && (
        <button type="button" className="kn-toast-action" onClick={runToastAction}>
          {action}
        </button>
      )}
    </div>
  );
}
