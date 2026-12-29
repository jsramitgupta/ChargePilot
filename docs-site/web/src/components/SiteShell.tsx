import Link from "next/link";
import type { GuideSummary } from "@/lib/guides";

export function SiteShell({
  guides,
  activeSlug,
  children,
}: {
  guides: GuideSummary[];
  activeSlug?: string;
  children: React.ReactNode;
}) {
  const sections = groupSections(guides);

  return (
    <div className="site-frame">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header">
        <Link className="brand" href="/" aria-label="ChargePilot help home">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>
            <strong>ChargePilot</strong>
            <small>Documentation</small>
          </span>
        </Link>
        <nav className="header-actions" aria-label="Documentation actions">
          <Link className="browse-link" href="/#guide-finder">
            Browse guides
          </Link>
          <Link
            className="console-link"
            href="https://console-chargepilot.endusercompute.in/login"
          >
            Open ChargePilot
            <svg aria-hidden="true" viewBox="0 0 16 16">
              <path d="M3.5 8h9m-3.5-3.5L12.5 8 9 11.5" />
            </svg>
          </Link>
        </nav>
      </header>
      <nav className="mobile-topic-menu" aria-label="Help topics">
        <details>
          <summary>
            <span>Browse topics</span>
            <span className="mobile-topic-count">{guides.length} guides</span>
          </summary>
          <div className="mobile-topic-panel">
            <TopicSections sections={sections} activeSlug={activeSlug} />
            <p className="rail-footer">
              Need help with your account?{" "}
              <Link href="https://console-chargepilot.endusercompute.in/support">
                Contact support
              </Link>
            </p>
          </div>
        </details>
      </nav>
      <div className="page-frame">
        <aside className="topic-rail" aria-label="Help topics">
          <TopicSections sections={sections} activeSlug={activeSlug} />
          <p className="rail-footer">
            Need help with your account?{" "}
            <Link href="https://console-chargepilot.endusercompute.in/support">
              Contact support
            </Link>
          </p>
        </aside>
        {children}
      </div>
      <footer className="site-footer">
        <span>ChargePilot documentation</span>
        <span>Battery decisions stay on the ChargePilot server.</span>
      </footer>
    </div>
  );
}

function TopicSections({
  sections,
  activeSlug,
}: {
  sections: [string, GuideSummary[]][];
  activeSlug?: string;
}) {
  return (
    <>
      <p className="rail-heading">Documentation</p>
      {sections.map(([section, items]) => (
        <section className="rail-section" key={section}>
          <h2>{section}</h2>
          <ul>
            {items.map((guide) => (
              <li key={guide.slug}>
                <Link
                  aria-current={guide.slug === activeSlug ? "page" : undefined}
                  className={
                    guide.slug === activeSlug ? "active-topic" : undefined
                  }
                  href={`/guides/${guide.slug}`}
                >
                  {guide.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function groupSections(guides: GuideSummary[]) {
  const groups = new Map<string, GuideSummary[]>();
  for (const guide of guides) {
    const section = groups.get(guide.section) ?? [];
    section.push(guide);
    groups.set(guide.section, section);
  }
  return [...groups.entries()];
}
