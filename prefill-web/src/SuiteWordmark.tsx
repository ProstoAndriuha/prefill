/** The shared Prefill wordmark used in workspace headers. */
export function SuiteWordmark({ product, tagClass = "" }: { product: string; tagClass?: string }) {
  return (
    <span className="suite-wordmark">
      <svg width="20" height="20" viewBox="0 0 8 8" aria-hidden="true" shapeRendering="crispEdges">
        <path fill="currentColor" d="M1 1h4v1H1zM1 2h1v5H1zM5 2h1v2H5zM2 4h3v1H2zM6 6h1v1H6z" />
      </svg>
      <span className="suite-wordmark-name">prefill</span>
      <span className={`suite-wordmark-product ${tagClass}`}>{product}</span>
    </span>
  );
}
