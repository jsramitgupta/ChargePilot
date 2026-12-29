export default function LoadingGuide() {
  return (
    <main
      id="main-content"
      className="article-content guide-loading"
      aria-busy="true"
      aria-label="Loading guide"
    >
      <span className="loading-bar loading-kicker" />
      <span className="loading-bar loading-title" />
      <span className="loading-bar loading-summary" />
      <span className="loading-bar loading-meta" />
      <div className="loading-body" aria-hidden="true">
        <span className="loading-bar" />
        <span className="loading-bar" />
        <span className="loading-bar" />
        <span className="loading-bar loading-short" />
      </div>
    </main>
  );
}
