import { useId, useState } from "react";
import { drepProblem } from "../lib/lendForm";
import type { DRepChoice } from "../lib/tx/builders";

type Kind = DRepChoice["kind"];

/**
 * The borrower's vote (spec 7, Borrow: "optional DRep picker, default
 * abstain"). Reports null while a typed DRep id is not valid yet.
 */
export function DRepPicker({
  value,
  onChange,
  legend = "Your vote while the ADA is locked",
}: {
  value: DRepChoice | null;
  onChange: (d: DRepChoice | null) => void;
  legend?: string;
}) {
  const name = useId();
  const [kind, setKind] = useState<Kind>(value?.kind ?? "abstain");
  const [id, setId] = useState(value?.kind === "drep" ? value.id : "");
  const problem = kind === "drep" && id.trim() !== "" ? drepProblem(id) : null;
  const pick = (k: Kind, text = id) => {
    setKind(k);
    if (k === "drep")
      onChange(
        drepProblem(text) === null ? { kind: "drep", id: text.trim() } : null,
      );
    else onChange({ kind: k });
  };
  return (
    <fieldset className="drep-picker">
      <legend className="strong small">{legend}</legend>
      {(
        [
          [
            "abstain",
            "Abstain",
            "Counts as present, votes no side. The default.",
          ],
          [
            "noConfidence",
            "No confidence",
            "Votes no confidence on every action.",
          ],
          ["drep", "A DRep", "Delegate to a representative you trust."],
        ] as const
      ).map(([k, label, hint]) => (
        <label key={k} className={`choice${kind === k ? " choice--on" : ""}`}>
          <input
            type="radio"
            name={name}
            checked={kind === k}
            onChange={() => {
              pick(k);
            }}
          />
          <span>
            <span className="strong">{label}</span>
            <span className="small muted block">{hint}</span>
          </span>
        </label>
      ))}
      {kind === "drep" && (
        <label className="stack-tight">
          <span className="small strong">DRep id</span>
          <input
            className="text-input mono"
            placeholder="drep1…"
            value={id}
            spellCheck={false}
            aria-invalid={problem !== null}
            onChange={(e) => {
              setId(e.target.value);
              pick("drep", e.target.value);
            }}
          />
          {problem && <span className="field-error">{problem}</span>}
        </label>
      )}
    </fieldset>
  );
}
