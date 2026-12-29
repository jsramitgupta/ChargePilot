"use client";

import Link from "next/link";

export default function SiteError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main-content" className="error-panel" role="alert">
      <p className="eyebrow">Help is temporarily unavailable</p>
      <h1>We couldn’t load the ChargePilot guides.</h1>
      <p>
        The documentation service did not return its published content. Try
        again in a moment, or contact the ChargePilot support team.
      </p>
      <div className="error-actions">
        <button className="button-link" onClick={reset} type="button">
          Try again
        </button>
        <Link
          className="secondary-link"
          href="https://console-chargepilot.endusercompute.in/support"
        >
          Contact support
        </Link>
      </div>
    </main>
  );
}
