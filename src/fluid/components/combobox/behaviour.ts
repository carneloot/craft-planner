/** Works around Effect UI's controlled-input writer: when a keystroke
 * replaces a selection, the input is first redrawn with its old value and
 * selection, which then maps onto the new text and leaves the typed
 * characters selected, so the next keystroke replaces them. Effect UI
 * handles `input` in a capture listener on its container, so this listener
 * on the input runs after the redraw and puts the caret after the text. */
export function mountCaretAfterInsert(root: HTMLElement): () => void {
  const fix = (event: Event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !(event instanceof InputEvent)) return;
    if (!event.inputType.startsWith('insert')) return;
    const length = input.value.length;
    if (length > 0 && input.selectionStart === 0 && input.selectionEnd === length)
      input.setSelectionRange(length, length);
  };
  root.addEventListener('input', fix);
  return () => root.removeEventListener('input', fix);
}
