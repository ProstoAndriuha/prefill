import type { DocsBase } from "./docs-controller-types";
import type { useDocsControls } from "./useDocsControls";
import { shortcutHint, DOC_STYLES, Tool } from "./docs-ui";

export function renderDocsFormatPanel(c: DocsBase & ReturnType<typeof useDocsControls>) {
  const {
    setPanel,
    fontFamilySelect,
    fontSizeStepper,
    colorControls,
    alignmentButtons,
    spacingControl,
    styleValue,
    applyBlockStyle,
    active,
    chain,
    openLink,
    stepIndent,
    clearFormatting,
    docStyle,
    setStyle,
  } = c;
  const formatPanel = (
    <div className="doc-panel" role="group" aria-label="Formatting panel">
      <div className="doc-panel-row">
        <span className="doc-panel-label">Font</span>
        {fontFamilySelect}
        {fontSizeStepper}
        {colorControls}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Align</span>
        {alignmentButtons}
        {spacingControl}
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Style</span>
        <select aria-label="Block style" value={styleValue} onChange={(e) => applyBlockStyle(e.target.value)}>
          <option value="p">Normal text</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="h3">Heading 3</option>
          <option value="h4">Heading 4</option>
          <option value="quote">Quote</option>
        </select>
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Format</span>
        <Tool icon="bold" label={`Bold (${shortcutHint("B")})`} active={active.bold} onClick={() => chain().toggleBold().run()} />
        <Tool icon="italic" label={`Italic (${shortcutHint("I")})`} active={active.italic} onClick={() => chain().toggleItalic().run()} />
        <Tool icon="underline" label={`Underline (${shortcutHint("U")})`} active={active.underline} onClick={() => chain().toggleUnderline().run()} />
        <Tool icon="strike" label="Strikethrough" active={active.strike} onClick={() => chain().toggleStrike().run()} />
        <Tool icon="link" label={`Insert link (${shortcutHint("K")})`} active={active.link} onClick={openLink} dataLinkTrigger />
        <button type="button" aria-label="Checklist" aria-pressed={active.tasks} onClick={() => chain().toggleTaskList().run()}>☑</button>
        <Tool icon="bullets" label="Bulleted list" active={active.bullets} onClick={() => chain().toggleBulletList().run()} />
        <Tool icon="numbered" label="Numbered list" active={active.numbered} onClick={() => chain().toggleOrderedList().run()} />
        <button type="button" aria-label="Decrease indent" onClick={() => stepIndent(-36)}>⇤</button>
        <button type="button" aria-label="Increase indent" onClick={() => stepIndent(36)}>⇥</button>
        <button type="button" aria-label="Clear formatting" onClick={clearFormatting}>Tx</button>
      </div>
      <div className="doc-panel-row">
        <span className="doc-panel-label">Theme</span>
        <div className="doc-style-chips">
          {DOC_STYLES.map((s) => (
            <button key={s.id} type="button" aria-pressed={docStyle === s.id} onClick={() => setStyle(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className="doc-panel-done" onClick={() => setPanel(false)}>
        Done
      </button>
    </div>
  );

  return formatPanel;
}
