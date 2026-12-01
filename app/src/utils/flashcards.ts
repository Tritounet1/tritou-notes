import { useEffect, useState } from "react";
import { apiFetch } from "../api";

// Revision cards: the number due now (sidebar badge), refreshed when cards change.

const CHANGED = "tritou:flashcards-changed";

export const notifyFlashcardsChanged = () => window.dispatchEvent(new Event(CHANGED));

export const useDueCards = (enabled: boolean) => {
  const [due, setDue] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      apiFetch("/api/flashcards/count")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => alive && data && setDue(data.due))
        .catch(() => undefined);
    void load();
    // Cards become due as time passes: checked again every 10 minutes.
    const timer = window.setInterval(load, 10 * 60 * 1000);
    window.addEventListener(CHANGED, load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener(CHANGED, load);
    };
  }, [enabled]);
  return due;
};
