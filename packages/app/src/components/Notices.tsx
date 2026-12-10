import { useCallback, useState } from "react";
import "./Notices.css";

export interface Notice {
  id: string;
  text: string;
}

/**
 * What a page has just done, said once it is done: a crystal forged, a crystal shattered. A card that goes away with
 * its crystal cannot say it itself, so the page keeps the words until the player dismisses them.
 */
export function useNotices() {
  const [list, setList] = useState<Notice[]>([]);
  const add = useCallback((id: string, text: string) => {
    setList((current) => [...current.filter((notice) => notice.id !== id), { id, text }]);
  }, []);
  const dismiss = useCallback((id: string) => {
    setList((current) => current.filter((notice) => notice.id !== id));
  }, []);
  return { list, add, dismiss };
}

/** The notices, read out as they arrive (`role="status"`), each with a button that dismisses it. */
export function Notices({ notices, onDismiss }: { notices: readonly Notice[]; onDismiss: (id: string) => void }) {
  return (
    <div className="notices" role="status">
      {notices.map((notice) => (
        <p key={notice.id} className="notice">
          <span>{notice.text}</span>
          <button type="button" className="secondary notice__dismiss" onClick={() => onDismiss(notice.id)}>
            Chiudi
          </button>
        </p>
      ))}
    </div>
  );
}
