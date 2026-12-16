// First-run guide: a short step-by-step overlay. Shown once (remembered in
// localStorage on this PC) and again from the "?" button in the header.
import { useEffect, useState } from "react";
import type { Dict } from "./i18n";

const SEEN_KEY = "patternpilot.guideSeen.v1";

export function guideSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    /* private storage unavailable: the guide simply shows again next time */
  }
}

export default function Guide({
  t,
  onClose,
  onOpenSettings,
}: {
  t: Dict;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const [i, setI] = useState(0);
  const steps = t.guideSteps;
  const step = steps[i];
  const last = i === steps.length - 1;
  const close = () => {
    markSeen();
    onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight" && !last) setI(i + 1);
      if (e.key === "ArrowLeft" && i > 0) setI(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div
      className="guide-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t.guideHelp}
    >
      <div className="guide">
        <div className="guide-content">
          <div className="guide-top caption muted">
            <span>{t.guideStep(i + 1, steps.length)}</span>
            <button className="subtle small" onClick={close}>
              {t.guideSkip}
            </button>
          </div>
          <h2>{step.title}</h2>
          <p>{step.body}</p>
          {"settings" in step && step.settings && (
            <button
              className="subtle link"
              onClick={() => {
                markSeen();
                onOpenSettings();
              }}
            >
              {t.guideOpenSettings}
            </button>
          )}
          <div className="guide-dots">
            {steps.map((_, k) => (
              <button
                key={k}
                className={`dot-btn ${k === i ? "on" : ""}`}
                onClick={() => setI(k)}
                aria-label={t.guideStep(k + 1, steps.length)}
              />
            ))}
          </div>
        </div>
        <div className="guide-actions">
          {last ? (
            <button className="accent" onClick={close}>
              {t.guideDone}
            </button>
          ) : (
            <button className="accent" onClick={() => setI(i + 1)}>
              {t.guideNext}
            </button>
          )}
          <button onClick={() => setI(i - 1)} disabled={i === 0}>
            {t.guideBack}
          </button>
        </div>
      </div>
    </div>
  );
}
