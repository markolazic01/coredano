/**
 * Copies text; false when the browser refuses (permission denied, no focus, no clipboard API),
 * so the button can say so instead of an uncaught rejection and silence.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    // navigator.clipboard is missing outside a secure context, whatever its type says.
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (!clipboard) return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
