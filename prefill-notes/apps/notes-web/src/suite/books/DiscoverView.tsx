import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";

import { Icon } from "../../icons";
import { sources, sourceNames, type CatalogSource } from "./catalog";

import "./discover.css";
import { EditionCover, libraries, genres, languages } from "./discover-tools";
import type { useDiscoverController } from "./useDiscoverController";

export function DiscoverView({ c }: { c: ReturnType<typeof useDiscoverController> }) {
  const {
    activeFilters,
    card,
    clear,
    current,
    draft,
    failures,
    featured,
    filtersOpen,
    genre,
    hasNext,
    language,
    loadMore,
    loading,
    loadingMore,
    mixed,
    online,
    openLibraryQuery,
    pending,
    query,
    recommendations,
    retry,
    select,
    setDraft,
    setGenre,
    setLanguage,
    setSort,
    setSource,
    showFilters,
    sort,
    source,
    submit,
    visible,
  } = c;
  return (
    <div className="bkd">
      <div className="bkd-intro">
        <div>
          <h1>Discover books</h1>
          <p>Search public catalogs and add available editions to your private library.</p>
        </div>
      </div>
      <form className="bkd-search" onSubmit={submit}>
        <input
          type="search"
          aria-label="Search free ebooks"
          aria-describedby="bkd-search-help"
          placeholder="Title or author"
          value={draft}
          maxLength={160}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="bk-primary" type="submit" aria-label="Search libraries">
          <span className="bkd-search-full">Search libraries</span>
          <span className="bkd-search-short" aria-hidden>
            Search
          </span>
        </button>
      </form>
      <p id="bkd-search-help" className="bkd-help">
        Search is sent to the selected libraries when you choose Search libraries.
      </p>
      {featured && !draft && !genre && source === "all" && !language && sort === "popular" && (
        <section className="bkd-feature" aria-label="Featured edition">
          <div className="bkd-feature-copy">
            <span className="bkd-kicker">Featured edition</span>
            <h2>{featured.title}</h2>
            <p className="bkd-by">by {featured.author}</p>
            <p className="bkd-feature-desc">{featured.description}</p>
            <button className="bk-primary" onClick={() => select(featured)}>
              View edition <span aria-hidden>→</span>
            </button>
          </div>
          <div className="bkd-feature-art">
            <EditionCover book={featured} />
          </div>
        </section>
      )}
      <section aria-labelledby="bkd-shelf-title">
        <div className="bkd-heading">
          <div>
            <h2 id="bkd-shelf-title">Free ebooks</h2>
          </div>
        </div>
        <button
          className="bkd-filter-toggle"
          type="button"
          aria-label="Catalog filters"
          aria-expanded={filtersOpen}
          aria-controls="bkd-catalog-filters"
          onClick={() => showFilters(!filtersOpen)}
        >
          Filters{activeFilters ? " · " + activeFilters + " active" : ""} <ChevronDown className="reading-chevron" style={{ transform: filtersOpen ? "rotate(180deg)" : undefined }} />
        </button>
        <div id="bkd-catalog-filters" className="bkd-controls" data-expanded={filtersOpen}>
          <label>
            Source
            <span className="reading-select"><select
              aria-label="Library source"
              value={source}
              onChange={(e) => setSource(e.target.value as CatalogSource | "all")}
            >
              <option value="all">All libraries</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {sourceNames[s]}
                </option>
              ))}
            </select><ChevronDown /></span>
          </label>
          <label>
            Genre
            <span className="reading-select"><select aria-label="Genre" value={genre} onChange={(e) => setGenre(e.target.value)}>
              <option value="">All genres</option>
              {genres.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select><ChevronDown /></span>
          </label>
          <label>
            Language
            <span className="reading-select"><select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {languages.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select><ChevronDown /></span>
          </label>
          <label>
            Sort
            <span className="reading-select"><select aria-label="Catalog sort" value={sort} onChange={(e) => setSort(e.target.value as "popular" | "new")}>
              <option value="popular">Popular</option>
              <option value="new">New arrivals</option>
            </select><ChevronDown /></span>
          </label>
          {(draft || source !== "all" || genre || language || sort !== "popular") && (
            <button type="button" onClick={clear}>
              Clear filters
            </button>
          )}
        </div>
        {genre && (source === "all" || source === "standard") && (
          <p className="bkd-help">Standard Ebooks matches genres by keyword.</p>
        )}
        {!online && (
          <p className="bkd-notice" role="status">
            You are offline. Browse the bundled editions or open downloaded books in your library.
          </p>
        )}
        {source === "openlibrary" && (!query || query !== openLibraryQuery) && (
          <p className="bkd-notice" role="status">
            Enter a title or author and choose Search libraries to explore Open Library.
          </p>
        )}
        {pending && (
          <p className="bkd-notice" role="status">
            Choose Search libraries to see matching catalog results.
          </p>
        )}
        {loading && (
          <p className="bkd-notice" role="status">
            Searching libraries…
          </p>
        )}
        {!pending &&
          online &&
          failures.map((s) => (
            <div className="bkd-notice" role="status" key={s}>
              <span>
                {sourceNames[s]} · {current[s]?.error}
              </span>
              <button onClick={() => retry((n) => n + 1)}>Retry</button>
            </div>
          ))}
        {!!recommendations.length && (
          <section className="bkd-recommend" aria-labelledby="bkd-recommend-title">
            <p className="bkd-eyebrow">BASED ON YOUR LIBRARY</p>
            <h3 id="bkd-recommend-title">Picked for you</h3>
            <div className="bkd-grid">{recommendations.map(card)}</div>
          </section>
        )}
        {mixed.length ? (
          <>
            <div className="bkd-grid">{mixed.slice(0, visible).map(card)}</div>
            {!pending && online && (visible < mixed.length || hasNext) && (
              <div className="bkd-more">
                <button onClick={() => void loadMore()} disabled={loadingMore || loading}>
                  {loadingMore ? "Loading…" : "Load more books"}
                </button>
              </div>
            )}
          </>
        ) : (
          !loading && (
            <div className="bkd-no-results">
              <h3>No matching books</h3>
              <p>Try another title, author, or filter.</p>
              {!(draft || source !== "all" || genre || language || sort !== "popular") && (
                <button onClick={clear}>Clear filters</button>
              )}
            </div>
          )
        )}
      </section>
      <section className="bkd-libraries" aria-labelledby="bkd-libraries-title">
        <p className="bkd-eyebrow">EXPLORE FURTHER</p>
        <h2 id="bkd-libraries-title">Library websites</h2>
        <p>Some editions require borrowing or are available only on the source website. Links open in a new tab.</p>
        {draft.trim() && (
          <div className="bkd-search-external">
            <div className="bkd-links">
              <a
                href={"https://www.gutenberg.org/ebooks/search/?query=" + encodeURIComponent(draft.trim())}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  <strong>Search Project Gutenberg</strong>
                  <small>Public domain ebooks</small>
                </span>
                <span aria-hidden>↗</span>
              </a>
              <a
                href={"https://openlibrary.org/search?q=" + encodeURIComponent(draft.trim())}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>
                  <strong>Search Open Library</strong>
                  <small>Find editions and borrowing options</small>
                </span>
                <span aria-hidden>↗</span>
              </a>
            </div>
          </div>
        )}
        <div className="bkd-links">
          {libraries.map((l) => (
            <a href={l.url} target="_blank" rel="noopener noreferrer" key={l.name}>
              <span className="bkd-link-icon" aria-hidden>
                <Icon name="file" />
              </span>
              <span>
                <strong>{l.name}</strong>
                <small>{l.detail}</small>
              </span>
              <span aria-hidden>↗</span>
            </a>
          ))}
        </div>
      </section>
    </div>
  );
}
