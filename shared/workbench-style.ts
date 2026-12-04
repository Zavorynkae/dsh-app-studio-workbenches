/**
 * Theme-agnostic stylesheet shared by the workbench tabs. It inherits the host
 * text color and uses translucent neutral surfaces, so a workbench reads
 * correctly on both DSH light and dark themes.
 */
const CSS_TEXT = `
.wb{display:flex;flex-direction:column;gap:12px;height:100%;min-height:0;padding:14px;font-size:13.5px;line-height:1.6;color:inherit}
.wb *{box-sizing:border-box}
.wb h4{margin:0 0 6px;font-size:13px;font-weight:600}
.wb .seg{display:flex;gap:4px;flex-wrap:wrap;background:rgba(128,128,128,.12);padding:4px;border-radius:10px}
.wb .seg button{border:0;background:none;color:inherit;opacity:.7;padding:6px 12px;border-radius:7px;cursor:pointer;font-size:13px}
.wb .seg button.on{background:#4c8dff;color:#fff;opacity:1}
.wb .card{background:rgba(128,128,128,.10);border:1px solid rgba(128,128,128,.22);border-radius:11px;padding:12px}
.wb .btn{background:#4c8dff;color:#fff;border:0;border-radius:8px;padding:7px 13px;font-size:13px;cursor:pointer}
.wb .btn:hover{background:#3f7bee}
.wb .btn.g{background:rgba(128,128,128,.16);color:inherit;border:1px solid rgba(128,128,128,.28)}
.wb .btn.g:hover{background:rgba(128,128,128,.26)}
.wb .btn.sm{padding:5px 10px;font-size:12px}
.wb .btn:disabled{opacity:.5;cursor:default}
.wb input,.wb textarea,.wb select{background:rgba(128,128,128,.12);border:1px solid rgba(128,128,128,.28);color:inherit;border-radius:8px;padding:8px 10px;font-size:13px;font-family:inherit;outline:none;width:100%}
.wb input:focus,.wb textarea:focus,.wb select:focus{border-color:#4c8dff}
.wb textarea{resize:vertical;line-height:1.7}
.wb .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.wb .grow{flex:1;min-width:0}
.wb .muted{opacity:.62;font-size:12.5px}
.wb .err{color:#e5484d;font-size:12.5px;white-space:pre-wrap}
.wb .ok{color:#2fa96b}
.wb .warn{color:#c98a12}
.wb .pill{display:inline-block;font-size:11px;background:rgba(76,141,255,.16);border-radius:6px;padding:2px 7px;margin:2px 4px 0 0}
.wb .pill.kind{background:rgba(150,110,220,.18)}
.wb .pill.ok{background:rgba(47,169,107,.16);color:#2fa96b}
.wb .pill.warn{background:rgba(201,138,18,.16);color:#c98a12}
.wb .grid{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
.wb .grid .card.click{cursor:pointer;transition:.12s}
.wb .grid .card.click:hover{border-color:#4c8dff;transform:translateY(-1px)}
.wb .stat{display:flex;gap:10px;flex-wrap:wrap}
.wb .stat .box{background:rgba(128,128,128,.10);border:1px solid rgba(128,128,128,.22);border-radius:10px;padding:8px 14px;min-width:84px}
.wb .stat .box b{font-size:20px;display:block}
.wb .stat .box span{font-size:11px;opacity:.6;text-transform:uppercase;letter-spacing:.03em}
.wb .layer{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
.wb .layertag{font-size:11px;opacity:.55;width:56px;flex:0 0 56px}
.wb table{width:100%;border-collapse:collapse;font-size:12.5px}
.wb th,.wb td{text-align:left;padding:7px 8px;border-bottom:1px solid rgba(128,128,128,.18)}
.wb th{opacity:.6;font-weight:500}
.wb .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#2fa96b;margin-right:5px}
.wb .dot.s{background:#9a9a9a}
.wb .scroll{overflow:auto;min-height:0;flex:1}
.wb .pane{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;min-height:0}
.wb .split{flex:1;min-height:0;display:flex;gap:12px}
.wb .result{flex:1;min-height:120px;overflow:auto;background:rgba(128,128,128,.08);border:1px solid rgba(128,128,128,.2);border-radius:11px;padding:14px;line-height:1.95;font-family:Georgia,"Songti SC",serif;font-size:14.5px;white-space:pre-wrap}
.wb .empty{opacity:.5;text-align:center;padding:28px}
`;

/** Attribute marking the one stylesheet this plugin installs per document. */
const STYLE_ATTR = 'data-app-studio-tabs';

/**
 * Install the shared tab stylesheet once per document.
 *
 * A hot reload replaces this module but not the document, so an existing
 * element is reused instead of a module flag deciding whether a second copy is
 * appended. The stylesheet is page-scoped and stays installed, the way a client
 * bundle's own styles do.
 */
export function ensureWorkbenchStyle(): void {
  if (typeof document === 'undefined') return;
  if (document.head.querySelector(`style[${STYLE_ATTR}]`) !== null) return;
  const el = document.createElement('style');
  el.setAttribute(STYLE_ATTR, '');
  el.textContent = CSS_TEXT;
  document.head.appendChild(el);
}
