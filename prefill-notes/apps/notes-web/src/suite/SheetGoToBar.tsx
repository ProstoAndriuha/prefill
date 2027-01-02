import { useEffect, useRef, useState } from "react";





export function GoToBar({
  currentAddress,
  onJump,
  onClose,
}: {
  currentAddress: string;
  onJump: (ref: string) => boolean;
  onClose: () => void;
}) {
  const [value, setValue] = useState(currentAddress);
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (onJump(value)) {
      onClose();
    } else {
      setInvalid(true);
    }
  };

  return (
    <form className="sheet-goto" role="dialog" aria-label="Go to cell or range" onSubmit={submit}>
      <span className="sheet-goto-label">Go to</span>
      <input
        ref={inputRef}
        type="text"
        aria-label="Cell or range reference"
        placeholder="e.g. B25, A1:D20, Sheet 2!C4"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <button type="submit" className="primary">Go</button>
      <button type="button" aria-label="Close" onClick={onClose}>×</button>
      {invalid && <span className="sheet-goto-err">Invalid cell reference</span>}
    </form>
  );
}

// ── Split Text to Columns Dialog ────────────────────────────────────────────
