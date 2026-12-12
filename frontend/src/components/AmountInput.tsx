import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatUnits } from "../lib/format";
import {
  amountMessage,
  amountProblem,
  caretAfter,
  cleanAmount,
  groupAmount,
  MAX_DECIMALS,
  significantBefore,
} from "../lib/amountInput";

/**
 * The amount field: a big numeric input with separators, its unit, a Max chip, and one line
 * under it: the hint, or the error (vermilion ring, a short shake, role="alert"). The value is
 * a plain decimal string ("1250.5") for parseUnits. The error shows once the person has typed
 * or left the field, never on an untouched empty field. `error` overrides the built-in rules
 * (a screen's own check, e.g. lendMessage).
 */
export function AmountInput({
  label,
  value,
  onChange,
  decimals,
  ticker,
  min,
  max,
  error,
  hint,
  id: idProp,
  testId,
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (plain: string) => void;
  decimals: number;
  ticker: string;
  min?: bigint | undefined;
  /** the wallet balance: the Max chip fills it; null hides the chip (no wallet yet) */
  max?: bigint | null | undefined;
  error?: string | null | undefined;
  hint?: string | undefined;
  id?: string | undefined;
  testId?: string | undefined;
  disabled?: boolean;
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  const lineId = `${id}-line`;
  const unitId = `${id}-unit`;
  const input = useRef<HTMLInputElement>(null);
  const caret = useRef<number | null>(null);
  const [touched, setTouched] = useState(value !== "");
  const shown = groupAmount(value);

  useLayoutEffect(() => {
    const el = input.current;
    if (caret.current === null || !el || document.activeElement !== el) return;
    const at = caretAfter(shown, caret.current);
    el.setSelectionRange(at, at);
    caret.current = null;
  }, [shown]);

  const problem = amountProblem({ text: value, decimals, min, max });
  const message =
    error !== undefined
      ? error
      : problem
        ? amountMessage(problem, decimals, ticker)
        : null;
  const showError = touched && message !== null && message !== "";
  const places = Math.min(decimals, MAX_DECIMALS);

  return (
    <div className="yl-amount">
      <label htmlFor={id} className="yl-amount-label">
        {label}
      </label>
      <div className={`yl-field${showError ? " yl-field--err" : ""}`}>
        <input
          ref={input}
          id={id}
          data-testid={testId}
          value={shown}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          placeholder="0"
          disabled={disabled}
          aria-invalid={showError}
          aria-describedby={showError || hint ? `${unitId} ${lineId}` : unitId}
          onChange={(e) => {
            const raw = e.target.value;
            caret.current = significantBefore(
              raw,
              e.target.selectionStart ?? raw.length,
            );
            setTouched(true);
            onChange(cleanAmount(raw, decimals));
          }}
          onBlur={() => {
            setTouched(true);
          }}
        />
        <span id={unitId} className="yl-field-unit">
          {ticker}
        </span>
        {max !== undefined && max !== null && (
          <button
            type="button"
            className="yl-maxchip"
            aria-label={`Max, ${formatUnits(max, decimals, places)} ${ticker}`}
            disabled={disabled}
            onClick={() => {
              setTouched(true);
              onChange(formatUnits(max, decimals, places).replace(/,/g, ""));
              input.current?.focus();
            }}
          >
            Max
          </button>
        )}
      </div>
      {showError ? (
        // The key restarts the shake when the message changes.
        <p key={message} id={lineId} className="yl-errline" role="alert">
          {message}
        </p>
      ) : (
        hint && (
          <p id={lineId} className="yl-amount-hint num">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
