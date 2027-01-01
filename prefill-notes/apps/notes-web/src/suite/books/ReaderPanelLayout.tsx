import type { useReaderController } from "./useReaderController";
import { ChevronDown } from "../../../../../../prefill-web/src/shared/ChevronDown";

import { defaults, readingPresets } from "./reader-tools";

export function ReaderPanelLayout({ c }: { c: ReturnType<typeof useReaderController> }) {
  const {
    pdf,
    panel,
    prefs,
    fixed,
    preference,
  } = c;
  return (
    <>{panel === "Layout" && (
                  <>
                    <label>
                      Layout
                      <span className="reading-select"><select aria-label="Layout" value={prefs.layout} onChange={(e) => preference({ layout: e.target.value })}>
                        {["Automatic", "Continuous", "Paged", "Spread"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select><ChevronDown /></span>
                    </label>
                    <label>
                      Surface
                      <span className="reading-select"><select aria-label="Surface" value={prefs.theme} onChange={(e) => preference({ theme: e.target.value })}>
                        {["System", "Light", "Sepia", "Dark"].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select><ChevronDown /></span>
                    </label>
                    {!fixed && (
                      <>
                        <div className="bk-presets" role="group" aria-label="Reading presets">
                          {readingPresets.map(({ name, ...preset }) => {
                            const selected =
                              !prefs.publisher &&
                              !prefs.vertical &&
                              prefs.boldness === 400 &&
                              prefs.tracking === 0 &&
                              prefs.align === "start" &&
                              prefs.hyphens &&
                              Object.entries(preset).every(([k, v]) => prefs[k as keyof typeof prefs] === v);
                            return (
                              <button
                                key={name}
                                className="bk-preset"
                                data-preset={name}
                                aria-pressed={selected}
                                onClick={() =>
                                  preference({
                                    ...preset,
                                    publisher: false,
                                    vertical: false,
                                    boldness: 400,
                                    tracking: 0,
                                    align: "start",
                                    hyphens: true,
                                  })
                                }
                              >
                                <span className="bk-preset-sample" aria-hidden="true">
                                  The tide turned.
                                </span>
                                <span>{name}</span>
                              </button>
                            );
                          })}
                        </div>
                        <label>
                          Page transition
                          <span className="reading-select"><select
                            aria-label="Page transition"
                            value={prefs.transition}
                            onChange={(e) => preference({ transition: e.target.value })}
                          >
                            {["Slide", "Fade", "Instant"].map((t) => (
                              <option key={t}>{t}</option>
                            ))}
                          </select><ChevronDown /></span>
                        </label>
                      </>
                    )}
                    {fixed ? (
                      <>
                        <label>
                          Zoom · {prefs.fit ? "Fit page" : Math.round(prefs.zoom * 100) + "%"}
                          <input
                            type="range"
                            min=".5"
                            max="3"
                            step=".1"
                            value={prefs.zoom}
                            onChange={(e) => preference({ zoom: +e.target.value, fit: false })}
                          />
                        </label>
                        <button onClick={() => preference({ zoom: 1, fit: false })}>Fit width</button>
                        <button onClick={() => preference({ fit: true, zoom: 1 })}>Fit page</button>
                        {pdf && <button onClick={() => preference({ rotation: (prefs.rotation + 90) % 360 })}>Rotate 90°</button>}
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.offsetCover}
                              onChange={(e) => preference({ offsetCover: e.target.checked })}
                            />{" "}
                            Show cover alone in spreads
                          </span>
                        </label>
                        {pdf && (
                          <label>
                            <span>
                              <input
                                type="checkbox"
                                checked={prefs.crop}
                                onChange={(e) => preference({ crop: e.target.checked })}
                              />{" "}
                              Crop outer margins
                            </span>
                          </label>
                        )}
                        <button onClick={() => preference({ dim: !prefs.dim })}>
                          {prefs.dim ? "Original colors" : "Dim pages"}
                        </button>
                      </>
                    ) : (
                      <>
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.publisher}
                              onChange={(e) => preference({ publisher: e.target.checked })}
                            />{" "}
                            Publisher formatting
                          </span>
                        </label>
                        <label>
                          Typeface
                          <span className="reading-select"><select value={prefs.font} onChange={(e) => preference({ font: e.target.value })}>
                            {["Georgia", "Palatino", "Prefill Sans", "Prefill Mono", "Verdana", "monospace"].map((f) => (
                              <option key={f}>{f}</option>
                            ))}
                          </select><ChevronDown /></span>
                        </label>
                        {(["size", "spacing", "margin"] as const).map((k) => (
                          <label key={k}>
                            {k} · {prefs[k]}
                            <input
                              type="range"
                              min={k === "size" ? 14 : k === "margin" ? 1 : 1.2}
                              max={k === "size" ? 42 : k === "margin" ? 20 : 2.2}
                              step={k === "spacing" ? 0.05 : 1}
                              value={prefs[k]}
                              onChange={(e) => preference({ [k]: +e.target.value })}
                            />
                          </label>
                        ))}
                        <label>
                          Font weight · {prefs.boldness}
                          <input
                            type="range"
                            min="300"
                            max="800"
                            step="100"
                            value={prefs.boldness}
                            onChange={(e) => preference({ boldness: +e.target.value })}
                          />
                        </label>
                        <label>
                          Letter spacing · {prefs.tracking} em
                          <input
                            type="range"
                            min="0"
                            max=".15"
                            step=".01"
                            value={prefs.tracking}
                            onChange={(e) => preference({ tracking: +e.target.value })}
                          />
                        </label>
                        <label>
                          <span>
                            <input
                              type="checkbox"
                              checked={prefs.hyphens}
                              onChange={(e) => preference({ hyphens: e.target.checked })}
                            />{" "}
                            Hyphenation
                          </span>
                        </label>
                        <button onClick={() => preference({ align: prefs.align === "start" ? "justify" : "start" })}>
                          Toggle justification
                        </button>
                        <button onClick={() => preference({ vertical: !prefs.vertical })}>Toggle vertical text</button>
                      </>
                    )}
                    <button onClick={() => preference({ ...defaults, layout: pdf ? "Continuous" : "Automatic" })}>Reset</button>
                  </>
                )}</>
  );
}
