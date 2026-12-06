import { useEffect, useRef } from "react";
export const useDialog = (onClose, busy = false) => {
  const ref = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog?.focus();
    return () => {
      previous?.focus();
    };
  }, []);
  const onKeyDown = (event) => {
    if (event.key === "Escape" && !busy) close.current();
    if (event.key !== "Tab") return;
    const controls = [
      ...(ref.current?.querySelectorAll(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
      ) || []),
    ];
    const first = controls[0],
      last = controls.at(-1);
    if (!controls.length) {
      event.preventDefault();
      return;
    }
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === ref.current)
    ) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return { ref, tabIndex: -1, onKeyDown };
};
