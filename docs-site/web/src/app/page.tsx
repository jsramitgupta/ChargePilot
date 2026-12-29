import Link from "next/link";
import { GuideFinder } from "@/components/GuideFinder";
import { SiteShell } from "@/components/SiteShell";
import { getGuides } from "@/lib/guides";

export const dynamic = "force-dynamic";

export default async function Home() {
  const guides = await getGuides();
  const latestRelease = guides.find((guide) => guide.section === "Release notes");

  return (
    <SiteShell guides={guides}>
      <main id="main-content" className="home-content">
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">ChargePilot documentation</p>
            <h1>Set up ChargePilot with confidence.</h1>
            <p className="hero-summary">
              Find clear steps for managing workspaces, connecting devices, and
              understanding battery automation.
            </p>
            <Link className="hero-link" href="#guide-finder">
              Find a guide
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <path d="M3.5 8h9m-3.5-3.5L12.5 8 9 11.5" />
              </svg>
            </Link>
          </div>
          <div
            className="power-path"
            role="img"
            aria-label="A fresh battery report informs a server-side rule, which uses a site connector to set a local switch"
          >
            <p className="path-heading">From report to action</p>
            <div className="path-node battery-node">
              <span className="battery-icon" aria-hidden="true">
                <span />
              </span>
              <strong>Battery</strong>
              <small>fresh report</small>
            </div>
            <span className="path-line" aria-hidden="true" />
            <div className="path-node rule-node">
              <span className="rule-icon" aria-hidden="true">
                %
              </span>
              <strong>Rule</strong>
              <small>server decides</small>
            </div>
            <span className="path-line" aria-hidden="true" />
            <div className="path-node connector-node">
              <span className="connector-icon" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <strong>Site connector</strong>
              <small>acts on the LAN</small>
            </div>
            <span className="path-line" aria-hidden="true" />
            <div className="path-node switch-node">
              <span className="switch-icon" aria-hidden="true">
                <i />
              </span>
              <strong>Switch</strong>
              <small>desired state</small>
            </div>
          </div>
        </section>

        {latestRelease && (
          <section className="release-note" aria-labelledby="release-heading">
            <div>
              <p className="eyebrow">Latest release</p>
              <h2 id="release-heading">{latestRelease.title}</h2>
              <p>{latestRelease.summary}</p>
            </div>
            <Link
              className="text-link"
              href={`/guides/${latestRelease.slug}`}
            >
              Read what changed
            </Link>
          </section>
        )}

        <GuideFinder guides={guides} />
      </main>
    </SiteShell>
  );
}
