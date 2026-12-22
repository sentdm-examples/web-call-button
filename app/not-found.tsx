import Link from 'next/link';

// The page for an address that does not exist. The default one has no main landmark, so the skip link of the layout would point at nothing.
export default function NotFound() {
  return (
    <div className="app">
      <main id="main" className="frame">
        <section className="band pad page-head">
          <div>
            <p className="eyebrow">404</p>
            <h1>Page not found</h1>
            <p className="lede">This page could not be found.</p>
          </div>
          <div className="head-actions">
            <Link className="btn btn-primary" href="/">
              Back to the start
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
