use super::*;

pub(super) fn rewrite_modules(js: &str, portal: &str) -> String {
    MODULE_SPECIFIER.replace_all(js, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    }).into_owned()
}

pub(super) fn is_portal_reference(path: &str, portal: &str) -> bool {
    path == portal || path.strip_prefix(portal).is_some_and(|rest| rest.starts_with('/'))
}

pub(super) fn rewrite_css(css: &str, portal: &str) -> String {
    CSS_URL.replace_all(css, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    }).into_owned()
}

pub(super) fn rewrite_html(bytes: &[u8], portal: &str) -> Vec<u8> {
    let html = String::from_utf8_lossy(bytes);
    let html = ROOT_ATTRIBUTE.replace_all(&html, |c: &regex::Captures<'_>| {
        if is_portal_reference(&c[2], portal) {
            c[0].to_owned()
        } else {
            format!("{}{}{}{}", &c[1], portal, &c[2], &c[3])
        }
    });
    let html = rewrite_css(&html, portal);
    // Install before application scripts execute, including scripts in <head>.
    let shim = format!(r#"<script>(function(){{
const base={base};
function map(value){{
  if(typeof value!=='string')return value;
  if(value.startsWith('/')&&!value.startsWith('//')&&value!==base&&!value.startsWith(base+'/'))
    return base+value;
  return value;
}}
const fetchOriginal=window.fetch;
if(fetchOriginal)window.fetch=function(input,init){{
  if(input instanceof Request){{
    const url=new URL(input.url);
    if(url.origin===location.origin){{
      const path=map(url.pathname+url.search+url.hash);
      if(path!==url.pathname+url.search+url.hash)input=new Request(new URL(path,location.origin),input);
    }}
  }}else input=map(input);
  return fetchOriginal.call(this,input,init);
}};
const open=XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open=function(method,url,...args){{
  return open.call(this,method,map(url),...args);
}};
}})();</script>"#, base=serde_json::to_string(portal).unwrap());
    let mut out = html;
    let position = out.to_ascii_lowercase().find("<head>")
        .map(|i| i + 6)
        .or_else(|| out.to_ascii_lowercase().find("<script"))
        .unwrap_or_else(|| {
            if out.to_ascii_lowercase().starts_with("<!doctype") {
                out.find('>').map(|i| i + 1).unwrap_or(0)
            } else { 0 }
        });
    out.insert_str(position, &shim);
    inject_overlay(out.as_bytes())
}
