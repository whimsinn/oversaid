import { useEffect, useState } from 'react';

/**
 * A deploy replaces the files an open tab still asks for. Reloading fixes that but clears the draft,
 * so the page only says what happened and leaves the moment to the writer.
 */
export function NewVersionNotice() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Without a connection the file is out of reach, not out of date.
    const failed = () => { if (navigator.onLine) setShown(true); };
    window.addEventListener('vite:preloadError', failed);
    return () => window.removeEventListener('vite:preloadError', failed);
  }, []);
  if (!shown) return null;
  return (
    <div className="new-version" role="alert">
      <span>
        A new version of Oversaid is out, so part of this page could not load. Copy your draft and anything else you want to
        keep before you reload. Reloading clears this tab.
      </span>
      <button type="button" className="ws-mini-btn" onClick={() => setShown(false)}>Dismiss</button>
    </div>
  );
}
