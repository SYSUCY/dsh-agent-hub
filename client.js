/**
 * Client half of Agent Hub: a right-sidebar workbench and a compact
 * conversation-header entry. It renders only snapshots computed by the Host
 * and sends explicit owner actions back to the same Host service.
 */
window.__ModuleLoader__.load({
  id: '@sysucy/agent-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const API = '/plugins/agent-hub'
    const TAB_ID = '@sysucy/agent-hub'
    const TAB_KIND = 'agent-hub'
    let pendingTab = null
    const tabListeners = new Set()
    function requestHubTab(tab) {
      if (tabListeners.size > 0) {
        for (const listener of tabListeners) listener(tab)
        pendingTab = null
      } else {
        pendingTab = tab
      }
    }

    const CSS = `
.ah-root{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.45;overflow:hidden}
.ah-root *{box-sizing:border-box}
.ah-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:14px 14px 10px}
.ah-eyebrow{display:flex;align-items:center;gap:5px;font-size:10px;font-weight:650;letter-spacing:.11em;color:var(--dsw-alias-label-secondary);text-transform:uppercase}
.ah-head h2{margin:3px 0 0;font-size:18px;line-height:1.25;font-weight:680;letter-spacing:-.015em}
.ah-head-sub{margin-top:4px;font-size:11.5px;color:var(--dsw-alias-label-secondary)}
.ah-iconbtn{flex:none;width:28px;height:28px;display:grid;place-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);cursor:pointer;font:inherit;font-size:16px;line-height:1}
.ah-iconbtn:hover{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}
.ah-iconbtn:disabled{opacity:.5;cursor:default}
.ah-tabs{display:flex;gap:2px;padding:0 10px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-x:auto;scrollbar-width:none}
.ah-tabs::-webkit-scrollbar{display:none}
.ah-tab{flex:none;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:560;padding:7px 9px 8px;cursor:pointer;white-space:nowrap}
.ah-tab:hover{color:var(--dsw-alias-label-primary)}
.ah-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary)}
.ah-tab-count{display:inline-block;min-width:16px;margin-left:4px;padding:0 4px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:10px;line-height:16px;text-align:center}
.ah-scroll{flex:1;min-height:0;overflow:auto;padding:12px 12px 30px;scrollbar-width:thin}
.ah-stack{display:flex;flex-direction:column;gap:10px}
.ah-banners{position:sticky;top:-1px;z-index:20;display:flex;flex-direction:column;gap:6px;margin-bottom:10px;background:var(--dsw-alias-bg-base)}
.ah-banner{border:1px solid var(--dsw-alias-border-l1);border-left:3px solid var(--dsw-alias-state-warn-primary);background:var(--dsw-alias-bg-layer-1);border-radius:8px;padding:8px 10px;font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere;display:flex;gap:8px;align-items:flex-start;justify-content:space-between}
.ah-banner.error{border-left-color:var(--dsw-alias-state-error-primary)}
.ah-banner.ok{border-left-color:var(--dsw-alias-state-success-primary)}
.ah-banner-close{flex:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:15px;line-height:1.2;padding:0 2px;cursor:pointer}
.ah-card{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px;display:flex;flex-direction:column;gap:9px;min-width:0}
.ah-card.running{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1))}
.ah-linkbtn{border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11.5px;padding:0;cursor:pointer;text-align:left}
.ah-linkbtn:hover{text-decoration:underline}
.ah-linkbtn:disabled{color:var(--dsw-alias-label-secondary);cursor:default;text-decoration:none}
.ah-stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.ah-stat{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);padding:7px 9px;min-width:0}
.ah-stat-label{font-size:11px;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ah-stat-value{font-size:15px;font-weight:650;line-height:1.3;margin-top:1px}
.ah-stat-value small{font-size:11px;color:var(--dsw-alias-label-secondary);font-weight:500}
.ah-agent-head{display:flex;align-items:flex-start;gap:9px;min-width:0}
.ah-avatar{flex:none;width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:#fff;font-weight:700;font-size:11.5px;letter-spacing:-.02em;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
.ah-agent-id{flex:1;min-width:0}
.ah-agent-name{margin:0;font-size:13.5px;font-weight:660;line-height:1.3;display:flex;align-items:baseline;gap:6px;flex-wrap:wrap}
.ah-vendor{font-size:11px;font-weight:450;color:var(--dsw-alias-label-secondary)}
.ah-chips{display:flex;gap:4px;flex-wrap:wrap;margin-top:5px}
.ah-chip{display:inline-flex;align-items:center;border-radius:5px;padding:1px 6px;font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap}
.ah-status{flex:none;display:inline-flex;align-items:center;gap:4px;border-radius:99px;padding:2px 7px;font-size:11px;line-height:1.4;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);white-space:nowrap;background:var(--dsw-alias-bg-base)}
.ah-status.running{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,transparent);color:var(--dsw-alias-brand-primary)}
.ah-status.ready{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 44%,transparent)}
.ah-status.failed{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 44%,transparent)}
.ah-status.warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 44%,transparent)}
.ah-status.queued{color:var(--dsw-alias-state-warn-primary)}
.ah-live-dot{display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-brand-primary);margin-right:5px;vertical-align:1px}
.ah-now{font-size:11.5px;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent);border-radius:6px;padding:5px 7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ah-muted{color:var(--dsw-alias-label-secondary)}
.ah-small{font-size:11px}
.ah-tiny{font-size:11px}
.ah-quota{display:flex;flex-direction:column;gap:4px}
.ah-quota-line{display:flex;justify-content:space-between;align-items:baseline;gap:8px;min-width:0}
.ah-quota-main{font-size:12px;font-weight:560;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ah-quota-side{font-size:11px;color:var(--dsw-alias-label-secondary);flex:none}
.ah-quota-meta{font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.ah-bar{height:5px;border-radius:99px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}
.ah-bar>span{display:block;height:100%;border-radius:inherit;background:var(--dsw-alias-brand-primary);transition:width .25s ease}
.ah-bar.low>span{background:var(--dsw-alias-state-error-primary)}
.ah-bar.mid>span{background:var(--dsw-alias-state-warn-primary)}
.ah-actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.ah-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:11.5px;font-weight:550;line-height:1.35;border-radius:7px;padding:5px 9px;cursor:pointer;white-space:nowrap}
.ah-btn:hover{border-color:var(--dsw-alias-label-secondary)}
.ah-btn.primary{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.ah-btn.primary:hover{filter:brightness(1.04)}
.ah-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 42%,var(--dsw-alias-border-l1))}
.ah-btn.text{border-color:transparent;background:transparent;padding-left:2px;padding-right:2px;color:var(--dsw-alias-label-secondary)}
.ah-btn.text:hover{color:var(--dsw-alias-label-primary)}
.ah-btn:disabled{opacity:.42;cursor:default;filter:none}
.ah-field{display:flex;flex-direction:column;gap:4px;min-width:0}
.ah-label{font-size:11px;color:var(--dsw-alias-label-secondary);font-weight:560}
.ah-input,.ah-select,.ah-textarea{font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;padding:6px 8px;width:100%;min-width:0}
.ah-textarea{min-height:78px;resize:vertical;line-height:1.45}
.ah-input:focus,.ah-select:focus,.ah-textarea:focus{outline:2px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);outline-offset:1px;border-color:var(--dsw-alias-brand-primary)}
.ah-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ah-check{display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--dsw-alias-label-primary);margin:0}
.ah-check input{accent-color:var(--dsw-alias-brand-primary);margin:0}
.ah-scope{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.5;overflow-wrap:anywhere}
.ah-scope strong{color:var(--dsw-alias-label-primary);font-weight:600}
.ah-scope.write{color:var(--dsw-alias-state-warn-primary)}
.ah-suggest{border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 36%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,transparent);border-radius:8px;padding:6px 8px;font-size:11.5px;line-height:1.5;display:flex;flex-wrap:wrap;gap:4px 6px;align-items:baseline}
.ah-suggest strong{font-weight:660}
.ah-empty{border:1px dashed var(--dsw-alias-border-l2);border-radius:10px;padding:18px 14px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:12px}
.ah-section-title{font-size:12px;font-weight:650;margin:3px 2px 0;display:flex;align-items:center;justify-content:space-between;gap:8px}
.ah-section-title small{font-weight:450;color:var(--dsw-alias-label-secondary);font-size:11px}
.ah-hint{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.5;padding:0 2px;overflow-wrap:anywhere}
.ah-rec-list{display:flex;flex-direction:column;gap:6px}
.ah-rec{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 9px;background:var(--dsw-alias-bg-layer-1);display:flex;flex-direction:column;gap:4px}
.ah-rec.top{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 48%,var(--dsw-alias-border-l1))}
.ah-rec-head{display:flex;align-items:center;gap:7px;justify-content:space-between}
.ah-rec-name{font-size:12px;font-weight:650;display:flex;align-items:center;gap:5px;min-width:0;flex-wrap:wrap}
.ah-rec-score{margin-left:auto;font-size:12px;font-weight:680;color:var(--dsw-alias-brand-primary);white-space:nowrap}
.ah-rec-reasons{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.5}
.ah-rec-factors{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.55;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ah-rec-factors strong{color:var(--dsw-alias-label-primary);font-weight:600}
.ah-rec-note{font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.45}
.ah-rec .ah-btn{align-self:flex-start}
.ah-tag{display:inline-block;border:1px solid color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent);color:var(--dsw-alias-brand-primary);border-radius:99px;padding:0 5px;font-size:10px;line-height:1.55;font-weight:600}
.ah-task-head{display:flex;gap:8px;align-items:flex-start;justify-content:space-between}
.ah-task-title{margin:0;font-size:12.5px;font-weight:650;line-height:1.4;overflow-wrap:anywhere;min-width:0}
.ah-task-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary)}
.ah-mini-avatar{width:16px;height:16px;border-radius:5px;display:inline-grid;place-items:center;color:#fff;font-size:8px;font-weight:700;flex:none}
.ah-task-last{font-size:11.5px;border-left:2px solid var(--dsw-alias-brand-primary);padding-left:7px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.ah-task-error{font-size:11.5px;color:var(--dsw-alias-state-error-primary);white-space:pre-wrap;overflow-wrap:anywhere}
.ah-task-summary{font-size:11.5px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);max-height:150px;overflow:auto;line-height:1.5}
.ah-details{border-top:1px dashed var(--dsw-alias-border-l1);padding-top:7px;margin-top:1px}
.ah-details>summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:11px;user-select:none}
.ah-pre{font:10.5px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:7px 8px;max-height:220px;overflow:auto;margin:6px 0 0}
.ah-event-list{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:4px}
.ah-event{display:flex;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.4;overflow-wrap:anywhere}
.ah-event time{flex:none;opacity:.8;font-variant-numeric:tabular-nums}
.ah-event.error{color:var(--dsw-alias-state-error-primary)}
.ah-event.result{color:var(--dsw-alias-state-success-primary)}
.ah-benefit{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:12px;display:flex;flex-direction:column;gap:8px}
.ah-benefit.claimed{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 48%,var(--dsw-alias-border-l1))}
.ah-benefit-top{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}
.ah-benefit-title{font-size:13px;font-weight:650;line-height:1.3}
.ah-steps{margin:0;padding-left:17px;color:var(--dsw-alias-label-primary);font-size:11.5px;line-height:1.6}
.ah-steps li::marker{color:var(--dsw-alias-label-secondary)}
.ah-callout{border-left:2px solid var(--dsw-alias-state-warn-primary);padding:2px 0 2px 8px;font-size:11px;color:var(--dsw-alias-label-secondary);line-height:1.55}
.ah-link{color:var(--dsw-alias-brand-primary);text-decoration:none}
.ah-link:hover{text-decoration:underline}
.ah-settings-card{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.ah-settings-card>summary{list-style:none;cursor:pointer;padding:9px 10px;display:flex;align-items:center;gap:7px;justify-content:space-between;font-size:12px;font-weight:600}
.ah-settings-card>summary::-webkit-details-marker{display:none}
.ah-settings-card>summary .ah-chev{color:var(--dsw-alias-label-secondary);font-size:11px;font-weight:400}
.ah-settings-body{padding:0 10px 10px;display:flex;flex-direction:column;gap:8px;border-top:1px dashed var(--dsw-alias-border-l1);padding-top:9px}
.ah-settings-status{font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.ah-mono{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;overflow-wrap:anywhere}
.ah-quota-editor{border-top:1px dashed var(--dsw-alias-border-l1);padding-top:8px;display:flex;flex-direction:column;gap:7px}
.ah-headbtn{width:auto;min-width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:0 8px;font:inherit;font-size:11.5px;font-weight:560}
.ah-headbtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.ah-dock{margin:0 auto 6px;width:100%;max-width:var(--dsh-composer-card-max-width,760px);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:7px 10px;display:flex;flex-direction:column;gap:5px;font-size:11.5px;line-height:1.4;color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(15,23,42,.05)}
.ah-dock-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
.ah-dock-title{display:inline-flex;align-items:center;gap:5px;font-weight:650;font-size:11px;letter-spacing:.02em;min-width:0}
.ah-dock-summary{font-weight:500;color:var(--dsw-alias-label-secondary);margin-left:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ah-dock-open{flex:none;border:0;background:transparent;color:var(--dsw-alias-brand-primary);font:inherit;font-size:11px;cursor:pointer;padding:0;white-space:nowrap}
.ah-dock-open:hover{text-decoration:underline}
.ah-dock-list{display:flex;flex-direction:column;gap:4px;min-width:0}
.ah-dock-row{display:flex;align-items:flex-start;gap:7px;min-width:0}
.ah-dock-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.ah-dock-rowtop{display:flex;align-items:baseline;gap:6px;min-width:0}
.ah-dock-tasktitle{font-weight:560;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}
.ah-dock-meta{color:var(--dsw-alias-label-secondary);font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;min-width:0}
.ah-dock-sub{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ah-dock-foot{color:var(--dsw-alias-label-secondary);font-size:10.5px;padding-left:2px}
.ah-manage-row{display:flex;align-items:flex-start;gap:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);padding:9px 10px}
.ah-manage-row.selected{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 42%,var(--dsw-alias-border-l1))}
.ah-manage-row.missing{opacity:.62}
.ah-manage-check{flex:none;margin:3px 0 0;accent-color:var(--dsw-alias-brand-primary)}
.ah-manage-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.ah-manage-top{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.ah-manage-top strong{font-size:12.5px;font-weight:650}
.ah-manage-desc{display:flex;flex-wrap:wrap;gap:4px 6px;align-items:center;font-size:11px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.ah-manage-row .ah-avatar{width:26px;height:26px;border-radius:8px;font-size:10px}
.ah-onboard{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 4%,var(--dsw-alias-bg-layer-1))}
.ah-loader{display:flex;align-items:center;justify-content:center;height:120px;color:var(--dsw-alias-label-secondary);font-size:12px}
.ah-bar{position:relative}
.ah-bar.marker{overflow:visible}
.ah-bar-mark{position:absolute;top:-2px;bottom:-2px;width:2px;margin-left:-1px;border-radius:1px;background:var(--dsw-alias-label-secondary);opacity:.72;z-index:1}
.ah-pace{display:inline-flex;align-items:center;border-radius:4px;padding:0 4px;font-size:10px;line-height:15px;font-weight:600;white-space:nowrap}
.ah-pace.behind,.ah-pace.on_pace{color:var(--dsw-alias-state-success-primary);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 12%,transparent)}
.ah-pace.ahead{color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 13%,transparent)}
.ah-pace.fast{color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 12%,transparent)}
.ah-window-list{display:flex;flex-direction:column;gap:6px;margin-top:2px}
.ah-window{border:1px solid var(--dsw-alias-border-l1);border-radius:7px;padding:6px 7px;display:flex;flex-direction:column;gap:4px;background:var(--dsw-alias-bg-base)}
.ah-window-head{display:flex;align-items:baseline;gap:6px;justify-content:space-between;min-width:0}
.ah-window-label{font-size:11.5px;font-weight:600;white-space:nowrap}
.ah-window-meta{display:flex;align-items:center;gap:5px;flex-wrap:wrap;font-size:10.5px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.ah-usage-row{display:flex;align-items:center;gap:8px;padding:1px 0}
.ah-usage-name{flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ah-usage-num{font-size:11.5px;color:var(--dsw-alias-label-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}
.ah-alert{border:1px solid color-mix(in srgb,var(--dsw-alias-state-error-primary) 30%,var(--dsw-alias-border-l1));border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 5%,var(--dsw-alias-bg-layer-1));padding:9px 11px;display:flex;flex-direction:column;gap:5px}
.ah-alert-item{display:flex;align-items:baseline;gap:6px;font-size:11.5px;line-height:1.45;min-width:0}
.ah-alert-item strong{font-weight:650}
.ah-alert-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-error-primary);display:inline-block}
.ah-alert-item.low .ah-alert-dot{background:var(--dsw-alias-state-warn-primary)}
.ah-tabpanel:focus{outline:none}
@media(max-width:340px){.ah-form-grid{grid-template-columns:1fr}.ah-stats{grid-template-columns:1fr 1fr}}
@media(prefers-reduced-motion:reduce){.ah-bar>span{transition:none}}
`

    const TYPE_LABELS = {
      coding: ['编程', 'Coding'], office: ['办公', 'Office'], research: ['调研', 'Research'],
      writing: ['写作', 'Writing'], general: ['通用', 'General'],
    }

    function HubGlyph({ size = 18 }) {
      return h('svg', { viewBox: '0 0 36 36', width: size, height: size, fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M18 18 9 9M18 18l9.5-8M18 18l7 9.5', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', opacity: .62 }),
        h('circle', { cx: 18, cy: 18, r: 4.2, fill: 'currentColor' }),
        h('circle', { cx: 8.5, cy: 8.5, r: 2.9, stroke: 'currentColor', strokeWidth: 1.9 }),
        h('circle', { cx: 27.5, cy: 10, r: 2.9, stroke: 'currentColor', strokeWidth: 1.9 }),
        h('circle', { cx: 25, cy: 27, r: 2.9, stroke: 'currentColor', strokeWidth: 1.9 }),
      )
    }

    function isZhNow(ctx) {
      try {
        const snap = ctx.locale.getLocale()
        return String(snap?.active ?? snap?.locale ?? 'zh').toLowerCase().startsWith('zh')
      } catch { return true }
    }

    function useText(ctx) {
      const [snap, setSnap] = React.useState(() => {
        try { return ctx.locale.getLocale() } catch { return { active: 'zh' } }
      })
      React.useEffect(() => {
        let off
        try { off = ctx.locale.subscribe(() => setSnap(ctx.locale.getLocale())) } catch { /* keep initial locale */ }
        return () => { if (typeof off === 'function') off() }
      }, [ctx])
      const zh = String(snap?.active ?? snap?.locale ?? 'zh').toLowerCase().startsWith('zh')
      const t = React.useCallback((cn, en) => zh ? cn : (en ?? cn), [zh])
      return { zh, t }
    }

    async function fetchSnapshot(sessionId) {
      const response = await fetch(`${API}/snapshot?sessionId=${encodeURIComponent(sessionId)}`, {
        credentials: 'same-origin', headers: { accept: 'application/json' },
      })
      const value = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(value.error || `请求失败（${response.status}）`)
      return value
    }

    async function postAction(sessionId, action, payload) {
      const response = await fetch(`${API}/action`, {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sessionId, action, payload }),
      })
      const value = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(value.error || `请求失败（${response.status}）`)
      return value
    }

    function useSnapshot(sessionId) {
      const [state, setState] = React.useState({ data: null, error: null, loading: Boolean(sessionId) })
      const setData = React.useCallback(data => setState(previous => ({ ...previous, data, error: null, loading: false })), [])
      React.useEffect(() => {
        if (!sessionId) { setState({ data: null, error: null, loading: false }); return undefined }
        let stopped = false
        let timer = null
        let delay = 2200
        setState({ data: null, error: null, loading: true })
        const tick = async () => {
          timer = null
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            if (!stopped) timer = setTimeout(tick, 7000)
            return
          }
          try {
            const next = await fetchSnapshot(sessionId)
            if (!stopped) {
              setState({ data: next, error: null, loading: false })
              delay = next.summary?.runningTasks > 0 ? 1900 : 7500
            }
          } catch (error) {
            if (!stopped) setState(previous => ({ data: previous.data, error: String(error.message ?? error), loading: false }))
          } finally {
            if (!stopped) timer = setTimeout(tick, delay)
          }
        }
        tick()
        return () => { stopped = true; if (timer) clearTimeout(timer) }
      }, [sessionId])
      return { ...state, setData }
    }

    function useSessionDispatch(sessionId) {
      const [data, setData] = React.useState(null)
      React.useEffect(() => {
        if (!sessionId) { setData(null); return undefined }
        let stopped = false
        let timer = null
        const tick = async () => {
          timer = null
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            if (!stopped) timer = setTimeout(tick, 7000)
            return
          }
          let nextDelay = 5000
          try {
            const response = await fetch(`${API}/session-dispatch?sessionId=${encodeURIComponent(sessionId)}`, {
              credentials: 'same-origin', headers: { accept: 'application/json' },
            })
            if (!response.ok) throw new Error('请求失败')
            const value = await response.json()
            if (stopped) return
            setData(value)
            nextDelay = (value?.activeCount || 0) > 0 ? 1600 : 5000
          } catch {
            if (stopped) return
            nextDelay = 6000
          }
          if (!stopped) timer = setTimeout(tick, nextDelay)
        }
        tick()
        return () => { stopped = true; if (timer) clearTimeout(timer) }
      }, [sessionId])
      return data
    }

    function clip(value, max) {
      const text = String(value ?? '')
      return text.length > max ? `${text.slice(0, max - 1)}…` : text
    }

    function num(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
      if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(1)}k`
      return Number.isInteger(value) ? String(value) : value.toFixed(1)
    }

    function fmtClock(ts, zh) {
      if (!ts) return ''
      return new Date(ts).toLocaleTimeString(zh ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' })
    }

    function fmtDateTime(ts, zh) {
      if (!ts) return ''
      return new Date(ts).toLocaleString(zh ? 'zh-CN' : 'en-US', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
    }

    function fmtDuration(ms, zh) {
      if (typeof ms !== 'number' || ms < 0) return ''
      const seconds = Math.floor(ms / 1000)
      if (seconds < 60) return zh ? `${seconds} 秒` : `${seconds}s`
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return zh ? `${minutes} 分 ${seconds % 60} 秒` : `${minutes}m`
      return zh ? `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
    }

    function fmtAge(ts, zh) {
      if (!ts) return ''
      const diff = Date.now() - ts
      if (diff < 60_000) return zh ? '刚刚' : 'just now'
      if (diff < 3_600_000) return zh ? `${Math.floor(diff / 60_000)} 分钟前` : `${Math.floor(diff / 60_000)}m ago`
      if (diff < 86_400_000) return zh ? `${Math.floor(diff / 3_600_000)} 小时前` : `${Math.floor(diff / 3_600_000)}h ago`
      return fmtDateTime(ts, zh)
    }

    function fmtReset(resetAt, zh) {
      if (!resetAt) return ''
      const time = new Date(resetAt).getTime()
      if (!Number.isFinite(time)) return ''
      const diff = time - Date.now()
      if (diff <= 0) return zh ? '额度窗口即将重置' : 'resets soon'
      if (diff < 3_600_000) return zh ? `${Math.max(1, Math.round(diff / 60_000))} 分钟后重置` : `resets in ${Math.max(1, Math.round(diff / 60_000))}m`
      if (diff < 86_400_000) return zh ? `${(diff / 3_600_000).toFixed(diff < 3_600_000 * 10 ? 1 : 0)} 小时后重置` : `resets in ${(diff / 3_600_000).toFixed(diff < 3_600_000 * 10 ? 1 : 0)}h`
      return zh ? `${fmtDateTime(time, true)} 重置` : `resets ${fmtDateTime(time, false)}`
    }

    function fmtTokens(value) {
      const n = Number(value) || 0
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`
      if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M`
      if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}K`
      return String(Math.round(n))
    }

    function fmtHours(hours) {
      const value = Number(hours)
      if (!Number.isFinite(value) || value <= 0) return ''
      if (value < 1) return `${Math.max(1, Math.round(value * 60))} 分钟`
      if (value < 48) return `${value < 10 ? value.toFixed(1) : Math.round(value)} 小时`
      return `${Math.round(value / 24)} 天`
    }

    function paceLabel(status, t) {
      if (status === 'behind') return t('宽裕', 'Roomy')
      if (status === 'ahead') return t('偏快', 'Ahead')
      if (status === 'fast') return t('极快', 'Fast')
      return t('正常', 'On pace')
    }

    function PaceBadge({ pace, zh, t }) {
      if (!pace || !pace.status) return null
      const hint = zh
        ? `已用 ${Math.round(pace.usedPercent)}%，时间进度 ${pace.elapsedRounded}%；${pace.deltaPercent > 0 ? '比时间进度快' : pace.deltaPercent < 0 ? '比时间进度慢' : '与时间进度持平'} ${Math.abs(pace.deltaPercent)} 个百分点`
        : `Used ${Math.round(pace.usedPercent)}% vs ${pace.elapsedRounded}% of the window elapsed`
      return h('span', { className: `ah-pace ${pace.status}`, title: hint, 'data-pace': pace.status }, paceLabel(pace.status, t))
    }

    function trendText(trend, zh, t) {
      if (!trend || typeof trend.perHour !== 'number') return ''
      const drop = trend.drop
      const unit = trend.unit || ''
      const eta = trend.etaHours ? fmtHours(trend.etaHours) : ''
      const span = fmtHours(trend.hours) || t('近期', 'recently')
      if (zh) {
        return `近 ${span}消耗 ${drop}${unit}${eta ? `，按此速度约 ${eta}后用尽` : ''}`
      }
      return `${drop}${unit} used in the last ${span}${eta ? `; at this rate it lasts about ${eta}` : ''}`
    }

    function toLocalInput(iso) {
      if (!iso) return ''
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      const pad = value => String(value).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function usageText(usage, zh) {
      if (!usage?.reported) return ''
      const parts = []
      if (typeof usage.inputTokens === 'number') parts.push(`${zh ? '输入' : 'in'} ${num(usage.inputTokens)}`)
      if (typeof usage.outputTokens === 'number') parts.push(`${zh ? '输出' : 'out'} ${num(usage.outputTokens)}`)
      if (usage.cost) parts.push(`${usage.cost.amount.toFixed(usage.cost.amount < 0.01 ? 4 : 2)} ${usage.cost.currency}`)
      return parts.join(' · ')
    }

    function statusInfo(status, t) {
      if (status === 'running') return { label: t('运行中', 'Running'), tone: 'running' }
      if (status === 'ready') return { label: t('空闲可用', 'Ready'), tone: 'ready' }
      if (status === 'needs-cli') return { label: t('待连接 CLI', 'CLI needed'), tone: 'warn' }
      if (status === 'needs-adapter') return { label: t('待适配 CLI', 'Adapter needed'), tone: 'warn' }
      if (status === 'desktop-only') return { label: t('仅桌面端', 'Desktop only'), tone: 'warn' }
      if (status === 'disabled') return { label: t('已停用', 'Disabled'), tone: 'warn' }
      return { label: t('未检测到', 'Not found'), tone: '' }
    }

    function taskStatusInfo(status, t) {
      if (status === 'running') return { label: t('运行中', 'Running'), tone: 'running' }
      if (status === 'queued') return { label: t('排队中', 'Queued'), tone: 'queued' }
      if (status === 'blocked') return { label: t('已阻塞', 'Blocked'), tone: 'failed' }
      if (status === 'succeeded') return { label: t('已完成', 'Done'), tone: 'ready' }
      if (status === 'failed') return { label: t('失败', 'Failed'), tone: 'failed' }
      if (status === 'cancelled') return { label: t('已取消', 'Cancelled'), tone: 'warn' }
      return { label: status, tone: '' }
    }

    function canTake(agent) {
      return Boolean(agent.enabled !== false && agent.runnable && agent.runningCount === 0 && !agent.quotaExhausted)
    }

    function Bar({ percent, label, marker = null }) {
      const value = Math.max(0, Math.min(100, Number(percent) || 0))
      const tone = value <= 15 ? ' low' : value <= 35 ? ' mid' : ''
      const hasMarker = typeof marker === 'number' && Number.isFinite(marker)
      const markerValue = hasMarker ? Math.max(0, Math.min(100, marker)) : 0
      return h('div', { className: `ah-bar${tone}${hasMarker ? ' marker' : ''}`, role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(value) },
        h('span', { style: { width: `${value}%` } }),
        hasMarker ? h('i', { className: 'ah-bar-mark', style: { left: `${markerValue}%` }, title: label }) : null)
    }

    function QuotaEditor({ agent, zh, t, perform, onClose }) {
      const manual = agent.quota?.kind === 'manual' ? agent.quota : null
      const [remaining, setRemaining] = React.useState(manual ? String(manual.remaining) : '')
      const [total, setTotal] = React.useState(manual ? String(manual.total) : '')
      const [unit, setUnit] = React.useState(manual?.unit || agent.defaultUnit || '')
      const [resetAt, setResetAt] = React.useState(toLocalInput(manual?.resetAt))
      const [note, setNote] = React.useState(manual?.note || '')
      async function save(event) {
        event.preventDefault()
        const payload = { agentId: agent.id, remaining: Number(remaining), total: Number(total), unit, resetAt: resetAt ? new Date(resetAt).toISOString() : null, note }
        const result = await perform('saveQuota', payload, () => t(`已校准 ${agent.name} 的额度`, `${agent.name} quota calibrated`))
        if (result) onClose()
      }
      async function clear() {
        const result = await perform('clearQuota', { agentId: agent.id }, () => t(`已清除 ${agent.name} 的手动校准`, `${agent.name} manual calibration cleared`))
        if (result) onClose()
      }
      return h('form', { className: 'ah-quota-editor', onSubmit: save },
        h('div', { className: 'ah-form-grid' },
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('剩余', 'Remaining')),
            h('input', { className: 'ah-input', type: 'number', min: 0, step: 'any', required: true, value: remaining, onChange: event => setRemaining(event.target.value) })),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('总额', 'Total')),
            h('input', { className: 'ah-input', type: 'number', min: 0, step: 'any', required: true, value: total, onChange: event => setTotal(event.target.value) })),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('单位', 'Unit')),
            h('input', { className: 'ah-input', type: 'text', value: unit, placeholder: agent.defaultUnit || '', onChange: event => setUnit(event.target.value) })),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('重置时间（可选）', 'Reset time (optional)')),
            h('input', { className: 'ah-input', type: 'datetime-local', value: resetAt, onChange: event => setResetAt(event.target.value) }))),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('备注（可选）', 'Note (optional)')),
          h('input', { className: 'ah-input', type: 'text', maxLength: 200, value: note, placeholder: t('例如：套餐月额度', 'e.g. plan monthly allowance'), onChange: event => setNote(event.target.value) })),
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn primary', type: 'submit' }, t('保存额度', 'Save quota')),
          manual ? h('button', { className: 'ah-btn', type: 'button', onClick: clear }, t('清除手动校准', 'Clear manual')) : null,
          h('button', { className: 'ah-btn text', type: 'button', onClick: onClose }, t('收起', 'Cancel'))),
        h('div', { className: 'ah-hint' }, t('仅保存在本机。手动额度是快照，所有额度都不会随任务自动扣减；请按实际账户余额校准。', 'Stored locally only. Manual quota is a snapshot; no quota is auto-decremented by tasks. Calibrate against the real account.')))
    }

    function QuotaBlock({ agent, usageRow, zh, t, perform }) {
      const [editing, setEditing] = React.useState(false)
      const [, setTick] = React.useState(0)
      const quota = agent.quota
      const resetAt = quota?.resetAt || quota?.windows?.[0]?.resetsAt || null
      React.useEffect(() => {
        if (!resetAt) return undefined
        const timer = setInterval(() => setTick(value => value + 1), 30000)
        return () => clearInterval(timer)
      }, [resetAt])
      const parts = []
      if (quota) {
        if (quota.kind === 'manual') {
          parts.push(h('div', { className: 'ah-quota-line', key: 'main' },
            h('span', { className: 'ah-quota-main' }, t(`剩余 ${num(quota.remaining)} / ${num(quota.total)} ${quota.unit}`, `${num(quota.remaining)} / ${num(quota.total)} ${quota.unit} left`)),
            h('span', { className: 'ah-quota-side' }, `${Math.round(quota.percent)}%`)))
          parts.push(h('div', { key: 'bar' }, h(Bar, { percent: quota.percent, label: t(`${agent.name} 剩余额度`, `${agent.name} remaining quota`) })))
          const meta = [t('手动校准', 'manual'), quota.resetAt ? fmtReset(quota.resetAt, zh) : null, quota.updatedAt ? fmtAge(quota.updatedAt, zh) : null].filter(Boolean).join(' · ')
          parts.push(h('div', { className: 'ah-quota-meta', key: 'meta' }, meta))
        } else if (quota.kind === 'auto-balance') {
          const unlimited = Boolean(quota.unlimited)
          const unit = quota.unit || ''
          const mainText = unlimited
            ? t(`已用 ${num(quota.used)} ${unit}（不限量）`, `${num(quota.used)} ${unit} used (unlimited)`)
            : t(`剩余 ${num(quota.remaining)} / ${num(quota.total)} ${unit}`, `${num(quota.remaining)} / ${num(quota.total)} ${unit} left`)
          parts.push(h('div', { className: 'ah-quota-line', key: 'main' },
            h('span', { className: 'ah-quota-main' }, mainText),
            h('span', { className: 'ah-quota-side' }, unlimited || typeof quota.percent !== 'number' ? '' : `${Math.round(quota.percent)}%`,
              quota.pace ? ' ' : null, quota.pace ? h(PaceBadge, { pace: quota.pace, zh, t }) : null)))
          if (!unlimited) parts.push(h('div', { key: 'bar' }, h(Bar, { percent: quota.percent, label: t(`${agent.name} 剩余额度`, `${agent.name} remaining quota`), marker: quota.pace?.markerPercent ?? null })))
          const meta = [
            quota.sourceLabel || t('官方只读', 'Official, read-only'),
            quota.planName || null,
            quota.resetAt ? fmtReset(quota.resetAt, zh) : null,
            quota.updatedAt ? fmtAge(quota.updatedAt, zh) : null,
          ].filter(Boolean).join(' · ')
          parts.push(h('div', { className: 'ah-quota-meta', key: 'meta' }, meta))
          const trend = trendText(quota.trend, zh, t)
          if (trend) parts.push(h('div', { className: 'ah-quota-meta', key: 'trend' }, `${t('消耗趋势', 'Burn rate')}：${trend}`))
          if (usageRow && usageRow.today && (usageRow.today.credits > 0 || usageRow.today.requests > 0)) {
            const creditText = usageRow.today.credits > 0 ? t(` · 积分 ${usageRow.today.credits}`, ` · ${usageRow.today.credits} credits`) : ''
            parts.push(h('div', { className: 'ah-quota-meta', key: 'usage' },
              t(`今日本地日志：${usageRow.today.requests} 次请求${creditText}`, `Today (local logs): ${usageRow.today.requests} requests${creditText}`)))
          }
        } else if (quota.kind === 'auto' && quota.windows?.length) {
          const labelOf = item => zh ? (item.label || item.labelEn || '') : (item.labelEn || item.label || '')
          parts.push(h('div', { className: 'ah-window-list', key: 'windows' },
            ...quota.windows.map((item, index) => h('div', { className: 'ah-window', key: item.key || index },
              h('div', { className: 'ah-window-head' },
                h('span', { className: 'ah-window-label' }, labelOf(item)),
                h('span', { className: 'ah-window-meta' },
                  h('span', null, t(`剩余 ${Math.round(item.remainingPercent)}%`, `${Math.round(item.remainingPercent)}% left`)),
                  h(PaceBadge, { pace: item.pace, zh, t }))),
              h(Bar, { percent: item.remainingPercent, label: t(`${agent.name} ${labelOf(item)}剩余额度`, `${agent.name} ${labelOf(item)} remaining quota`), marker: item.pace?.markerPercent ?? null }),
              h('div', { className: 'ah-window-meta' },
                item.resetsAt ? h('span', null, fmtReset(item.resetsAt, zh)) : null,
                index === 0 && quota.planType ? h('span', null, quota.planType) : null,
                index === 0 && quota.sourceLabel ? h('span', null, quota.sourceLabel) : null)))))
          const trend = trendText(quota.trend, zh, t)
          if (trend) parts.push(h('div', { className: 'ah-quota-meta', key: 'trend' }, `${t('消耗趋势', 'Burn rate')}：${trend}`))
        }
        if (quota.exhausted) parts.push(h('div', { className: 'ah-quota-meta', key: 'ex', style: { color: 'var(--dsw-alias-state-error-primary)' } }, t('额度已耗尽，自动推荐会避开这个 Agent。', 'Quota exhausted; auto-routing avoids this agent.')))
        if (quota.expired) parts.push(h('div', { className: 'ah-quota-meta', key: 'expired', style: { color: 'var(--dsw-alias-state-warn-primary)' } }, t('这份校准已过重置时间，请重新校准；自动推荐暂不采用旧额度。', 'This calibration is past its reset time. Recalibrate; auto-routing ignores the stale value.')))
        if (quota.note) parts.push(h('div', { className: 'ah-quota-meta', key: 'note' }, quota.note))
      } else {
        parts.push(h('div', { className: 'ah-quota-line', key: 'unknown' },
          h('span', { className: 'ah-quota-main' }, t('额度未校准', 'Quota not calibrated'))))
        if (agent.quotaProbe?.ok === false && (agent.quotaProbe.message || agent.quotaProbe.messageEn)) {
          parts.push(h('div', { className: 'ah-quota-meta', key: 'probe' }, zh ? agent.quotaProbe.message : (agent.quotaProbe.messageEn || agent.quotaProbe.message)))
        }
      }
      return h('div', { className: 'ah-quota' },
        ...parts,
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn text', type: 'button', 'aria-expanded': editing, onClick: () => setEditing(value => !value) },
            editing ? t('收起校准', 'Close calibration') : t('校准额度', 'Calibrate quota'))),
        editing ? h(QuotaEditor, { agent, zh, t, perform, onClose: () => setEditing(false) }) : null)
    }

    function AgentCard({ agent, tasks, usageRow, zh, t, setTab, setSelectedAgentId, perform, setNotice }) {
      const status = statusInfo(agent.status, t)
      const runningTask = tasks.find(task => task.agentId === agent.id && task.status === 'running')
      const assignable = canTake(agent)
      const strengths = (agent.strengths || []).map(type => TYPE_LABELS[type]?.[zh ? 0 : 1] || type)
      const assign = () => {
        setSelectedAgentId(agent.id)
        setTab('tasks')
        setNotice(t(`已选择 ${agent.name}，写下任务后点「派发任务」。`, `${agent.name} selected. Describe the task and press Dispatch.`))
      }
      const openApp = async () => {
        await perform('openAgentApp', { agentId: agent.id }, result => result.message || t(`已打开 ${agent.name}`, `${agent.name} opened`))
      }
      return h('article', { className: `ah-card${agent.status === 'running' ? ' running' : ''}`, 'data-agent': agent.id },
        h('div', { className: 'ah-agent-head' },
          h('div', { className: 'ah-avatar', style: { background: agent.accent }, 'aria-hidden': true }, agent.glyph),
          h('div', { className: 'ah-agent-id' },
            h('h3', { className: 'ah-agent-name' }, agent.name, h('span', { className: 'ah-vendor' }, zh ? agent.vendor : (agent.vendorEn || agent.vendor))),
            h('div', { className: 'ah-chips' }, ...strengths.map(label => h('span', { className: 'ah-chip', key: label }, label))),
          ),
          h('span', { className: `ah-status ${status.tone}`, 'aria-live': 'polite' }, agent.status === 'running' ? h('span', { className: 'ah-live-dot' }) : null, status.label)),
        runningTask ? h('div', { className: 'ah-now' }, h('span', { className: 'ah-live-dot' }),
          t(`正在做：${runningTask.title} · ${fmtDuration(Date.now() - (runningTask.startedAt || runningTask.createdAt), true)}`,
            `Now: ${runningTask.title} · ${fmtDuration(Date.now() - (runningTask.startedAt || runningTask.createdAt), false)}`)) : null,
        !runningTask && agent.lastTask && Date.now() - (agent.lastTask.endedAt || 0) < 86_400_000
          ? h('div', { className: 'ah-quota-meta' }, t(`上次：${clip(agent.lastTask.title, 34)} · ${taskStatusInfo(agent.lastTask.status, t).label}`, `Last: ${clip(agent.lastTask.title, 34)} · ${taskStatusInfo(agent.lastTask.status, t).label}`))
          : null,
        h(QuotaBlock, { agent, usageRow, zh, t, perform }),
        agent.connectionError ? h('div', { className: 'ah-task-error' }, agent.connectionError) : null,
        (agent.status === 'needs-cli' || agent.status === 'desktop-only' || agent.status === 'needs-adapter')
          ? h('div', { className: 'ah-hint' }, zh ? agent.cliHint : (agent.cliHintEn || agent.cliHint))
          : null,
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn primary', type: 'button', disabled: !assignable, onClick: assign, title: !assignable ? (runningTask ? t('这个 Agent 正在执行其他任务', 'This agent is busy') : !agent.runnable ? t('尚未连接可执行 CLI', 'No executable CLI yet') : t('额度已耗尽', 'Quota exhausted')) : undefined },
            !assignable && runningTask ? t('正在执行', 'Busy') : t('派给它', 'Assign')),
          agent.appInstalled && !agent.hasCli ? h('button', { className: 'ah-btn', type: 'button', onClick: openApp }, t('打开应用', 'Open app')) : null,
          agent.benefit ? h('button', { className: 'ah-btn text', type: 'button', onClick: () => setTab('benefits') }, t('每日福利', 'Daily perk')) : null))
    }

    function OverviewTab({ data, zh, t, setTab, setSelectedAgentId, perform, setNotice }) {
      const summary = data.summary
      const configured = data.selection?.configured === true
      const alerts = data.alerts || []
      const usageByAgent = {}
      for (const row of data.usage?.agents || []) usageByAgent[row.agentId] = row
      const usageTotals = data.usage?.totals || null
      const stats = [
        [t('当前可接单', 'Available now'), `${summary.availableAgents ?? summary.connectedAgents}`, `/ ${summary.totalAgents}`],
        [t('运行中', 'Running'), `${summary.runningTasks}`, t('个任务', 'tasks')],
        [t('额度已知', 'Quotas known'), `${summary.calibratedAgents}`, `/ ${summary.totalAgents}`],
        [t('今日福利标记', 'Perks marked'), `${summary.benefitsClaimed}`, `/ ${summary.benefitsTotal}`],
      ]
      return h('div', { className: 'ah-stack' },
        h('div', { className: 'ah-stats' }, ...stats.map(([label, value, suffix]) =>
          h('div', { className: 'ah-stat', key: label }, h('div', { className: 'ah-stat-label' }, label), h('div', { className: 'ah-stat-value' }, value, ' ', h('small', null, suffix))))),
        alerts.length ? h('div', { className: 'ah-alert', role: 'status', 'data-alerts': alerts.length },
          h('div', { className: 'ah-section-title', style: { margin: 0 } }, t('额度提醒', 'Quota alerts'), h('small', null, t('低于 15% 或已耗尽', 'below 15% or exhausted'))),
          ...alerts.slice(0, 6).map(alert => h('div', { className: `ah-alert-item${alert.type === 'low-quota' ? ' low' : ''}`, key: alert.agentId },
            h('i', { className: 'ah-alert-dot', 'aria-hidden': true }),
            alert.type === 'exhausted'
              ? h('span', null, h('strong', null, alert.agentName), ' ', t('额度已耗尽，自动推荐会避开它', 'quota exhausted; auto-routing avoids it'))
              : h('span', null, h('strong', null, alert.agentName), ' ', t(`仅剩 ${Math.round(alert.percent)}%，注意省着用`, `only ${Math.round(alert.percent)}% left`)))),
          alerts.length > 6 ? h('div', { className: 'ah-hint' }, t(`另有 ${alerts.length - 6} 项`, `${alerts.length - 6} more`)) : null) : null,
        usageTotals && (usageTotals.today.requests > 0 || usageTotals.week.requests > 0) ? h('div', { className: 'ah-card' },
          h('div', { className: 'ah-section-title' }, t('今日用量', 'Today’s usage'), h('small', null, t('来自本机会话日志', 'from local session logs'))),
          h('div', { className: 'ah-quota-line' },
            h('span', { className: 'ah-quota-main' }, t(`Token ${fmtTokens(usageTotals.today.total)}`, `Tokens ${fmtTokens(usageTotals.today.total)}`)),
            h('span', { className: 'ah-quota-side' }, t(`近 7 天 ${fmtTokens(usageTotals.week.total)}`, `${fmtTokens(usageTotals.week.total)} in 7 days`))),
          usageTotals.today.credits > 0 ? h('div', { className: 'ah-quota-meta' }, t(`今日日志记录的积分 / credits 消耗：${usageTotals.today.credits}`, `Points / credits recorded today: ${usageTotals.today.credits}`)) : null,
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn text', type: 'button', onClick: () => setTab('usage') }, t('查看用量明细', 'View usage details')))) : null,
        !configured ? h('div', { className: 'ah-card ah-onboard' },
          h('div', { className: 'ah-section-title' }, t('先勾选你常用的 Agent', 'Pick the agents you use')),
          h('div', { className: 'ah-hint' }, t(
            `已在本机发现 ${summary.installedDiscovered} 个 Agent，其中 ${summary.dailyBenefitAgents} 个有每日免费福利。到「Agent 管理」勾选常用项后，总览、推荐和福利页只展示这些 Agent；以后新装了 Agent 也会自动出现在那里。`,
            `Found ${summary.installedDiscovered} agents on this PC; ${summary.dailyBenefitAgents} offer daily free perks. Select the ones you use in Agents; Overview, routing and Perks will then focus on them, and newly installed agents will appear there automatically.`)),
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn primary', type: 'button', onClick: () => setTab('agents') }, t('去勾选常用 Agent', 'Choose agents')))) : null,
        summary.unselectedInstalled > 0 && configured ? h('div', { className: 'ah-hint' },
          t(`还有 ${summary.unselectedInstalled} 个已安装的 Agent 未勾选`, `${summary.unselectedInstalled} installed agent(s) not selected`), ' · ',
          h('button', { className: 'ah-linkbtn', type: 'button', onClick: () => setTab('agents') }, t('去 Agent 管理调整', 'Manage agents'))) : null,
        summary.newAgents > 0 ? h('div', { className: 'ah-card ah-onboard' },
          h('div', { className: 'ah-section-title' }, t(`新发现 ${summary.newAgents} 个 Agent`, `${summary.newAgents} new agent(s) detected`)),
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn primary', type: 'button', onClick: () => setTab('agents') }, t('去看看并勾选', 'Review & select')))) : null,
        summary.quotaGroups?.length ? h('div', { className: 'ah-card' },
          h('div', { className: 'ah-section-title' }, t('手动额度合计', 'Manual quota totals'), h('small', null, t('按单位分别计算', 'grouped by unit'))),
          ...summary.quotaGroups.map(group => h('div', { className: 'ah-quota-line', key: group.unit },
            h('span', { className: 'ah-quota-main' }, `${num(group.remaining)} / ${num(group.total)} ${group.unit}`),
            h('span', { className: 'ah-quota-side' }, t(`${group.agents} 个 Agent`, `${group.agents} agents`))))) : null,
        h('div', { className: 'ah-section-title' }, t('Agent 一览', 'Agents'), h('small', null, t(`已勾选 ${summary.selectedAgents} 个 · 已连接 ${summary.connectedAgents} 个 CLI`, `${summary.selectedAgents} selected · ${summary.connectedAgents} CLI connected`))),
        data.agents.length === 0
          ? h('div', { className: 'ah-empty' },
            configured ? t('还没有勾选任何 Agent。到「Agent 管理」里挑几个常用的吧。', 'No agents selected yet. Choose the ones you use in Agents.')
              : t('本机暂时没有检测到可用的 Agent。可以在「Agent 管理」里重新扫描或添加自定义 CLI。', 'No agents detected yet. Rescan or add a custom CLI in Agents.'))
          : data.agents.map(agent => h(AgentCard, { key: agent.id, agent, tasks: data.tasks, usageRow: usageByAgent[agent.id] || null, zh, t, setTab, setSelectedAgentId, perform, setNotice })),
        h('div', { className: 'ah-hint' }, t('提示：额度未校准时，推荐按中性值计算，不会编造余额。手动额度是快照，任务不会自动扣减；校准后，剩余额度比例会自动参与「帮我选」。', 'Tip: uncalibrated quotas use a neutral value and never invent a balance. Manual quotas are snapshots and tasks do not auto-decrement them. After calibration, remaining quota feeds the recommendation.')))
    }

    function RecPanel({ routing, zh, t, selectedAgentId, setSelectedAgentId }) {
      if (!routing) return null
      const top = routing.ranking.slice(0, 3)
      const fallbackAgents = routing.ranking.filter(item => item.eligible && item.agentId !== routing.recommendedId).slice(0, 3)
      const typeLabel = TYPE_LABELS[routing.taskType]?.[zh ? 0 : 1] || routing.taskTypeLabel
      const priorityLabel = routing.priority === 'quota' ? t('省额度优先', 'Save quota first') : routing.priority === 'quality' ? t('质量优先', 'Quality first') : t('均衡', 'Balanced')
      const weights = routing.weights || {}
      const percent = value => `${Math.round((Number(value) || 0) * 100)}%`
      const factor = (label, value) => `${label} ${(Number(value) || 0).toFixed(1).replace(/\.0$/, '')}`
      return h('div', { className: 'ah-card' },
        h('div', { className: 'ah-section-title' },
          h('span', null, t('推荐结果', 'Recommendation')),
          h('small', null, `${typeLabel} · ${priorityLabel}`)),
        h('div', { className: 'ah-hint' }, t(
          `策略权重：能力 ${percent(weights.capability)} · 额度 ${percent(weights.quota)} · 负载 ${percent(weights.load)} · 历史 ${percent(weights.reliability)}`,
          `Weights: capability ${percent(weights.capability)} · quota ${percent(weights.quota)} · load ${percent(weights.load)} · history ${percent(weights.reliability)}`)),
        h('div', { className: 'ah-rec-list' }, ...top.map(item => h('div', { className: `ah-rec${item.recommended ? ' top' : ''}`, key: item.agentId },
          h('div', { className: 'ah-rec-head' },
            h('div', { className: 'ah-rec-name' }, item.agentName, item.recommended ? h('span', { className: 'ah-tag' }, t('最推荐', 'Top pick')) : null, selectedAgentId === item.agentId ? h('span', { className: 'ah-tag' }, t('已指定', 'Pinned')) : null),
            h('span', { className: 'ah-rec-score', style: item.eligible ? undefined : { color: 'var(--dsw-alias-label-secondary)' } }, item.eligible ? `${item.score}` : t('不可派发', 'Unavailable'))),
          h('div', { className: 'ah-rec-reasons' }, ...(zh ? item.reasons : (item.reasonsEn || item.reasons)).map((reason, index) => h('div', { key: index }, reason))),
          h('div', { className: 'ah-rec-factors' }, t('得分构成：', 'Score: '),
            factor(t('能力', 'capability'), item.factors?.capability), ' + ',
            factor(t('额度', 'quota'), item.factors?.quota), ' + ',
            factor(t('负载', 'load'), item.factors?.load), ' + ',
            factor(t('历史', 'history'), item.factors?.reliability), ' = ',
            h('strong', null, String(item.score))),
          !item.eligible
            ? h('div', { className: 'ah-task-error' }, t('暂不可派发：', 'Unavailable: ') + (zh ? item.blockedBy : (item.blockedByEn || item.blockedBy)).join(zh ? '、' : ', '))
            : selectedAgentId === item.agentId
              ? h('div', { className: 'ah-rec-note' }, t('已指定由它执行，未改选时会按你的选择派发。', 'Pinned for dispatch; your choice overrides the default.'))
              : item.recommended && !selectedAgentId
                ? h('div', { className: 'ah-rec-note' }, t('未手动指定时，直接点「派发任务」会自动采用这位。', 'Used automatically when you press Dispatch without pinning another agent.'))
                : h('button', { className: 'ah-btn', type: 'button', onClick: () => setSelectedAgentId(item.agentId) }, t('改用这位', 'Use instead')),
        ))),
        fallbackAgents.length ? h('div', { className: 'ah-hint' }, t(`失败/忙碌时的备选顺序：${fallbackAgents.map(item => item.agentName).join(' → ')}`, `Fallback order: ${fallbackAgents.map(item => item.agentName).join(' → ')}`)) : null,
        (zh ? routing.tip : (routing.tipEn || routing.tip)) ? h('div', { className: 'ah-hint' }, zh ? routing.tip : (routing.tipEn || routing.tip)) : null,
        (zh ? routing.reasonNoEligible : (routing.reasonNoEligibleEn || routing.reasonNoEligible)) ? h('div', { className: 'ah-banner' }, zh ? routing.reasonNoEligible : (routing.reasonNoEligibleEn || routing.reasonNoEligible)) : null,
        h('div', { className: 'ah-hint' }, t('可手动改选其他可用 Agent；自动排序会优先列出当前可接单的候选。', 'You can pick another ready agent; auto-ranking lists eligible candidates first.')))
    }

    function TaskComposer({ data, draft, setDraft, selectedAgentId, setSelectedAgentId, zh, t, perform, busy, routing, setRouting, setError, setNotice, routeVersionRef }) {
      const promptRef = React.useRef(null)
      const effectiveCwd = draft.cwd || data.defaultCwd || ''
      const pinnedAgent = selectedAgentId ? data.agents.find(agent => agent.id === selectedAgentId) : null
      const recommended = routing?.recommendedId ? routing.ranking.find(item => item.agentId === routing.recommendedId) : null
      const set = (key, value) => {
        setDraft(previous => ({ ...previous, [key]: value }))
        if (key === 'prompt' || key === 'taskType' || key === 'priority') setNotice(null)
      }
      async function route() {
        if (!draft.prompt.trim()) { setError(t('请先写下任务说明，再让我推荐。', 'Describe the task before asking for a recommendation.')); if (promptRef.current) promptRef.current.focus(); return }
        const version = routeVersionRef.current + 1
        routeVersionRef.current = version
        const result = await perform('route', { prompt: draft.prompt, taskType: draft.taskType, priority: draft.priority })
        // The draft may have changed while the request was in flight. Only the
        // response for the current prompt/type/priority snapshot is allowed to
        // populate the recommendation again.
        if (routeVersionRef.current !== version) return
        if (result) {
          setRouting(result)
          setNotice(t('推荐已生成。最推荐是自动派发的默认选择；也可以手动改用其他 Agent。', 'Recommendation ready. The top pick is the automatic default; you can pin another agent instead.'))
        }
      }
      async function dispatch() {
        if (!draft.prompt.trim()) { setError(t('请先写下任务说明。', 'Please describe the task first.')); if (promptRef.current) promptRef.current.focus(); return }
        const payload = {
          prompt: draft.prompt, title: draft.title || undefined, taskType: draft.taskType, priority: draft.priority,
          mode: draft.mode, cwd: draft.cwd || data.defaultCwd, agentId: selectedAgentId || undefined,
          queue: draft.queue !== false, fallback: draft.fallback !== false, isolate: draft.isolate || 'auto',
        }
        const result = await perform('dispatch', payload)
        if (!result) return
        const task = result.snapshot?.tasks?.find(item => item.id === result.taskId) || result.task
        if (result.started) {
          setNotice(t(`已派发给 ${task?.agentName || result.agentId}。进度会自动刷新。`, `Dispatched to ${task?.agentName || result.agentId}. Progress refreshes automatically.`))
          setDraft(previous => ({ ...previous, prompt: '', title: '' }))
          setRouting(null)
          setSelectedAgentId('')
        } else if (result.status === 'queued' || result.queued) {
          const reason = task?.queueReason === 'waiting-deps' ? t('等待前置任务完成后自动开始。', 'Starts after its prerequisite tasks succeed.') : t('Agent 空闲后会自动开始。', 'Starts automatically when the agent is free.')
          setNotice(t(`已加入队列：${task?.agentName || result.agentId}。${reason}`, `Queued for ${task?.agentName || result.agentId}. ${reason}`))
          setDraft(previous => ({ ...previous, prompt: '', title: '' }))
          setRouting(null)
          setSelectedAgentId('')
        } else {
          setError(t(`任务启动失败：${task?.error || '请查看任务卡中的错误'}`, `Task failed to start: ${task?.error || 'see the task card'}`))
        }
      }
      return h('div', { className: 'ah-card' },
        h('div', { className: 'ah-section-title' }, t('交给一个 Agent', 'Hand a task to an agent')),
        h('label', { className: 'ah-field' },
          h('span', { className: 'ah-label' }, t('任务说明', 'What should be done?')),
          h('textarea', { ref: promptRef, className: 'ah-textarea', value: draft.prompt, placeholder: t('例如：把本周会议记录整理成一页汇报提纲；或：修复 src/app.js 里的登录报错并补一个测试。', 'e.g. Turn these meeting notes into a one-page outline; or fix the login bug in src/app.js and add a test.'), onChange: event => set('prompt', event.target.value) })),
        h('div', { className: 'ah-form-grid' },
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('任务类型', 'Task type')),
            h('select', { className: 'ah-select', value: draft.taskType, onChange: event => set('taskType', event.target.value) },
              h('option', { value: 'auto' }, t('自动识别', 'Auto-detect')),
              ...['coding', 'office', 'research', 'writing', 'general'].map(type => h('option', { value: type, key: type }, TYPE_LABELS[type][zh ? 0 : 1])))),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('派发策略', 'Priority')),
            h('select', { className: 'ah-select', value: draft.priority, onChange: event => set('priority', event.target.value) },
              h('option', { value: 'balanced' }, t('均衡', 'Balanced')),
              h('option', { value: 'quality' }, t('质量优先', 'Quality first')),
              h('option', { value: 'quota' }, t('省额度优先', 'Save quota first'))))),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('交给谁', 'Assignee')),
          h('select', { className: 'ah-select', value: selectedAgentId, onChange: event => setSelectedAgentId(event.target.value) },
            h('option', { value: '' }, t('自动 · 让 DSH 推荐', 'Auto · let DSH recommend')),
            ...data.agents.map(agent => h('option', { value: agent.id, key: agent.id, disabled: !canTake(agent) },
              `${agent.name}${agent.runningCount > 0 ? t('（忙碌）', ' (busy)') : !agent.runnable ? t('（未连接 CLI）', ' (CLI not connected)') : agent.quotaExhausted ? t('（额度耗尽）', ' (quota exhausted)') : ''}`)))),
        h('label', { className: 'ah-check' },
          h('input', { type: 'checkbox', checked: draft.mode === 'workspace-write', onChange: event => set('mode', event.target.checked ? 'workspace-write' : 'read-only') }),
          t('允许修改下方工作目录中的文件（外部 Agent 的权限由它自己的 CLI 控制）', 'Allow editing files under the directory shown below (the external CLI controls its own permissions)')),
        h('div', { className: 'ah-form-grid' },
          h('label', { className: 'ah-check' },
            h('input', { type: 'checkbox', checked: draft.queue !== false, onChange: event => set('queue', event.target.checked) }),
            t('忙碌时排队等待', 'Queue when busy')),
          h('label', { className: 'ah-check' },
            h('input', { type: 'checkbox', checked: draft.fallback !== false, onChange: event => set('fallback', event.target.checked) }),
            t('失败自动改派', 'Auto fallback')),
          h('label', { className: 'ah-check' },
            h('input', { type: 'checkbox', checked: draft.isolate !== 'none', onChange: event => set('isolate', event.target.checked ? 'auto' : 'none') }),
            t('可写任务用独立 worktree', 'Worktree for write tasks'))),
        h('div', { className: `ah-scope${draft.mode === 'workspace-write' ? ' write' : ''}` },
          draft.mode === 'workspace-write'
            ? h(React.Fragment, null, t('可写范围：', 'Write scope: '), h('strong', null, effectiveCwd || t('（尚未确定）', '(not set)')), t('。此路径会随任务交给外部 Agent。', ' This path is passed to the external agent.'))
            : h(React.Fragment, null, t('只读模式：不允许写入。工作目录 ', 'Read-only mode: no file writes. Working directory: '), h('strong', null, effectiveCwd || t('（尚未确定）', '(not set)')), t('。', '.'))),
        h('details', { className: 'ah-details' },
          h('summary', null, t('标题与工作目录（可选）', 'Title and working directory (optional)')),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px', marginTop: '7px' } },
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('标题', 'Title')),
              h('input', { className: 'ah-input', type: 'text', value: draft.title, placeholder: t('留空则由任务第一行生成', 'Left blank, the first line becomes the title'), onChange: event => set('title', event.target.value) })),
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('工作目录', 'Working directory')),
              h('input', { className: 'ah-input ah-mono', type: 'text', value: draft.cwd, onChange: event => set('cwd', event.target.value) })))),
        routing ? h('div', { className: 'ah-suggest', 'aria-live': 'polite' },
          pinnedAgent
            ? h(React.Fragment, null, h('span', null, t('已手动指定：', 'Pinned: ')), h('strong', null, pinnedAgent.name), h('span', { className: 'ah-muted' }, t(' · 可在下方推荐里改回其他 Agent', ' · change it in the recommendation below')))
            : recommended
              ? h(React.Fragment, null, h('span', null, t('DSH 建议：', 'DSH suggests: ')), h('strong', null, recommended.agentName), h('span', null, ` · ${recommended.score} ${t('分', 'pts')}`), h('span', { className: 'ah-muted' }, t(' · 直接派发会采用这位', ' · used when you dispatch')))
              : h('span', null, (zh ? routing.reasonNoEligible : (routing.reasonNoEligibleEn || routing.reasonNoEligible)) || t('当前没有可接单的 Agent。', 'No eligible agent right now.'))) : null,
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn', type: 'button', disabled: busy === 'route', onClick: route }, busy === 'route' ? t('正在挑选…', 'Choosing…') : t('帮我选', 'Suggest an agent')),
          h('button', { className: 'ah-btn primary', type: 'button', disabled: busy === 'dispatch', onClick: dispatch }, busy === 'dispatch' ? t('派发中…', 'Dispatching…') : t('派发任务', 'Dispatch task'))),
        h('div', { className: 'ah-hint' }, t('外部分派不走 DSH 沙箱；只读任务使用各 CLI 的只读参数。', 'External runs are outside the DSH sandbox; read-only tasks use the CLI’s read-only flags.')))
    }

    function TaskCard({ task, zh, t, perform }) {
      const info = taskStatusInfo(task.status, t)
      const agent = task.agentName || task.agentId
      const [followOpen, setFollowOpen] = React.useState(false)
      const [followText, setFollowText] = React.useState('')
      const [diff, setDiff] = React.useState(null)
      const when = task.status === 'running' && task.startedAt
        ? t(`用时 ${fmtDuration(Date.now() - task.startedAt, true)}`, `${fmtDuration(Date.now() - task.startedAt, false)} elapsed`)
        : task.endedAt ? fmtDateTime(task.endedAt, zh) : fmtAge(task.createdAt, zh)
      const usage = usageText(task.usage, zh)
      const waitingText = task.queueReason === 'waiting-deps' && task.waitingFor?.length
        ? t(`等待前置任务：${task.waitingFor.map(item => item.title).join('、')}`, `Waiting for: ${task.waitingFor.map(item => item.title).join(', ')}`)
        : task.queueReason === 'agent-busy' ? t('排队中：Agent 忙碌，结束后自动开始', 'Queued: agent busy; starts automatically')
          : task.queueReason === 'fallback' ? t('正在改派给备选 Agent…', 'Reassigning to fallback agent…')
            : task.status === 'queued' ? t('排队中', 'Queued') : null
      async function sendFollow(event) {
        event.preventDefault()
        if (!followText.trim()) return
        const result = await perform('followUpTask', { taskId: task.id, prompt: followText }, () => t('已把追问发给同一个 Agent。', 'Follow-up sent to the same agent.'))
        if (result) { setFollowText(''); setFollowOpen(false) }
      }
      async function loadDiff() {
        const result = await perform('worktreeAction', { taskId: task.id, action: 'diff' })
        if (result) setDiff(result.diff || '')
      }
      async function removeWorktree() {
        const result = await perform('worktreeAction', { taskId: task.id, action: 'remove' }, () => t('已清理隔离工作区（分支保留）。', 'Worktree removed (branch kept).'))
        if (result) setDiff(null)
      }
      const worktree = task.worktree
      const result = task.result
      return h('article', { className: `ah-card${task.status === 'running' ? ' running' : ''}`, 'data-task': task.id },
        h('div', { className: 'ah-task-head' },
          h('h4', { className: 'ah-task-title' }, task.title),
          h('span', { className: `ah-status ${info.tone}`, 'aria-live': 'polite' }, task.status === 'running' ? h('span', { className: 'ah-live-dot' }) : null, info.label)),
        h('div', { className: 'ah-task-meta' },
          h('span', { className: 'ah-mini-avatar', style: { background: '#6b7280' }, 'aria-hidden': true }, (agent || '?').slice(0, 1).toUpperCase()),
          h('span', null, agent), h('span', null, '·'), h('span', null, when),
          h('span', null, '·'), h('span', null, task.mode === 'workspace-write' ? t('可写', 'write') : t('只读', 'read-only')),
          task.attemptCount > 1 ? h('span', null, '·', t(`第 ${task.attemptCount} 次尝试`, `attempt ${task.attemptCount}`)) : null,
          worktree ? h('span', null, '·', worktree.removed ? t('工作区已清理', 'worktree removed') : t(`隔离分支 ${worktree.branch}`, `branch ${worktree.branch}`)) : null),
        task.status === 'running' ? h('div', { className: 'ah-task-last' }, task.lastActivity || t('正在启动…', 'Starting…')) : null,
        task.status === 'queued' && waitingText ? h('div', { className: 'ah-quota-meta' }, waitingText) : null,
        task.error && task.status !== 'succeeded' ? h('div', { className: 'ah-task-error' }, task.error) : null,
        task.summary && task.status !== 'running' && task.status !== 'failed' ? h('div', { className: 'ah-task-summary' }, clip(task.summary, 420)) : null,
        result && result.filesModifiedCount > 0
          ? h('div', { className: 'ah-quota-meta' }, t(`改动/新增文件 ${result.filesModifiedCount} 个：${result.filesModified.slice(0, 6).join('、')}${result.filesModifiedCount > 6 ? '…' : ''}`, `Files changed (${result.filesModifiedCount}): ${result.filesModified.slice(0, 6).join(', ')}${result.filesModifiedCount > 6 ? '…' : ''}`))
          : null,
        usage ? h('div', { className: 'ah-quota-meta' }, usage) : null,
        diff ? h('pre', { className: 'ah-pre' }, diff) : null,
        task.attempts && task.attempts.length > 1 ? h('details', { className: 'ah-details' },
          h('summary', null, t(`尝试记录（${task.attempts.length}）`, `Attempts (${task.attempts.length})`)),
          h('ul', { className: 'ah-event-list' }, ...task.attempts.map((attempt, index) => h('li', { className: `ah-event${attempt.status === 'failed' ? ' error' : attempt.status === 'succeeded' ? ' result' : ''}`, key: index },
            h('time', null, `#${index + 1}`),
            h('span', null, `${attempt.agentName || attempt.agentId} · ${taskStatusInfo(attempt.status, t).label}${attempt.error ? ` · ${clip(attempt.error, 120)}` : ''}`))))) : null,
        followOpen ? h('form', { className: 'ah-quota-editor', onSubmit: sendFollow },
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('继续追问 / 反馈', 'Follow-up or feedback')),
            h('textarea', { className: 'ah-textarea', style: { minHeight: '56px' }, value: followText, placeholder: t('例如：把上面的方案补成完整实现并运行测试', 'e.g. turn that plan into a full implementation and run tests'), onChange: event => setFollowText(event.target.value) })),
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn primary', type: 'submit' }, t('发送给同一个 Agent', 'Send to the same agent')),
            h('button', { className: 'ah-btn text', type: 'button', onClick: () => setFollowOpen(false) }, t('取消', 'Cancel')))) : null,
        h('div', { className: 'ah-actions' },
          task.status === 'running' ? h('button', { className: 'ah-btn danger', type: 'button', onClick: () => perform('cancelTask', { taskId: task.id }, () => t('已请求取消任务。', 'Cancellation requested.')) }, t('取消任务', 'Cancel task')) : null,
          (task.status === 'failed' || task.status === 'cancelled' || task.status === 'blocked')
            ? h('button', { className: 'ah-btn', type: 'button', onClick: () => perform('retryTask', { taskId: task.id }, () => t('已重新加入队列。', 'Requeued.')) }, t('重试', 'Retry')) : null,
          task.status === 'succeeded'
            ? h('button', { className: 'ah-btn', type: 'button', 'aria-expanded': followOpen, onClick: () => setFollowOpen(value => !value) }, t('继续追问', 'Follow up')) : null,
          worktree && !worktree.removed ? h('button', { className: 'ah-btn text', type: 'button', onClick: loadDiff }, t('查看工作区改动', 'Worktree diff')) : null,
          worktree && !worktree.removed ? h('button', { className: 'ah-btn text', type: 'button', onClick: removeWorktree }, t('清理工作区', 'Remove worktree')) : null,
          (task.summary || task.events?.length) ? h('details', { className: 'ah-details', style: { flexBasis: '100%' } },
            h('summary', null, t('查看执行记录', 'View execution record')),
            task.summary ? h('pre', { className: 'ah-pre' }, task.summary) : null,
            task.events?.length ? h('ul', { className: 'ah-event-list' }, ...task.events.map((event, index) => h('li', { className: `ah-event ${event.type === 'error' ? 'error' : event.type === 'result' ? 'result' : ''}`, key: `${event.time}-${index}` },
              h('time', null, fmtClock(event.time, zh)), h('span', null, event.text)))) : null) : null))
    }

    function TasksTab({ data, draft, setDraft, selectedAgentId, setSelectedAgentId, zh, t, perform, busy, routing, setRouting, setError, setNotice, routeVersionRef }) {
      return h('div', { className: 'ah-stack' },
        h(TaskComposer, { data, draft, setDraft, selectedAgentId, setSelectedAgentId, zh, t, perform, busy, routing, setRouting, setError, setNotice, routeVersionRef }),
        h(RecPanel, { routing, zh, t, selectedAgentId, setSelectedAgentId }),
        h('div', { className: 'ah-section-title' }, t('最近任务', 'Recent tasks'), h('small', null, t(`${data.tasks.length} 条`, `${data.tasks.length} total`))),
        data.tasks.length === 0
          ? h('div', { className: 'ah-empty' }, t('还没有任务。写下要做的事，让调度台推荐 Agent。', 'No tasks yet. Describe what you need and let the hub suggest an agent.'))
          : h('div', { className: 'ah-stack' }, ...data.tasks.map(task => h(TaskCard, { key: task.id, task, zh, t, perform }))))
    }

    function BenefitEditor({ agent, benefit, zh, t, perform, onClose }) {
      const [title, setTitle] = React.useState(benefit?.title || '')
      const [reward, setReward] = React.useState(benefit?.reward || '')
      const [docUrl, setDocUrl] = React.useState(benefit?.docUrl || '')
      const [steps, setSteps] = React.useState((benefit?.steps || []).join('\n'))
      async function save(event) {
        event.preventDefault()
        const result = await perform('saveBenefitConfig', { agentId: agent.id, benefit: { title, reward, docUrl, steps } },
          () => t(`已保存 ${agent.name} 的福利设置。`, `Saved perk settings for ${agent.name}.`))
        if (result && onClose) onClose()
      }
      async function reset() {
        const result = await perform('resetBenefitConfig', { agentId: agent.id },
          () => benefit?.hasDefault !== false ? t(`已恢复 ${agent.name} 的默认福利。`, `Restored default perk for ${agent.name}.`) : t(`已删除 ${agent.name} 的自定义福利。`, `Deleted custom perk for ${agent.name}.`))
        if (result && onClose) onClose()
      }
      return h('form', { className: 'ah-quota-editor', onSubmit: save },
        h('div', { className: 'ah-hint' }, t('官方活动常变：如果标题、奖励或步骤与客户端不一致，可直接在这里修改；只保存在本机，可随时恢复默认。', 'Official events change often: edit the title, reward or steps here if they differ from the client. Stored locally and can be restored.')),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('福利标题', 'Perk title')),
          h('input', { className: 'ah-input', type: 'text', maxLength: 120, value: title, onChange: event => setTitle(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('奖励说明', 'Reward description')),
          h('textarea', { className: 'ah-textarea', style: { minHeight: '48px' }, value: reward, placeholder: t('例如：每日签到领 200 额度，周一翻倍', 'e.g. 200 credits per daily check-in, double on Mondays'), onChange: event => setReward(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('官方链接（可选）', 'Official link (optional)')),
          h('input', { className: 'ah-input ah-mono', type: 'url', value: docUrl, placeholder: 'https://…', onChange: event => setDocUrl(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('领取步骤（每行一步，可选）', 'Steps (one per line, optional)')),
          h('textarea', { className: 'ah-textarea', value: steps, placeholder: t('例如：打开应用 → 头像 → 签到', 'e.g. open the app → avatar → check in'), onChange: event => setSteps(event.target.value) })),
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn primary', type: 'submit' }, t('保存福利设置', 'Save perk')),
          benefit ? h('button', { className: 'ah-btn', type: 'button', onClick: reset }, benefit.hasDefault !== false ? t('恢复默认', 'Restore default') : t('删除自定义福利', 'Delete custom perk')) : null,
          onClose ? h('button', { className: 'ah-btn text', type: 'button', onClick: onClose }, t('取消', 'Cancel')) : null))
    }

    function AddBenefitForm({ data, zh, t, perform }) {
      const candidates = (data.agents || []).filter(agent => !agent.benefit || !agent.benefit.title)
      const [agentId, setAgentId] = React.useState(candidates[0]?.id || '')
      const [title, setTitle] = React.useState('')
      const [reward, setReward] = React.useState('')
      const [docUrl, setDocUrl] = React.useState('')
      const [steps, setSteps] = React.useState('')
      React.useEffect(() => {
        if (!candidates.some(agent => agent.id === agentId)) setAgentId(candidates[0]?.id || '')
      }, [candidates.map(agent => agent.id).join(',')])
      if (candidates.length === 0) {
        return h('div', { className: 'ah-hint' }, t('已勾选的 Agent 都已登记每日福利；要调整文案或步骤，直接点下方任意福利卡里的「编辑这个福利」。', 'Every selected agent already has a daily perk. To change wording or steps, use “Edit this perk” on any card below.'))
      }
      async function add(event) {
        event.preventDefault()
        if (!agentId) return
        const result = await perform('saveBenefitConfig', { agentId, benefit: { title, reward, docUrl, steps } },
          () => t('已添加自定义每日福利。', 'Custom daily perk added.'))
        if (result) { setTitle(''); setReward(''); setDocUrl(''); setSteps('') }
      }
      return h('form', { className: 'ah-quota-editor', onSubmit: add },
        h('div', { className: 'ah-hint' }, t('插件内置福利清单不可能覆盖所有 Agent 或最新活动；如果你常用的 Agent 也有每日签到/免费额度，可在这里手工添加，之后就能和内置福利一样一键打开入口、手动标记。', 'The built-in perk list cannot cover every agent or event. If a selected agent also offers a daily check-in or free quota, add it here; it then works with one-click open and local marks just like built-in perks.')),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('给哪个 Agent 添加', 'Agent')),
          h('select', { className: 'ah-select', value: agentId, onChange: event => setAgentId(event.target.value) },
            ...candidates.map(agent => h('option', { value: agent.id, key: agent.id }, agent.name)))),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('福利标题', 'Perk title')),
          h('input', { className: 'ah-input', type: 'text', maxLength: 120, value: title, placeholder: t('例如：每日签到领积分', 'e.g. Daily check-in credits'), onChange: event => setTitle(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('奖励说明（可选）', 'Reward description (optional)')),
          h('input', { className: 'ah-input', type: 'text', maxLength: 600, value: reward, onChange: event => setReward(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('官方链接（可选）', 'Official link (optional)')),
          h('input', { className: 'ah-input ah-mono', type: 'url', value: docUrl, placeholder: 'https://…', onChange: event => setDocUrl(event.target.value) })),
        h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('领取步骤（每行一步，可选）', 'Steps (one per line, optional)')),
          h('textarea', { className: 'ah-textarea', style: { minHeight: '48px' }, value: steps, onChange: event => setSteps(event.target.value) })),
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn primary', type: 'submit', disabled: !agentId || !title.trim() }, t('添加每日福利', 'Add daily perk'))))
    }

    function BenefitsTab({ data, zh, t, perform, busy, setTab }) {
      const benefits = data.benefits || []
      if (!benefits.length) {
        return h('div', { className: 'ah-stack' },
          h('div', { className: 'ah-empty' }, t('已勾选的 Agent 里没有登记每日免费福利。', 'None of the selected agents has a registered daily perk yet.')),
          h('div', { className: 'ah-hint' }, t('带每日福利的 Agent 有 WorkBuddy（签到积分）、Trae CN（签到积分）、Qoder（每日 100 Credits）、ZCode（每日免费 Tokens）。到「Agent 管理」勾选它们即可在这里查看。', 'Agents with daily perks include WorkBuddy (check-in credits), Trae CN (check-in points), Qoder (daily 100 Credits) and ZCode (daily free tokens). Select them in Agents to see them here.')))
      }
      const claimedCount = benefits.filter(item => item.claimed).length
      const unclaimedOpenable = benefits.filter(item => item.appInstalled && !item.claimed).length
      return h('div', { className: 'ah-stack' },
        h('div', { className: 'ah-card' },
          h('div', { className: 'ah-section-title' }, t('每日免费福利', 'Daily free perks'), h('small', null, t(`今日已标记 ${claimedCount} / ${benefits.length}`, `${claimedCount} / ${benefits.length} marked today`))),
          h('div', { className: 'ah-hint' }, t('福利按本机自然日记录。「一键打开全部待领取入口」会一次启动所有今日未标记领取且已安装的官方桌面端，但不会模拟点击、不会调用非公开签到接口；到账后请点每张卡上的「我已领取」做本地记录。', 'Perks are tracked per local calendar day. “Open all claim entries” launches every installed official desktop entry not yet marked today; it never clicks or calls private check-in APIs. After claiming, press “I claimed it” on each card to keep a local record.')),
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn primary', type: 'button', disabled: busy === 'claimBenefit' || unclaimedOpenable === 0, onClick: () => perform('claimBenefit', { all: true }, result => result.message || t('已打开领取入口。', 'Claim entry opened.')) }, t('一键打开全部待领取入口', 'Open all claim entries'))),
          data.summary?.dailyBenefitAgents > benefits.length
            ? h('div', { className: 'ah-hint' }, t(`还有 ${data.summary.dailyBenefitAgents - benefits.length} 个带每日福利的已安装 Agent 未勾选。`, `${data.summary.dailyBenefitAgents - benefits.length} installed agent(s) with daily perks are not selected yet.`), ' ',
              h('button', { className: 'ah-linkbtn', type: 'button', onClick: () => setTab('agents') }, t('去勾选', 'Select')))
            : null),
        h('details', { className: 'ah-settings-card' },
          h('summary', null, h('span', null, t('添加自定义每日福利（给没有内置福利的 Agent）', 'Add a custom daily perk (for agents without one)')), h('span', { className: 'ah-chev', 'aria-hidden': true }, '▸')),
          h('div', { className: 'ah-settings-body' }, h(AddBenefitForm, { data, zh, t, perform }))),
        ...benefits.map(benefit => {
          const title = zh ? benefit.title : (benefit.titleEn || benefit.title)
          const reward = zh ? benefit.reward : (benefit.rewardEn || benefit.reward)
          const steps = zh ? benefit.steps : (benefit.stepsEn || benefit.steps)
          const claimed = benefit.claimed
          const opened = Boolean(benefit.openedAt)
          const status = claimed ? t('今日已领取', 'Claimed today') : opened ? t('已打开入口，待确认', 'Opened, not marked') : t('今日未领取', 'Not claimed today')
          return h('article', { className: `ah-benefit${claimed ? ' claimed' : ''}`, key: benefit.agentId, 'data-benefit': benefit.agentId },
            h('div', { className: 'ah-benefit-top' },
              h('div', null, h('div', { className: 'ah-benefit-title' }, `${benefit.agentName} · ${title}`),
                h('div', { className: 'ah-quota-meta' }, t('每日可领 · 官方客户端内领取', 'Daily · claim in the official client') + (benefit.customized ? t(' · 已本地自定义', ' · customized locally') : ''))),
              h('span', { className: `ah-status ${claimed ? 'ready' : 'warn'}` }, status)),
            reward ? h('div', { className: 'ah-hint' }, reward) : null,
            steps?.length ? h('ol', { className: 'ah-steps' }, ...steps.map((step, index) => h('li', { key: index }, step))) : null,
            (claimed && benefit.claimedAt) || opened ? h('div', { className: 'ah-quota-meta' },
              [
                claimed && benefit.claimedAt ? t(`本地标记于 ${fmtDateTime(benefit.claimedAt, true)}`, `Marked locally at ${fmtDateTime(benefit.claimedAt, false)}`) : null,
                opened ? t(`今日已打开过领取入口 ${fmtClock(benefit.openedAt, zh)}`, `Claim entry opened today at ${fmtClock(benefit.openedAt, false)}`) : null,
              ].filter(Boolean).join(' · ')) : null,
            h('div', { className: 'ah-actions' },
              h('button', { className: 'ah-btn primary', type: 'button', disabled: !benefit.appInstalled || busy === 'claimBenefit', onClick: () => perform('claimBenefit', { agentId: benefit.agentId }, result => result.message || t('已打开领取入口。', 'Claim entry opened.')) }, t('打开应用领取', 'Open app to claim')),
              claimed
                ? h('button', { className: 'ah-btn', type: 'button', onClick: () => perform('markBenefit', { agentId: benefit.agentId, claimed: false }, () => t('已撤销今日标记。', 'Today’s local mark was cleared.')) }, t('撤销标记', 'Clear mark'))
                : h('button', { className: 'ah-btn', type: 'button', onClick: () => perform('markBenefit', { agentId: benefit.agentId, claimed: true }, () => t('已记录今日领取（仅本机）。', 'Today’s claim recorded locally.')) }, t('我已领取', 'I claimed it'))),
            !benefit.appInstalled ? h('div', { className: 'ah-task-error' }, t(`没有检测到 ${benefit.agentName} 桌面端；可手动打开客户端领取后回到这里标记。`, `${benefit.agentName} desktop was not detected. Open it manually, then mark it here.`)) : null,
            benefit.docUrl ? h('a', { className: 'ah-link ah-small', href: benefit.docUrl, target: '_blank', rel: 'noreferrer' }, t('查看官方活动/规则说明', 'Official rules / event page')) : null,
            h('details', { className: 'ah-details' },
              h('summary', null, t('编辑这个福利', 'Edit this perk')),
              h('div', { style: { marginTop: '7px' } }, h(BenefitEditor, {
                agent: { id: benefit.agentId, name: benefit.agentName },
                benefit: { title, reward, docUrl: benefit.docUrl, steps, hasDefault: benefit.hasDefault !== false },
                zh, t, perform,
              }))),
            h('div', { className: 'ah-callout' }, t('为什么不自动代签？WorkBuddy、Trae 等官方活动规则限制通过脚本、插件或接口自动刷取奖励，且没有公开的签到接口。本插件只做「打开官方入口 + 步骤提醒 + 本地确认」，不会模拟点击或调用非公开接口。', 'Why not auto-claim? Official rules such as WorkBuddy’s and Trae’s prohibit scripted or plugin-based claiming, and there is no public check-in API. This plugin only opens the official entry, shows steps and records your local confirmation; it never simulates clicks or calls private APIs.')))
        }))
    }

    function AgentManagerTab({ data, zh, t, perform, busy, setTab }) {
      const all = data.allAgents || []
      const installed = all.filter(agent => agent.installed)
      const missing = all.filter(agent => !agent.installed)
      const activeIds = data.agents.map(agent => agent.id)
      const activeKey = [...activeIds].sort().join(',')
      const configured = data.selection?.configured === true
      const [pendingIds, setPendingIds] = React.useState(null)
      const current = pendingIds ?? new Set(activeIds)
      const pendingKey = [...current].sort().join(',')
      const dirty = pendingKey !== activeKey
      const [customName, setCustomName] = React.useState('')
      const [customKind, setCustomKind] = React.useState('cli')
      const [customExe, setCustomExe] = React.useState('')
      const [customArgs, setCustomArgs] = React.useState('')
      const [customProfile, setCustomProfile] = React.useState('general')
      const [formError, setFormError] = React.useState(null)
      React.useEffect(() => {
        // Drop local edits once the saved selection changes (e.g. after save or tool call).
        setPendingIds(null)
      }, [activeKey, data.selection?.configured])
      const toggle = (id, checked) => {
        setPendingIds(previous => {
          const next = new Set(previous ?? activeIds)
          if (checked) next.add(id)
          else next.delete(id)
          return next
        })
      }
      const selectInstalled = () => setPendingIds(new Set(installed.map(agent => agent.id)))
      const clearAll = () => setPendingIds(new Set())
      async function save() {
        const result = await perform('saveSelection', { selectedIds: [...current] }, () => t('已保存常用 Agent 勾选。', 'Agent selection saved.'))
        if (result) setPendingIds(null)
      }
      async function rescan() {
        await perform('refresh', {}, () => t('已重新扫描本机 Agent。', 'Rescanned local agents.'))
        setPendingIds(null)
      }
      async function removeCustom(agentId) {
        const result = await perform('removeCustomAgent', { agentId }, () => t('已删除自定义 Agent。', 'Custom agent removed.'))
        if (result) setPendingIds(null)
      }
      async function addCustom(event) {
        event.preventDefault()
        setFormError(null)
        if (!customName.trim()) { setFormError(t('请填写名称。', 'Please enter a name.')); return }
        if (!customExe.trim()) { setFormError(t('请填写可执行文件路径。', 'Please enter the executable path.')); return }
        const result = await perform('addCustomAgent', {
          name: customName, kind: customKind, executable: customExe, extraArgs: customArgs, profile: customProfile,
        }, () => t('已添加自定义 Agent 并启用。', 'Custom agent added and selected.'))
        if (result) { setCustomName(''); setCustomExe(''); setCustomArgs(''); setCustomProfile('general'); setCustomKind('cli') }
      }
      const renderRow = agent => {
        const checked = current.has(agent.id)
        const info = statusInfo(agent.status, t)
        return h('div', { className: `ah-manage-row${checked ? ' selected' : ''}${agent.installed ? '' : ' missing'}`, key: agent.id, 'data-agent-choice': agent.id },
          h('input', {
            className: 'ah-manage-check', type: 'checkbox', checked, disabled: !agent.installed,
            'aria-label': t(`启用 ${agent.name}`, `Enable ${agent.name}`),
            onChange: event => toggle(agent.id, event.target.checked),
          }),
          h('div', { className: 'ah-avatar', style: { background: agent.accent }, 'aria-hidden': true }, agent.glyph),
          h('div', { className: 'ah-manage-main' },
            h('div', { className: 'ah-manage-top' },
              h('strong', null, agent.name),
              agent.vendor ? h('span', { className: 'ah-vendor' }, zh ? agent.vendor : (agent.vendorEn || agent.vendor)) : null,
              h('span', { className: `ah-status ${info.tone}` }, info.label),
              agent.isNew ? h('span', { className: 'ah-tag' }, t('新发现', 'New')) : null,
              agent.custom ? h('span', { className: 'ah-tag' }, t('自定义', 'Custom')) : null,
              agent.custom && agent.customKind === 'desktop' ? h('span', { className: 'ah-tag' }, t('桌面应用', 'Desktop app')) : null,
              agent.discovered ? h('span', { className: 'ah-tag' }, t('桌面发现', 'Discovered')) : null),
            h('div', { className: 'ah-manage-desc' },
              agent.benefit ? h('span', { className: 'ah-chip' }, t(`每日福利：${agent.benefit.title}`, `Daily perk: ${agent.benefit.titleEn || agent.benefit.title}`)) : null,
              agent.runnable ? h('span', { className: 'ah-chip' }, t('可无头派发', 'CLI dispatch')) : null,
              agent.executable ? h('span', { className: 'ah-mono' }, clip(agent.executable, 72)) : null,
              !agent.executable && agent.appPath ? h('span', { className: 'ah-mono' }, clip(agent.appPath, 72)) : null),
            agent.connectionError ? h('div', { className: 'ah-task-error' }, agent.connectionError) : null),
          agent.source === 'custom'
            ? h('button', { className: 'ah-btn danger', type: 'button', disabled: busy === 'removeCustomAgent', onClick: () => removeCustom(agent.id) }, t('删除', 'Delete'))
            : null)
      }
      return h('div', { className: 'ah-stack' },
        !configured ? h('div', { className: 'ah-card ah-onboard' },
          h('div', { className: 'ah-section-title' }, t('发现本机 Agent，勾选你常用的', 'Agents found on this PC — pick the ones you use')),
          h('div', { className: 'ah-hint' }, t(
            `已检测到 ${installed.length} 个已安装的 Agent，其中 ${installed.filter(agent => agent.benefit).length} 个支持每日免费领取。勾选并保存后，总览、任务推荐和福利页只展示你勾选的 Agent；未勾选的会被隐藏，之后可随时回来调整。`,
            `Detected ${installed.length} installed agents, ${installed.filter(agent => agent.benefit).length} of which offer daily free perks. After you save, Overview, routing and Perks only show the selected agents; unselected ones stay hidden here and can be re-enabled anytime.`))) : null,
        h('div', { className: 'ah-section-title' },
          t(`已安装并可管理（${installed.length}）`, `Installed & manageable (${installed.length})`),
          h('span', { className: 'ah-actions' },
            h('button', { className: 'ah-linkbtn', type: 'button', onClick: selectInstalled }, t('全选已安装', 'Select installed')),
            h('button', { className: 'ah-linkbtn', type: 'button', onClick: clearAll }, t('清空', 'Clear')),
            h('button', { className: 'ah-linkbtn', type: 'button', disabled: busy === 'refresh', onClick: rescan }, t('重新扫描', 'Rescan')))),
        h('div', { className: 'ah-hint' }, t('勾选 = 保留为常用 Agent；取消勾选 = 从总览、推荐和福利里移除。之后新装的 Agent 会在重新扫描/自动检测后带「新发现」标记出现在这里。', 'Checked = kept as a common agent; unchecked = removed from Overview, routing and Perks. Newly installed agents appear here with a “New” badge after a rescan or automatic detection.')),
        installed.length === 0
          ? h('div', { className: 'ah-empty' }, t('本机还没有检测到 Agent。点「重新扫描」，或在下面添加一个自定义 CLI。', 'No agent detected yet. Press Rescan or add a custom CLI below.'))
          : h('div', { className: 'ah-stack' }, ...installed.map(renderRow)),
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn primary', type: 'button', disabled: busy === 'saveSelection' || (configured && !dirty), onClick: save },
            busy === 'saveSelection' ? t('保存中…', 'Saving…') : configured ? t(`保存勾选（已选 ${current.size} 个）`, `Save selection (${current.size})`) : t(`保存并开始使用（已选 ${current.size} 个）`, `Save and start (${current.size})`))),
        missing.length ? h('details', { className: 'ah-details' },
          h('summary', null, t(`未检测到的 Agent（${missing.length}）`, `Not detected (${missing.length})`)),
          h('div', { className: 'ah-stack', style: { marginTop: '7px' } }, ...missing.map(renderRow))) : null,
        h('details', { className: 'ah-settings-card', style: { marginTop: '4px' } },
          h('summary', null, h('span', null, t('添加未被检测到的 Agent（自定义 CLI / 桌面应用）', 'Add an undetected agent (custom CLI / desktop app)')), h('span', { className: 'ah-chev', 'aria-hidden': true }, '▸')),
          h('form', { className: 'ah-settings-body', onSubmit: addCustom },
            h('div', { className: 'ah-hint' }, t('探测不可能覆盖所有软件：没被识别出来的 Agent 可以手动加进来。选「CLI」时填无头命令行程序与参数（提示词经 stdin 传入）；选「桌面应用」时填 exe 路径，仅支持打开应用、校准额度和挂每日福利。', 'Detection cannot cover every app: add any missed agent manually. Choose “CLI” for a headless executable and arguments (prompt via stdin); choose “Desktop app” for an exe path, which supports open-app, manual quota and daily perks only.')),
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('名称', 'Name')),
              h('input', { className: 'ah-input', type: 'text', value: customName, maxLength: 60, placeholder: t('例如：Windsurf CLI 或 某桌面 Agent', 'e.g. Windsurf CLI or Some Desktop Agent'), onChange: event => setCustomName(event.target.value) })),
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('类型', 'Type')),
              h('select', { className: 'ah-select', value: customKind, onChange: event => setCustomKind(event.target.value) },
                h('option', { value: 'cli' }, t('CLI（可无头派发，提示词经 stdin 传入）', 'CLI (headless dispatch, prompt via stdin)')),
                h('option', { value: 'desktop' }, t('桌面应用（仅打开/福利，不自动派发）', 'Desktop app (open/perks only, no auto-dispatch)')),)),
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, customKind === 'desktop' ? t('桌面应用可执行文件', 'Desktop app executable') : t('可执行文件', 'Executable')),
              h('input', { className: 'ah-input ah-mono', type: 'text', value: customExe, placeholder: t('例如：C:\\\\path\\\\to\\\\agent.exe', 'e.g. C:\\\\path\\\\to\\\\agent.exe'), onChange: event => setCustomExe(event.target.value) })),
            customKind === 'cli' ? h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('额外参数（每行一个）', 'Extra arguments (one per line)')),
              h('textarea', { className: 'ah-textarea', style: { minHeight: '52px', fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace', fontSize: '11px' }, value: customArgs, placeholder: t('例如：-p', 'e.g. -p'), onChange: event => setCustomArgs(event.target.value) })) : null,
            h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('能力类型', 'Capability')),
              h('select', { className: 'ah-select', value: customProfile, onChange: event => setCustomProfile(event.target.value) },
                h('option', { value: 'general' }, t('通用', 'General')),
                h('option', { value: 'coding' }, t('编程开发', 'Coding')),
                h('option', { value: 'office' }, t('办公文档', 'Office')),
                h('option', { value: 'research' }, t('调研分析', 'Research')),
                h('option', { value: 'writing' }, t('写作润色', 'Writing')))),
            formError ? h('div', { className: 'ah-task-error' }, formError) : null,
            h('div', { className: 'ah-actions' },
              h('button', { className: 'ah-btn primary', type: 'submit', disabled: busy === 'addCustomAgent' }, busy === 'addCustomAgent' ? t('添加中…', 'Adding…') : t('添加并启用', 'Add & enable')))),
        ),
        h('div', { className: 'ah-hint' }, t('本机状态文件：', 'Local state file: '), h('span', { className: 'ah-mono' }, data.statePath)))
    }

    function AgentSettingsCard({ agent, zh, t, perform }) {
      const [executable, setExecutable] = React.useState(agent.configuredExecutable || '')
      const [extraArgs, setExtraArgs] = React.useState((agent.extraArgs || []).join('\n'))
      const [enabled, setEnabled] = React.useState(agent.enabled !== false)
      const [open, setOpen] = React.useState(false)
      const [model, setModel] = React.useState(agent.model || '')
      const [notes, setNotes] = React.useState(agent.dispatchNotes || '')
      const [maxConcurrent, setMaxConcurrent] = React.useState(String(agent.maxConcurrent || 1))
      const scoreTypes = ['coding', 'office', 'research', 'writing', 'general']
      const [scores, setScores] = React.useState(() => Object.fromEntries(scoreTypes.map(type => [type, String(Math.round(((agent.typeScores?.[type] ?? 0) * 100)))])))
      React.useEffect(() => {
        setModel(agent.model || '')
        setNotes(agent.dispatchNotes || '')
        setMaxConcurrent(String(agent.maxConcurrent || 1))
        setScores(Object.fromEntries(scoreTypes.map(type => [type, String(Math.round(((agent.typeScores?.[type] ?? 0) * 100)))])))
      }, [agent.id, agent.model, agent.dispatchNotes, agent.maxConcurrent, JSON.stringify(agent.typeScores)])
      const status = statusInfo(agent.status, t)
      async function save() {
        const args = extraArgs.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
        await perform('saveAgentConfig', { agentId: agent.id, patch: { executable: executable.trim(), extraArgs: args, enabled } }, () => t(`已保存 ${agent.name} 的配置并重新检测。`, `${agent.name} configuration saved and checked.`))
      }
      async function reset() {
        const result = await perform('resetAgentConfig', { agentId: agent.id }, () => t(`已恢复 ${agent.name} 的自动检测。`, `${agent.name} reset to auto-detection.`))
        if (result) { setExecutable(''); setExtraArgs(''); setEnabled(true) }
      }
      async function saveProfile() {
        const typeScores = {}
        for (const type of scoreTypes) {
          const value = Number(scores[type])
          if (Number.isFinite(value)) typeScores[type] = Math.max(0, Math.min(100, value))
        }
        await perform('saveAgentProfile', { agentId: agent.id, profile: { model: model.trim(), notes: notes.trim(), maxConcurrent: Number(maxConcurrent) || 1, typeScores } },
          () => t(`已保存 ${agent.name} 的调度档案。`, `Dispatch profile saved for ${agent.name}.`))
      }
      async function resetProfile() {
        await perform('resetAgentProfile', { agentId: agent.id }, () => t(`已恢复 ${agent.name} 的默认调度档案。`, `Dispatch profile reset for ${agent.name}.`))
      }
      return h('details', { className: 'ah-settings-card', open, onToggle: event => setOpen(event.currentTarget.open) },
        h('summary', null,
          h('span', null, agent.name, ' ', h('span', { className: 'ah-muted ah-tiny' }, status.label)),
          h('span', { className: 'ah-chev', 'aria-hidden': true }, open ? '▾' : '▸')),
        h('div', { className: 'ah-settings-body' },
          h('div', { className: 'ah-settings-status' }, agent.hasCli
            ? t('已检测到 CLI：', 'CLI detected: ') + agent.executable
            : t('尚未检测到可执行 CLI。', 'No executable CLI detected yet.')),
          agent.connectionError ? h('div', { className: 'ah-task-error' }, agent.connectionError) : null,
          h('div', { className: 'ah-hint' }, zh ? agent.cliHint : (agent.cliHintEn || agent.cliHint)),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('可执行文件（留空自动检测）', 'Executable (blank = auto-detect)')),
            h('input', { className: 'ah-input ah-mono', type: 'text', value: executable, placeholder: agent.executable || t('例如：C:\\\\path\\\\to\\\\agent.exe', 'e.g. C:\\\\path\\\\to\\\\agent.exe'), onChange: event => setExecutable(event.target.value) })),
          h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('额外参数（每行一个）', 'Extra arguments (one per line)')),
            h('textarea', { className: 'ah-textarea', style: { minHeight: '52px', fontFamily: 'ui-monospace,SFMono-Regular,Consolas,monospace', fontSize: '11px' }, value: extraArgs, placeholder: agent.id === 'trae' ? t('Trae 需要在已连接 CLI 后填写完整启动参数', 'For Trae, fill the full CLI arguments after connecting it') : t('一般留空即可', 'Usually leave blank'), onChange: event => setExtraArgs(event.target.value) })),
          h('label', { className: 'ah-check' },
            h('input', { type: 'checkbox', checked: enabled, onChange: event => setEnabled(event.target.checked) }),
            t('启用此 Agent 参与调度', 'Enable this agent for dispatch')),
          h('div', { className: 'ah-actions' },
            h('button', { className: 'ah-btn primary', type: 'button', onClick: save }, t('保存并检测', 'Save and detect')),
            h('button', { className: 'ah-btn', type: 'button', onClick: reset }, t('恢复自动检测', 'Reset to auto-detect'))),
          h('details', { className: 'ah-details' },
            h('summary', null, t('调度档案：模型备注 / 并发 / 能力分 / 常驻说明', 'Dispatch profile: model / concurrency / capability / notes')),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px', marginTop: '7px' } },
              h('div', { className: 'ah-form-grid' },
                h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('模型备注（仅展示）', 'Model note (display only)')),
                  h('input', { className: 'ah-input', type: 'text', maxLength: 60, value: model, placeholder: t('例如：Opus 4.5 / GPT-5.2', 'e.g. Opus 4.5 / GPT-5.2'), onChange: event => setModel(event.target.value) })),
                h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('并发任务数（1-4）', 'Concurrent tasks (1-4)')),
                  h('input', { className: 'ah-input', type: 'number', min: 1, max: 4, step: 1, value: maxConcurrent, onChange: event => setMaxConcurrent(event.target.value) }))),
              h('div', { className: 'ah-form-grid' },
                ...scoreTypes.map(type => h('label', { className: 'ah-field', key: type },
                  h('span', { className: 'ah-label' }, `${TYPE_LABELS[type][zh ? 0 : 1]}${t(' 能力分', ' score')}`),
                  h('input', { className: 'ah-input', type: 'number', min: 0, max: 100, step: 5, value: scores[type] || '', onChange: event => setScores(previous => ({ ...previous, [type]: event.target.value })) })))),
              h('label', { className: 'ah-field' }, h('span', { className: 'ah-label' }, t('常驻调度说明（注入该 Agent 每次任务的开头）', 'Standing notes (prepended to every task for this agent)')),
                h('textarea', { className: 'ah-textarea', style: { minHeight: '48px' }, value: notes, placeholder: t('例如：改动前先读 AGENTS.md；优先跑单元测试；回复用中文', 'e.g. read AGENTS.md first; run unit tests; reply in Chinese'), onChange: event => setNotes(event.target.value) })),
              h('div', { className: 'ah-actions' },
                h('button', { className: 'ah-btn primary', type: 'button', onClick: saveProfile }, t('保存调度档案', 'Save profile')),
                h('button', { className: 'ah-btn', type: 'button', onClick: resetProfile }, t('恢复默认档案', 'Reset profile'))),
              h('div', { className: 'ah-hint' }, t('并发数与能力分会立即影响路由和队列；模型备注仅用于推荐理由与展示，不会改变 CLI 实际模型；常驻说明只作为任务上下文注入。', 'Concurrency and capability scores affect routing and queueing immediately; the model note is display-only; standing notes are injected only as task context.')))),
          h('div', { className: 'ah-hint' }, t('参数按行传给子进程，不经过 shell。插件只沿用 CLI 自己的登录态，不保存密码或 API Key。', 'Arguments are passed line by line to the child process, without a shell. The plugin reuses the CLI’s own login and never stores passwords or API keys.')))
      )
    }

    function UsageTab({ data, zh, t, perform, busy }) {
      const usage = data.usage
      if (!usage) return h('div', { className: 'ah-empty' }, t('暂时无法统计本地用量。', 'Local usage is not available right now.'))
      const totals = usage.totals || { today: {}, week: {} }
      const agents = usage.agents || []
      const maxWeek = Math.max(1, ...agents.map(agent => (agent.week?.total || 0) + (agent.week?.credits || 0) * 1000))
      const statCards = [
        [t('今日 Token', 'Today tokens'), fmtTokens(totals.today.total || 0), t(`${totals.today.requests || 0} 次请求`, `${totals.today.requests || 0} requests`)],
        [t('近 7 天 Token', '7-day tokens'), fmtTokens(totals.week.total || 0), t(`${totals.week.requests || 0} 次请求`, `${totals.week.requests || 0} requests`)],
        [t('今日积分 / credits', 'Points today'), String(totals.today.credits || 0), t('来自本地日志', 'from local logs')],
        [t('近 7 天积分 / credits', '7-day points'), String(totals.week.credits || 0), t('来自本地日志', 'from local logs')],
      ]
      return h('div', { className: 'ah-stack' },
        h('div', { className: 'ah-hint' }, zh ? usage.note : (usage.noteEn || usage.note)),
        h('div', { className: 'ah-stats' }, ...statCards.map(([label, value, suffix]) =>
          h('div', { className: 'ah-stat', key: label }, h('div', { className: 'ah-stat-label' }, label), h('div', { className: 'ah-stat-value' }, value, ' ', h('small', null, suffix))))),
        h('div', { className: 'ah-actions' },
          h('button', { className: 'ah-btn', type: 'button', disabled: busy === 'refresh', onClick: () => perform('refresh', {}, () => t('用量已重新统计。', 'Usage rescanned.')) }, t('重新统计', 'Rescan'))),
        agents.length === 0
          ? h('div', { className: 'ah-empty' }, t('近 7 天还没有在这些 Agent 的本地日志里找到用量记录。派发一次任务或使用过它们后就会出现。', 'No usage recorded in the last 7 days in these agents’ local logs yet. It will appear after you use or dispatch them.'))
          : h('div', { className: 'ah-section-title' }, t('按 Agent 统计', 'By agent'), h('small', null, t(`统计日期 ${usage.today} · 近 7 天自 ${usage.weekStart}`, `as of ${usage.today} · 7 days from ${usage.weekStart}`))),
        ...agents.map(agent => h('div', { className: 'ah-card', key: agent.agentId, 'data-usage-agent': agent.agentId },
          h('div', { className: 'ah-usage-row' },
            h('span', { className: 'ah-usage-name' }, h('strong', null, agent.name), ' ', h('span', { className: 'ah-muted ah-small' }, agent.agentId)),
            h('span', { className: 'ah-usage-num' }, `${fmtTokens(agent.week.total)} / 7${t('天', 'd')}`)),
          h(Bar, { percent: ((agent.week.total || 0) + (agent.week.credits || 0) * 1000) / maxWeek * 100, label: t(`${agent.name} 近 7 天用量占比`, `${agent.name} share of 7-day usage`) }),
          h('div', { className: 'ah-quota-meta' },
            t(`今日 ${fmtTokens(agent.today.total)} tokens（输入 ${fmtTokens(agent.today.input)} · 输出 ${fmtTokens(agent.today.output)} · 缓存读 ${fmtTokens(agent.today.cacheRead)}），${agent.today.requests} 次请求`,
              `Today ${fmtTokens(agent.today.total)} tokens (in ${fmtTokens(agent.today.input)} · out ${fmtTokens(agent.today.output)} · cache read ${fmtTokens(agent.today.cacheRead)}), ${agent.today.requests} requests`)),
          (agent.today.credits > 0 || agent.week.credits > 0)
            ? h('div', { className: 'ah-quota-meta' }, t(`积分 / credits：今日 ${agent.today.credits} · 近 7 天 ${agent.week.credits}`, `Points / credits: today ${agent.today.credits} · 7-day ${agent.week.credits}`))
            : null,
          agent.lastAt ? h('div', { className: 'ah-quota-meta' }, t(`最近一条记录：${fmtDateTime(agent.lastAt, true)}`, `Last record: ${fmtDateTime(agent.lastAt, false)}`)) : null)),
        h('div', { className: 'ah-hint' }, t('统计来自各 Agent 自己写入的本地会话日志，仅在本机读取与聚合，不联网、不上传，也不读取其中对话内容以外的任何信息。不同 Agent 的日志粒度不同（例如 Codex 取会话最终累计值），数字适合比较趋势，不等于官方账单。', 'Aggregated locally from each agent’s own session logs; nothing is sent anywhere. Granularity differs per agent (e.g. Codex uses the session’s final cumulative total), so use these numbers for trends rather than as an official bill.')))
    }

    function SettingsTab({ data, zh, t, perform }) {
      const builtinAgents = data.agents.filter(agent => agent.source === 'builtin')
      return h('div', { className: 'ah-stack' },
        h('div', { className: 'ah-card' },
          h('div', { className: 'ah-section-title' }, t('连接与设置', 'Connections & settings')),
          h('div', { className: 'ah-hint' }, t('插件调用本机已有的 Agent CLI，沿用它们各自的登录态。内置无头适配器用于 Codex、Claude Code、WorkBuddy Code CLI 与 Qoder CLI；Trae 需连接可用的 CLI 并填写启动参数；其他桌面端和自定义 CLI 的增删在「Agent 管理」里。', 'The hub calls local agent CLIs and reuses their own logins. Built-in headless adapters cover Codex, Claude Code, WorkBuddy Code CLI and Qoder CLI; Trae needs a connected CLI and launch arguments; manage other desktop apps and custom CLIs in Agents.')),
          h('div', { className: 'ah-callout' }, t('注意：外部 Agent 运行在 DSH 自己的沙箱之外。只有你在派发时勾选允许修改，或 Agent 被显式设为可写模式，任务才会以可写参数启动。', 'Note: external agents run outside DSH’s own sandbox. A task starts with write flags only when you tick the allow-edits option or explicitly choose write mode.'))),
        builtinAgents.length === 0
          ? h('div', { className: 'ah-empty' }, t('没有已勾选的内置 Agent。到「Agent 管理」里启用需要的 Agent。', 'No built-in agent is selected. Enable the ones you need in Agents.'))
          : builtinAgents.map(agent => h(AgentSettingsCard, { key: agent.id, agent, zh, t, perform })),
        h('div', { className: 'ah-hint' }, t('本机状态文件：', 'Local state file: '), h('span', { className: 'ah-mono' }, data.statePath)))
    }

    function dockTaskSub(task, t) {
      if (task.status === 'running') return task.lastActivity || t('正在启动…', 'Starting…')
      if (task.status === 'queued') {
        const waiting = Array.isArray(task.waitingFor) ? task.waitingFor.map(item => item.title || item.id).filter(Boolean).join('、') : ''
        if (task.queueReason === 'waiting-deps') return waiting ? t(`等待前置：${waiting}`, `Waiting for: ${waiting}`) : t('等待前置任务', 'Waiting for prerequisites')
        if (task.queueReason === 'agent-busy') return t('Agent 忙碌，空出槽位后自动开始', 'Agent busy; starts automatically')
        if (task.queueReason === 'fallback') return t('准备改派给下一个候选 Agent', 'Reassigning to the next candidate')
        return t('排队中', 'Queued')
      }
      if (task.status === 'blocked') return task.error || t('前置任务未完成', 'Blocked by prerequisite')
      if (task.status === 'failed') return task.error || t('执行失败', 'Failed')
      if (task.status === 'cancelled') return task.error || t('已取消', 'Cancelled')
      return task.summary || t('已完成，没有返回文本', 'Done with no text')
    }

    function DispatchDock({ sessionId, ctx }) {
      const { zh, t } = useText(ctx)
      const data = useSessionDispatch(sessionId)
      if (!sessionId || !data || !Array.isArray(data.tasks) || data.tasks.length === 0) return null
      const counts = data.counts || {}
      const active = data.tasks.filter(task => task.status === 'running' || task.status === 'queued')
      const finished = data.tasks.filter(task => task.status !== 'running' && task.status !== 'queued')
      const rows = [...active, ...finished].slice(0, 4)
      const more = data.tasks.length - rows.length
      const parts = []
      if (counts.running > 0) parts.push(t(`${counts.running} 运行中`, `${counts.running} running`))
      if (counts.queued > 0) parts.push(t(`${counts.queued} 排队`, `${counts.queued} queued`))
      if (counts.succeeded > 0) parts.push(t(`已完成 ${counts.succeeded}`, `${counts.succeeded} done`))
      if (counts.failed > 0) parts.push(t(`失败 ${counts.failed}`, `${counts.failed} failed`))
      if (counts.cancelled > 0) parts.push(t(`已取消 ${counts.cancelled}`, `${counts.cancelled} cancelled`))
      const openTasks = () => {
        requestHubTab('tasks')
        try { ctx.sidebarRight.openTab(TAB_KIND) } catch { /* no foreground session yet */ }
      }
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'ah-dock', role: 'region', 'aria-label': t('当前对话派发情况', 'Dispatch status for this conversation'), 'data-dispatch-dock': '' },
          h('div', { className: 'ah-dock-head' },
            h('span', { className: 'ah-dock-title' }, h(HubGlyph, { size: 13 }), h('span', null, t('当前对话派发', 'Dispatched in this chat')), h('span', { className: 'ah-dock-summary' }, parts.join(' · '))),
            h('button', { className: 'ah-dock-open', type: 'button', onClick: openTasks }, t('打开任务页', 'Open tasks'))),
          h('div', { className: 'ah-dock-list' }, ...rows.map(task => {
            const info = taskStatusInfo(task.status, t)
            const meta = [task.agentName || task.agentId]
            if (task.mode === 'workspace-write') meta.push(t('可写', 'write'))
            if (task.planKey) meta.push(t(`计划 ${task.planKey}`, `plan ${task.planKey}`))
            if (task.status === 'running' && task.startedAt) meta.push(t(`已用 ${fmtDuration(Date.now() - task.startedAt, true)}`, `${fmtDuration(Date.now() - task.startedAt, false)} elapsed`))
            else if (task.endedAt) meta.push(fmtClock(task.endedAt, zh))
            else meta.push(fmtAge(task.createdAt, zh))
            return h('div', { className: 'ah-dock-row', key: task.id, 'data-task-status': task.status },
              h('span', { className: `ah-status ${info.tone}` }, info.label),
              h('div', { className: 'ah-dock-main' },
                h('div', { className: 'ah-dock-rowtop' },
                  h('span', { className: 'ah-dock-tasktitle' }, clip(task.title, 60)),
                  h('span', { className: 'ah-dock-meta' }, meta.filter(Boolean).join(' · '))),
                h('div', { className: 'ah-dock-sub' }, clip(dockTaskSub(task, t), 150))))
          })),
          more > 0 ? h('div', { className: 'ah-dock-foot' }, t(`还有 ${more} 个任务，点击「打开任务页」查看全部`, `${more} more — open the tasks page`)) : null))
    }

    function AgentHubPanel(props) {
      const ctx = props.ctx
      const sessionId = props.sessionId
      const { zh, t } = useText(ctx)
      const snap = useSnapshot(sessionId)
      const [tab, setTabRaw] = React.useState('overview')
      const setTab = React.useCallback(next => { pendingTab = null; setTabRaw(next) }, [])
      React.useEffect(() => {
        const listener = next => { pendingTab = null; setTabRaw(next) }
        tabListeners.add(listener)
        return () => { tabListeners.delete(listener) }
      }, [])
      const [busy, setBusy] = React.useState('')
      const [actionError, setActionError] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [routing, setRouting] = React.useState(null)
      const [selectedAgentId, setSelectedAgentId] = React.useState('')
      const [draft, setDraft] = React.useState({ prompt: '', title: '', taskType: 'auto', priority: 'balanced', mode: 'read-only', cwd: '', queue: true, fallback: true, isolate: 'auto' })
      const routeVersionRef = React.useRef(0)

      React.useEffect(() => {
        const requested = pendingTab
        pendingTab = null
        setTabRaw(requested || 'overview'); setBusy(''); setActionError(null); setNotice(null); setRouting(null); setSelectedAgentId('')
        setDraft({ prompt: '', title: '', taskType: 'auto', priority: 'balanced', mode: 'read-only', cwd: '', queue: true, fallback: true, isolate: 'auto' })
      }, [sessionId])

      React.useEffect(() => {
        if (!snap.data?.defaultCwd) return
        setDraft(previous => previous.cwd ? previous : { ...previous, cwd: snap.data.defaultCwd })
      }, [snap.data?.defaultCwd])

      React.useEffect(() => {
        // A recommendation belongs to the exact task text and strategy shown
        // when it was produced. Editing the request invalidates it rather
        // than leaving a stale "top pick" next to a different task. The
        // version bump also causes an in-flight response to be ignored.
        routeVersionRef.current += 1
        setRouting(null)
      }, [draft.prompt, draft.taskType, draft.priority])

      React.useEffect(() => {
        if (!notice) return undefined
        const timer = setTimeout(() => setNotice(null), 9000)
        return () => clearTimeout(timer)
      }, [notice])

      const perform = React.useCallback(async (action, payload, successNotice) => {
        setBusy(action); setActionError(null)
        try {
          const result = await postAction(sessionId, action, payload)
          if (result.snapshot) snap.setData(result.snapshot)
          setNotice(typeof successNotice === 'function' ? successNotice(result) : successNotice || null)
          return result
        } catch (error) {
          setActionError(String(error.message ?? error))
          setNotice(null)
          return null
        } finally { setBusy('') }
      }, [sessionId, snap.setData])

      const refresh = async () => { await perform('refresh', {}, () => t('状态已刷新。', 'Status refreshed.')) }
      const error = actionError || snap.error
      const data = snap.data
      const summaryText = data ? t(`${data.summary.availableAgents} / ${data.summary.totalAgents} 可接单 · ${data.summary.runningTasks} 个运行中`, `${data.summary.availableAgents}/${data.summary.totalAgents} available · ${data.summary.runningTasks} running`) + (data.alerts?.length ? t(` · ${data.alerts.length} 项额度提醒`, ` · ${data.alerts.length} alert(s)`) : '') : t('正在连接本机 Agent…', 'Connecting to local agents…')
      const tabDefs = [
        ['overview', t('总览', 'Overview'), null],
        ['tasks', t('任务', 'Tasks'), data?.summary?.runningTasks || null],
        ['agents', t('Agent 管理', 'Agents'), data?.summary?.newAgents || null],
        ['usage', t('用量', 'Usage'), null],
        ['benefits', t('福利', 'Perks'), data?.summary?.benefitsClaimed || null],
        ['settings', t('设置', 'Settings'), null],
      ]
      let body = null
      if (!sessionId) body = h('div', { className: 'ah-empty' }, t('这个面板需要一个会话。', 'This panel needs a session.'))
      else if (!data && snap.loading) body = h('div', { className: 'ah-loader' }, t('正在读取本机 Agent…', 'Reading local agents…'))
      else if (!data) body = h('div', { className: 'ah-empty' }, error || t('暂时无法读取状态。', 'Could not read status yet.'))
      else if (tab === 'overview') body = h(OverviewTab, { data, zh, t, setTab, setSelectedAgentId, perform, setNotice })
      else if (tab === 'tasks') body = h(TasksTab, { data, draft, setDraft, selectedAgentId, setSelectedAgentId, zh, t, perform, busy, routing, setRouting, setError: setActionError, setNotice, routeVersionRef })
      else if (tab === 'agents') body = h(AgentManagerTab, { data, zh, t, perform, busy, setTab })
      else if (tab === 'usage') body = h(UsageTab, { data, zh, t, perform, busy })
      else if (tab === 'benefits') body = h(BenefitsTab, { data, zh, t, perform, busy, setTab })
      else body = h(SettingsTab, { data, zh, t, perform })

      return h('div', { className: 'ah-root', 'data-agent-hub': 'root' },
        h('style', null, CSS),
        h('header', { className: 'ah-head' },
          h('div', null,
            h('div', { className: 'ah-eyebrow' }, h(HubGlyph, { size: 13 }), h('span', null, t('多 Agent 调度台', 'MULTI-AGENT HUB'))),
            h('h2', null, 'Agent Hub'),
            h('div', { className: 'ah-head-sub' }, summaryText)),
          h('button', { className: 'ah-iconbtn', type: 'button', title: t('刷新状态', 'Refresh status'), 'aria-label': t('刷新状态', 'Refresh status'), disabled: busy === 'refresh' || !data, onClick: refresh }, '↻')),
        h('div', { className: 'ah-tabs', role: 'tablist', 'aria-label': t('Agent Hub 导航', 'Agent Hub navigation') },
          ...tabDefs.map(([id, label, count], index) => h('button', {
            key: id, id: `ah-tab-${id}`, type: 'button', role: 'tab', className: 'ah-tab', 'aria-selected': tab === id,
            'aria-controls': 'ah-tabpanel', tabIndex: tab === id ? 0 : -1,
            onKeyDown: event => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
              event.preventDefault()
              const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabDefs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabDefs.length) % tabDefs.length
              const nextId = tabDefs[nextIndex][0]
              setTab(nextId)
              const nextTab = typeof document !== 'undefined' ? document.getElementById(`ah-tab-${nextId}`) : null
              if (nextTab && typeof nextTab.focus === 'function') nextTab.focus()
            },
            onClick: () => setTab(id),
          }, label, count ? h('span', { className: 'ah-tab-count' }, String(count)) : null))),
        h('div', { className: 'ah-scroll', id: 'ah-tabpanel', role: 'tabpanel', 'aria-labelledby': `ah-tab-${tab}` },
          (error || notice) ? h('div', { className: 'ah-banners' },
            error ? h('div', { className: 'ah-banner error', role: 'alert' }, h('span', null, error), h('button', { className: 'ah-banner-close', type: 'button', 'aria-label': t('关闭错误', 'Dismiss error'), onClick: () => { setActionError(null) } }, '×')) : null,
            notice ? h('div', { className: 'ah-banner ok', role: 'status' }, h('span', null, notice), h('button', { className: 'ah-banner-close', type: 'button', 'aria-label': t('关闭提示', 'Dismiss notice'), onClick: () => setNotice(null) }, '×')) : null) : null,
          body),
      )
    }

    function AgentHubHeaderButton({ ctx }) {
      const { t } = useText(ctx)
      const open = () => {
        try { ctx.sidebarRight.openTab(TAB_KIND) } catch { /* no foreground session yet */ }
      }
      return h(React.Fragment, null,
        h('style', null, CSS),
        h('button', { className: 'ah-headbtn', type: 'button', title: t('打开 Agent Hub', 'Open Agent Hub'), 'aria-label': t('打开 Agent Hub', 'Open Agent Hub'), onClick: open },
          h(HubGlyph, { size: 15 }), h('span', null, 'Agent Hub')))
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: TAB_ID, kind: TAB_KIND, priority: 'extension',
          title: () => 'Agent Hub',
          guide: [{ id: 'overview', order: 35, title: () => 'Agent Hub', description: () => isZhNow(ctx) ? '额度、任务与福利' : 'Quota, tasks and perks', icon: HubGlyph }],
        }), 'agent-hub: tab type')
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: TAB_ID }, props => h(AgentHubPanel, { ...props, ctx }),
        )), 'agent-hub: panel')
        ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register(
          { name: 'conversation.session.header.utilities', id: 'agent-hub', order: 18, label: 'Agent Hub' }, props => h(AgentHubHeaderButton, { ...props, ctx }),
        )), 'agent-hub: header entry')
        ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register(
          { name: 'conversation.input.dock', id: 'agent-hub-dispatch', order: 10 }, props => h(DispatchDock, { ...props, ctx }),
        )), 'agent-hub: conversation dock')
      },
    }
  },
})
