import { type FocusEvent, useEffect, useRef, useState } from "react";

/** Opens next to its button, closes with Esc, with a click elsewhere or when the focus goes away */
export function useDropdown() {
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setIsOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      button.current?.focus();
    };
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const onBlur = (event: FocusEvent) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && setIsOpen(false);
  return { isOpen, setIsOpen, box, button, onBlur };
}
