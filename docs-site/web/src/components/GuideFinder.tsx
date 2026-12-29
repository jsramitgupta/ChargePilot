"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { GuideSummary } from "@/lib/guides";

type AudienceFilter = "all" | "tenant_admin" | "user";

const filters: { value: AudienceFilter; label: string }[] = [
  { value: "all", label: "All topics" },
  { value: "tenant_admin", label: "Tenant admins" },
  { value: "user", label: "Users" },
];

export function GuideFinder({ guides }: { guides: GuideSummary[] }) {
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<AudienceFilter>("all");
  const filteredGuides = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return guides.filter((guide) => {
      const audienceMatches =
        audience === "all" ||
        guide.audience === audience ||
        guide.audience === "all";
      const textMatches =
        normalizedQuery.length === 0 ||
        `${guide.title} ${guide.summary} ${guide.section}`
          .toLocaleLowerCase()
          .includes(normalizedQuery);
      return audienceMatches && textMatches;
    });
  }, [audience, guides, query]);

  return (
    <section
      className="topic-finder"
      id="guide-finder"
      aria-labelledby="topic-finder-heading"
    >
      <div className="finder-heading">
        <div>
          <p className="eyebrow">Browse the guides</p>
          <h2 id="topic-finder-heading">What do you need to do?</h2>
          <p className="finder-summary">
            Search by task, or narrow the list to the guidance written for you.
          </p>
        </div>
        <label className="search-field">
          <span>Search guides</span>
          <input
            autoComplete="off"
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Try “connect a device”"
            type="search"
            value={query}
          />
        </label>
      </div>
      <div className="filter-row" role="group" aria-label="Filter by audience">
        {filters.map((filter) => (
          <button
            aria-pressed={audience === filter.value}
            className={audience === filter.value ? "filter-active" : ""}
            key={filter.value}
            onClick={() => setAudience(filter.value)}
            type="button"
          >
            {filter.label}
          </button>
        ))}
      </div>
      <p className="results-count" aria-live="polite">
        {filteredGuides.length}{" "}
        {filteredGuides.length === 1 ? "guide" : "guides"}
      </p>
      {filteredGuides.length > 0 ? (
        <ul className="topic-list">
          {filteredGuides.map((guide) => (
            <li key={guide.slug}>
              <Link href={`/guides/${guide.slug}`}>
                <span className="topic-copy">
                  <strong>{guide.title}</strong>
                  <span>{guide.summary}</span>
                </span>
                <span className="topic-meta">
                  <span>{guide.section}</span>
                  <span>{guide.readingMinutes} min read</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-search" role="status">
          <p>No guides match those filters.</p>
          <span>Try a shorter search or include all audiences.</span>
          <button
            className="clear-filters"
            onClick={() => {
              setQuery("");
              setAudience("all");
            }}
            type="button"
          >
            Clear search and filters
          </button>
        </div>
      )}
    </section>
  );
}
