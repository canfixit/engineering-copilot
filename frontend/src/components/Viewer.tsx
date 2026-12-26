// SPDX-License-Identifier: Apache-2.0
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/** A figure over the whole window, and over the whole screen on request. */
export function Viewer({ title, facts, onClose, children }: {
  title: string;
  facts: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  useEffect(() => {
    const changed = () => { setFull(document.fullscreenElement !== null); };
    document.addEventListener("fullscreenchange", changed);
    return () => { document.removeEventListener("fullscreenchange", changed); };
  }, []);
  // Browsers do not allow a dialog itself to fill the screen, but they do allow its content.
  const toggle = () => {
    const request = full ? document.exitFullscreen() : content.current?.requestFullscreen();
    request?.then(() => { setRefused(false); }, () => { setRefused(true); });
  };
  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-labelledby={id}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <div ref={content} className="viewer-content">
        <div className="viewer-head">
          <h2 id={id}>{title}</h2>
          {facts}
          <span className="space" />
          {refused && <span role="alert">The browser did not allow full screen.</span>}
          {document.fullscreenEnabled && (
            <button type="button" onClick={toggle}>{full ? "Leave full screen" : "Full screen"}</button>
          )}
          <button type="button" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
