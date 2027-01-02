import "./portal.css";
import { Action, Icon, Tool, SizeInput } from "./portal-tools";
import type { usePortalController } from "./usePortalController";
export function PortalPanelView({ c }: { c: ReturnType<typeof usePortalController> }) {
 const {
    threadId,
    revision,
    startup,
    onStart,
    onTerminal,
    onSource,
    visible,
    data,
    running,
    port,
    framePath,
    address,
    setAddress,
    activated,
    menu,
    setMenu,
    device,
    rotated,
    setRotated,
    custom,
    setCustom,
    zoom,
    setZoom,
    drawer,
    setDrawer,
    drawerHeight,
    logs,
    setLogs,
    annotating,
    elements,
    action,
    setAction,
    comment,
    setComment,
    annotationImage,
    before,
    after,
    difference,
    autoCapture,
    setAutoCapture,
    pending,
    err,
    setErr,
    frame,
    wrapper,
    stage,
    toolbar,
    active,
    command,
    capture,
    selectPort,
    navigate,
    annotate,
    removeElement,
    submitComment,
    changeDevice,
    viewport,
    scale,
    resizeViewport,
    resizeDrawer,
    openExternal,
    fullscreen,
    sendLog,
    toggleMenu,
    actions,
  } = c;
return <div ref={wrapper} className="cp-browser" style={{display:visible ? undefined : "none"}}>
    <div className="cp-toolbar" ref={toolbar}>
      <Tool icon="back" label="Back" disabled={!active} onClick={() => command("back")}/>
      <Tool icon="forward" label="Forward" disabled={!active} onClick={() => command("forward")}/>
      <Tool icon="reload" label="Reload preview" disabled={!active} onClick={() => command("reload")}/>
      <div className="cp-address">
        <Icon name="globe"/>
        <form onSubmit={e => { e.preventDefault(); navigate(); }}>
          <input aria-label="Preview address" value={address} disabled={!active} onChange={e => setAddress(e.target.value)} onFocus={e => e.currentTarget.select()} placeholder="Preview address"/>
        </form>
        <button type="button" className="cp-port" title="Switch port" aria-label="Switch port" onClick={() => toggleMenu("ports")}>{port ? ":" + port : "Ports"}<Icon name="chevron"/></button>
      </div>
      <Tool icon="device" label="Device and zoom" active={menu === "device"} onClick={() => toggleMenu("device")}/>
      <Tool icon="inspect" label="Select elements" active={annotating} disabled={!active} onClick={annotate}/>
      <Tool icon="tools" label="Developer tools" active={drawer !== null} disabled={!active} onClick={() => setDrawer(drawer ? null : "console")}/>
      <Tool icon="more" label="Browser options" active={menu === "more"} onClick={() => toggleMenu("more")}/>
      {menu === "ports" && <div className="cp-popover cp-port-menu">
        <strong>Preview ports</strong>
        {running.map(p => <button type="button" key={p.port} onClick={() => selectPort(p.port)}><span>:{p.port} · {p.service_type ?? "web"}{p.health === "unhealthy" ? " · unhealthy" : ""}</span>{port === p.port && <Icon name="check"/>}</button>)}
        {!running.length && <small>No HTTP services detected</small>}
        <button type="button" onClick={() => { void data.refresh(true); setMenu(null); }}>Scan Ports</button>
      </div>}
      {menu === "device" && <div className="cp-popover">
        <strong>Viewport</strong>
        {(["fit","desktop","tablet","mobile"] as const).map(d => <button type="button" key={d} onClick={() => changeDevice(d)}><span>{d === "fit" ? "Fit window" : d[0].toUpperCase()+d.slice(1)}</span>{device === d && !custom && <Icon name="check"/>}</button>)}
        <div className="cp-menu-row">
          <SizeInput label="Width" value={viewport.width} min={240} onCommit={n => setCustom({...viewport,width:n})}/>
          <SizeInput label="Height" value={viewport.height} min={200} onCommit={n => setCustom({...viewport,height:n})}/>
        </div>
        <button type="button" onClick={() => { if(custom)setCustom({width:custom.height,height:custom.width}); else setRotated(!rotated); }}><span>Rotate</span><Icon name="rotate"/></button>
        <div className="cp-menu-row"><label>Zoom <select value={zoom} onChange={e => setZoom(e.target.value === "fit" ? "fit" : Number(e.target.value))}>
          <option value="fit">Fit</option>{[25,50,75,100,125,150,200].map(n => <option value={n} key={n}>{n}%</option>)}
        </select></label><small>Drag viewport corner to resize</small></div>
      </div>}
      {menu === "more" && <div className="cp-popover">
        <button type="button" disabled={!active} onClick={openExternal}><span>Open externally</span><Icon name="external"/></button>
        <button type="button" onClick={fullscreen}><span>Fullscreen</span><Icon name="expand"/></button>
        <button type="button" onClick={() => { void data.refresh(true); setMenu(null); }}><span>Scan Ports</span><Icon name="scan"/></button>
        {onTerminal && <button type="button" onClick={() => { setMenu(null); onTerminal(); }}><span>Open terminal</span><Icon name="terminal"/></button>}
        {active && <button type="button" onClick={() => { setDrawer("compare"); setMenu(null); }}>Visual comparison</button>}
      </div>}
    </div>
    {data.error && <div className="cp-status" role="status">Discovery failed: {data.error}</div>}
    {err && <div className="cp-status" role="status">{err}<Tool icon="close" label="Dismiss message" onClick={() => setErr(null)}/></div>}
    {active ? <>
      <div className="cp-stage" ref={stage}>
        {activated && <div className="cp-viewport" style={{width:viewport.width * scale,height:viewport.height * scale}}>
          <iframe ref={frame} key={threadId + "-" + port} src={active.url.replace(/\/$/,"") + framePath} title={"Preview :" + port}
            style={{width:viewport.width,height:viewport.height,transform:"scale(" + scale + ")"}}
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals"/>
          <div className="cp-resize" title="Drag to resize viewport" role="separator" aria-label="Resize viewport" onPointerDown={resizeViewport}/>
        </div>}
        {annotating && <div className="cp-composer">
          <div className="cp-composer-head"><strong>{elements.length ? "Selected elements" : "Select elements"}</strong>
            <Tool icon="close" label="Cancel selection" onClick={annotate}/></div>
          {elements.length === 0 ? <small>Click elements in the preview to add them.</small> : <>
            <div className="cp-elements">{elements.map(el => <span key={el.id} title={el.selector}>{el.selector}<button type="button" aria-label={"Remove " + el.selector} onClick={() => removeElement(el.id)}>×</button></span>)}</div>
            <select aria-label="Element action" value={action} onChange={e => setAction(e.target.value as Action)}>{actions.map(([a,label]) => <option value={a} key={a}>{label}</option>)}</select>
            <small>{elements[0].path} · {elements[0].viewport}</small>
            {action === "styles" && <pre>{elements.map(el => el.selector + "\n" + el.styles).join("\n\n")}</pre>}
            {annotationImage ? <a href={annotationImage} download="preview-annotation.png">Save screenshot</a> :
              <button type="button" disabled={pending} onClick={() => capture("annotation")}>Capture screenshot</button>}
            <textarea value={comment} onChange={e => setComment(e.target.value)} placeholder={action === "change" ? "Describe the change" : "Add context (optional)"} maxLength={2000}/>
            <button type="button" className="cp-send" disabled={action === "change" && !comment.trim()} onClick={submitComment}>
              {action === "source" && elements.length === 1 && elements[0].source && onSource ? "Open source" : "Send to agent"} <Icon name="send"/>
            </button>
          </>}
        </div>}
      </div>
      {drawer && <div className="cp-drawer" style={{height:drawerHeight}}>
        <div className="cp-drawer-resize" role="separator" aria-label="Resize developer tools" onPointerDown={resizeDrawer}/>
        <div className="cp-drawer-tabs">
          {(["console","network","logs","compare"] as const).map(t => <button type="button" key={t} className={drawer === t ? "is-active" : ""} onClick={() => setDrawer(t)}>{t[0].toUpperCase()+t.slice(1)}</button>)}
          <span className="cp-spacer"/>
          {drawer !== "compare" && <button type="button" title="Clear logs" onClick={() => setLogs(old => drawer === "logs" ? [] : old.filter(l => l.kind !== drawer))}>Clear</button>}
          <Tool icon="close" label="Close developer tools" onClick={() => setDrawer(null)}/>
        </div>
        <div className="cp-drawer-body">
          {drawer === "compare" ? <>
            <div className="cp-compare-controls">
              <button type="button" disabled={pending} onClick={() => capture("before")}>Capture before</button>
              <button type="button" disabled={!before || pending} onClick={() => capture("after")}>Capture after</button>
              <label><input type="checkbox" checked={autoCapture} disabled={revision == null} onChange={e => setAutoCapture(e.target.checked)}/> Capture after agent changes</label>
              {difference !== null && <span>{difference}% changed</span>}
            </div>
            <div className="cp-images">{[[before,"Before"],[after,"After"]].map(([src,label]) => src && <figure key={label}><img src={src} alt={label ?? ""}/><figcaption>{label} <a href={src} download={"preview-" + label?.toLowerCase() + ".png"}>Save</a></figcaption></figure>)}</div>
            <small>Approximate DOM snapshots omit embedded images, video and form values.</small>
          </> : <>
            {logs.filter(l => drawer === "logs" || l.kind === drawer).map(l => <div className="cp-log" key={l.id}>
              <span className={l.level === "error" ? "cp-error" : ""}>{l.kind} · {l.level}</span><code>{l.message}</code>
              {l.level === "error" && <button type="button" onClick={() => sendLog(l)}>Ask agent</button>}
            </div>)}
            {!logs.some(l => drawer === "logs" || l.kind === drawer) && <small>No {drawer} events yet.</small>}
          </>}
        </div>
      </div>}
    </> : <div className="cp-empty">
      {startup ? <p>{startup}</p> : <p>Start a dev server inside this thread. Port discovery retries automatically while waiting.</p>}
      <div className="cp-empty-actions">
        <button type="button" onClick={() => void data.refresh(true)} disabled={data.loading}>{data.loading ? "Scanning…" : "Scan Ports"}</button>
        {data.scripts.map(s => onStart && <button type="button" key={s.name} onClick={() => onStart("Start the preview using " + s.manager + " run " + s.name + ". Report startup output and any errors.")}>{s.manager} run {s.name}</button>)}
        {onTerminal && <button type="button" onClick={onTerminal}>Open terminal</button>}
      </div>
    </div>}
  </div>;
}
