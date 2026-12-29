import { useInsertionEffect } from "react";

/** Styles for the drawn scenes. They load with the first tutorial, not with the app. */
const SCENE_CSS = `
.sc-stage{position:relative;height:var(--sc-h);overflow:hidden;border-radius:10px 10px 0 0;background:#dfe8e4;color:#253338;font-size:12px;line-height:1.45;text-align:left;user-select:none}
.sc-world{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;container:scene/inline-size}
.sc-animate .sc-world{transition:transform .9s cubic-bezier(.45,.05,.25,1)}
.sc-enter{position:absolute;inset:0}
.sc-moving .sc-enter{animation:sc-enter .5s ease-out both}
@keyframes sc-enter{from{opacity:0;transform:scale(.985)}}
.sc-stage svg{display:block;flex:none}
.sc-col{display:flex;flex-direction:column}
.sc-row{display:flex;align-items:center;gap:8px;min-width:0}
.sc-grow{flex:1;min-width:0}
.sc-muted{color:#68777b}
.sc-strong{font-weight:650}
.sc-clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.sc-win{position:absolute;display:flex;flex-direction:column;overflow:hidden;background:#fff;border-radius:9px;box-shadow:0 1px 2px #1d2b2f33,0 14px 34px #1d2b2f2e}
.sc-app{inset:14px}
.sc-tabs{display:flex;align-items:flex-end;height:28px;padding:0 10px;background:#cdd8d4;flex:none}
.sc-tab{display:flex;align-items:center;gap:6px;height:22px;padding:0 14px 0 10px;border-radius:7px 7px 0 0;background:#f5f6f4;font-size:11px;font-weight:600}
.sc-tab svg{color:#087f80}
.sc-body{position:relative;display:flex;flex:1;min-height:0;background:#f5f6f4}
.sc-rail{position:relative;display:flex;flex-direction:column;gap:2px;width:186px;flex:none;padding:14px 10px 0;background:#202d31;color:#c4cfcd}
.sc-brand{display:flex;align-items:center;gap:8px;padding:0 7px;color:#f5faf7;font-size:20px;font-weight:650;letter-spacing:-.6px}
.sc-brand svg,.sc-brand i{color:#65c2b3;font-style:normal}
.sc-railcaption{padding:5px 7px 9px;color:#91a29f;font-size:9px;letter-spacing:1.3px}
.sc-nav{position:relative;display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:5px;min-width:0}
.sc-nav.on{background:#304b4c;color:#a3e4d5;box-shadow:inset 2px 0 #6ac6b6}
.sc-nav .sc-dot{margin-left:auto}
.sc-dot{width:6px;height:6px;border-radius:50%;background:#8ce1cd;flex:none}
.sc-raillabel{display:flex;align-items:center;justify-content:space-between;padding:8px 8px 2px;color:#91a29f;font-size:9.5px;letter-spacing:1px}
.sc-raillabel.project{margin-top:7px;border-top:1px solid #35464a}
.sc-tree{gap:5px;padding-block:3.5px}
.sc-tree i{position:absolute;top:-1px;bottom:-1px;width:1px;background:#3b4d50}
.sc-tree .gap{width:10px;flex:none}
.sc-tree small{color:#91a29f;font-size:10px}
.sc-railfoot{display:flex;flex:1;flex-flow:column wrap;justify-content:flex-end;min-height:0;margin-top:4px;overflow:hidden}
.sc-railfoot>*{width:100%}
.sc-local{display:flex;align-items:center;gap:9px;margin-top:5px;padding:7px 8px 10px;border-top:1px solid #35464a;color:#91a29f;font-size:10.5px;line-height:1.4}
.sc-local b{color:#d5dfdc;font-weight:600}
.sc-where{display:flex;align-items:center;align-self:flex-end;gap:6px;margin:-8px 0 -9px;color:#68777b;font-size:10px}
.sc-where i{width:4px;height:4px;border-radius:50%;background:#3f9a7c}
.sc-page{position:relative;flex:1;min-width:0;overflow:hidden}
.sc-scroll{position:relative;display:flex;flex-direction:column;gap:12px;padding:16px 18px 20px}
.sc-animate .sc-scroll{transition:transform .5s ease}
.sc-eyebrow{color:#637468;font-size:10px;font-weight:700;letter-spacing:1.2px}
.sc-title{position:relative;font-size:25px;font-weight:650;letter-spacing:-.9px;line-height:1.25}
.sc-title i{color:#087f80;font-style:normal}
.sc-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px}
.sc-actions{display:flex;flex-wrap:wrap;gap:7px}
.sc-context{display:flex;justify-content:space-between;gap:8px;color:#68777b;font-size:11px}
.sc-context b{color:#253338}
.sc-context>b{color:#5b6d70}
.sc-strip{position:relative;display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 10px;padding:7px 0;border:solid #dfe5e2;border-width:1px 0;color:#68777b;font-size:11px}
.sc-strip b{color:#445b57}

.sc-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:6px 11px;border:1px solid #d6dfd9;border-radius:6px;background:#fff;color:#445b57;font-weight:600;white-space:nowrap}
.sc-btn.primary{border-color:#087f80;background:#087f80;color:#fff}
.sc-btn.link{padding:2px 0;border-color:transparent;background:none;color:#087f80}
.sc-pad>.sc-btn.link{align-self:flex-start}
.sc-fold{border:solid transparent;border-width:3.5px 0 3.5px 6px;border-left-color:currentColor}
.sc-fold.open{transform:rotate(90deg)}
.sc-btn[data-t=more-detail]{color:#5b6d70}
.sc-btn.off{opacity:.45}
.sc-btn.wide{display:flex}
.sc-panel{position:relative;border:1px solid #dfe5e2;border-radius:8px;background:#fff}
.sc-panelhead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:9px 12px;border-bottom:1px solid #edf0ec;font-weight:650;font-size:13px}
.sc-pad{display:flex;flex-direction:column;gap:9px;padding:11px 12px}
.sc-empty{padding:26px 18px;border-color:#e3ead9;background:#fbfdf6;text-align:center}
.sc-empty .sc-strong{font-size:15px}
.sc-banner{position:relative;display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #d9e6d4;border-radius:8px;background:#eff6ec}
.sc-banner>i{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#d5ebcd;color:#4c8a4a;flex:none}
.sc-msg{position:relative;display:flex;align-items:flex-start;gap:8px;padding:9px 11px;border:1px solid #cfe3d8;border-radius:7px;background:#e8f4ee;color:#2f5146}
.sc-moving .sc-msg{animation:sc-drop .35s ease both}
@keyframes sc-drop{from{transform:translateY(-10px);opacity:0}}
.sc-msg.info{border-color:#cfdedd;background:#e9f1f0}
.sc-msg>svg{margin-top:2px}
.sc-msg .sc-btn{margin:-3px 0 -3px 4px;vertical-align:top}
.sc-field{position:relative;display:flex;flex-direction:column;gap:4px;font-weight:600}
.sc-input{position:relative;display:flex;align-items:center;min-height:31px;padding:5px 9px;border:1px solid #d2ddd3;border-radius:5px;background:#fff;color:#314739;font-weight:400;overflow-wrap:anywhere}
.sc-input.on{border-color:#229894;box-shadow:0 0 0 1px #229894}
.sc-input .ph{color:#8b988f}
.sc-input.on::after{content:"";width:1px;height:15px;margin-left:1px;background:#253338}
.sc-moving .sc-input.on::after{animation:sc-blink 1s steps(2) 6}
@keyframes sc-blink{50%{opacity:0}}
.sc-required{color:#b0691f}
.sc-help{color:#68777b;font-weight:400;font-size:11px}
.sc-badge{display:inline-block;padding:1px 6px;border-radius:4px;background:#e9efec;color:#4c625c;font-size:11px;font-weight:600;white-space:nowrap}
.sc-badge.Added{background:#e9f3e9;color:#4b6f33}
.sc-badge.Modified,.sc-badge.warn{background:#f5edd9;color:#6b5a2c}
.sc-badge.Deleted{background:#fae9e3;color:#a14f3a}
.sc-file{position:relative;display:flex;align-items:center;gap:9px;padding:8px 12px;border-bottom:1px solid #edf0ec}
.sc-file:last-child{border-bottom:0}
.sc-moving .sc-file{animation:sc-in .35s ease both}
@keyframes sc-in{from{opacity:0;transform:translateX(-8px)}}

.sc-appfile{color:#68777b}
.sc-more{color:#087f80;letter-spacing:1px}
.sc-under{flex-wrap:wrap;gap:2px 8px;padding-left:23px}
.sc-center{text-align:center}
.sc-rule{padding-top:9px;border-top:1px solid #edf0ec}
.sc-filter{margin-top:5px;color:#4c625c;font-size:11px}
.sc-filter .sc-input{width:150px;min-height:24px;padding:2px 8px}
.sc-lanekeys{display:flex;flex-wrap:wrap;gap:6px;padding:7px 10px;border-bottom:1px solid #edf0ec;background:#fafcf8}
.sc-lanekeys span{display:flex;align-items:center;gap:4px;padding:2px 8px;border:1px solid;border-radius:20px;background:#fff;font-size:10.5px}
.sc-split{display:flex;align-items:flex-start;gap:12px}
.sc-save{width:210px;flex:none}
.sc-big{font-size:15px}
.sc-welcome{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sc-path{display:flex;flex-direction:column;align-items:flex-start;gap:9px;padding:16px 18px;border-top:3px solid #087f80;border-radius:10px}
.sc-path .sc-row{gap:9px}
.sc-path i{display:flex;padding:6px;border-radius:7px;background:#e8f3ef;color:#087f80}
.sc-path .sc-row small{font-size:9.5px;font-weight:600;letter-spacing:1px;color:#5d716d}
.sc-path>.sc-strong{font-size:17px;line-height:1.25;letter-spacing:-.4px}
.sc-path .sc-btn{margin-top:auto;padding:8px 12px}
.sc-path.sc-dark{border-color:#32665c;border-top-color:#64bea9;background:linear-gradient(135deg,#173e3e,#24584f);color:#d0e4d9}
.sc-dark i{background:#ffffff18;color:#a5e0cb}
.sc-dark .sc-row small{color:#b8ddce}
.sc-dark>small{font-size:10.5px;color:#b5d1c4}
.sc-dark .sc-strong{color:#f2fbf6}
.sc-dark .sc-btn{border-color:#b9ead5;background:#b9ead5;color:#153e35}
.sc-list{position:relative;gap:3px}
.sc-list>span{position:relative;padding-left:16px}
.sc-list>span:before{content:"";position:absolute;left:4px;top:.65em;width:4px;height:4px;border-radius:50%;background:currentColor}

.sc-veil{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:12px;background:#19333b70;backdrop-filter:blur(2.5px)}
.sc-dialog{position:relative;display:flex;flex-direction:column;width:min(390px,100%);max-height:100%;border:1px solid #d9e3d4;border-radius:10px;background:#fff;color:#344b3b;box-shadow:0 18px 50px #122d303d;overflow:hidden}
.sc-moving .sc-dialog{animation:sc-pop .28s ease both}
@keyframes sc-pop{from{transform:translateY(12px) scale(.97);opacity:0}}
.sc-dialoghead{display:flex;align-items:center;justify-content:space-between;padding:13px 16px 6px;font-size:16px;font-weight:650;flex:none}
.sc-dialogbody{position:relative;flex:1;min-height:0;overflow:hidden}
.sc-dialogbody .sc-scroll{gap:9px;padding:3px 16px 12px}
.sc-pick{position:relative;display:flex;align-items:center;gap:7px;padding:2px 0}
.sc-pick i{display:grid;place-items:center;width:14px;height:14px;border:1.5px solid #8ba39a;border-radius:3px;background:#fff;color:#fff;flex:none}
.sc-pick i.on{border-color:#087f80;background:#087f80}
.sc-pick i.radio{border-radius:50%}
.sc-pick i.radio.on{background:#fff;box-shadow:inset 0 0 0 2.5px #fff,inset 0 0 0 9px #087f80}
.sc-both{position:relative;padding:5px 9px;border:1px solid #dfe5e2;border-radius:6px}
.sc-ends{display:flex;align-items:flex-end;gap:8px}
.sc-ends>.sc-field{flex:1;min-width:0}
.sc-ends .sc-input{justify-content:space-between;gap:6px;font-size:11.5px}
.sc-ends .sc-input.on::after{content:none}
.sc-options{position:absolute;left:0;top:calc(100% + 3px);z-index:3;display:flex;flex-direction:column;min-width:100%;padding:3px;border:1px solid #9fb2ab;border-radius:5px;background:#fff;box-shadow:0 10px 26px #122d3029;font-weight:400;white-space:nowrap}
.sc-options span{position:relative;padding:3px 7px;border-radius:3px}
.sc-options .on{background:#e8f4ee}
.sc-pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sc-pair>span{display:flex;flex-direction:column;gap:1px;padding:5px 9px;border-radius:6px;background:#f5f8f6}
.sc-dialogfoot{display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid #e4eae3;flex:none}
.sc-steps{display:flex;flex-direction:column;gap:3px;margin:0;padding-left:17px;list-style:decimal}

.sc-os{right:24px;bottom:22px;width:min(540px,calc(100% - 28px));height:min(292px,calc(100% - 24px));border:1px solid #b9c2cc;border-radius:8px;background:#fff;color:#1b1f24;box-shadow:0 2px 5px #1d2b2f33,0 22px 50px #1d2b2f4d}
.sc-moving .sc-os{animation:sc-pop .32s ease both}
.sc-ostitle{display:flex;align-items:center;gap:7px;height:30px;padding:0 0 0 10px;background:#eef1f5;font-size:11.5px;flex:none}
.sc-osctl{display:flex;margin-left:auto;color:#4b5563}
.sc-osctl span{display:grid;place-items:center;width:30px;height:30px;font-size:12px}
.sc-osbar{display:flex;align-items:center;gap:8px;padding:6px 10px;border-bottom:1px solid #e3e7ec;flex:none}
.sc-osaddr{position:relative;flex:1;min-width:0;display:flex;align-items:center;gap:6px;min-height:25px;padding:3px 8px;overflow-wrap:anywhere;border:1px solid #d5dbe2;border-radius:4px;background:#fff;font-size:11.5px}
.sc-osaddr.on{border-bottom:2px solid #0067c0}
.sc-osbtn{position:relative;display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:4px;font-size:11.5px;white-space:nowrap}
.sc-osbtn.box{border:1px solid #cfd5dc;background:#fdfdfd;min-width:78px;justify-content:center}
.sc-osbtn.main{border-color:#0067c0;background:#0067c0;color:#fff}
.sc-oslist{position:relative;flex:1;min-height:0;overflow:hidden;padding:6px}
.sc-osfile{position:relative;display:flex;align-items:center;gap:9px;padding:4px 8px;border:1px solid transparent;border-radius:4px}
.sc-osfile.on{border-color:#99c9ef;background:#e2f0fb}
.sc-moving .sc-osfile{animation:sc-in .3s ease both}
.sc-osfile .edit{padding:0 4px;border:1px solid #0067c0;background:#fff;min-width:90px;min-height:19px}
.sc-osfoot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:8px 10px;border-top:1px solid #e3e7ec;background:#f7f8fa;flex:none}
.sc-menu{position:absolute;left:118px;top:12px;z-index:3;display:flex;flex-direction:column;min-width:176px;padding:4px;border:1px solid #cfd5dc;border-radius:7px;background:#fbfcfd;box-shadow:0 8px 22px #1d2b2f40}
.sc-moving .sc-menu{animation:sc-pop .18s ease both}
.sc-menu span{position:relative;display:flex;justify-content:space-between;gap:16px;padding:4px 9px;border-radius:4px;white-space:nowrap}
.sc-menu .on{background:#e8edf2}
.sc-folder{position:relative;width:18px;height:14px;border-radius:2px;background:#e8b949;flex:none}
.sc-folder::before{content:"";position:absolute;left:0;top:-3px;width:8px;height:5px;border-radius:2px 2px 0 0;background:#d29c25}
.sc-doc{display:grid;place-items:center;width:18px;height:20px;border:1px solid #b9c4cc;border-radius:2px;background:#fff;color:#3f6173;font-size:6.5px;font-weight:700;letter-spacing:-.2px;flex:none}

.sc-ring{position:absolute;z-index:5;left:0;top:0;border:2px solid #e2751d;border-radius:8px;box-shadow:0 0 0 4px #e2751d2e;pointer-events:none}
.sc-pointer{position:absolute;z-index:6;left:0;top:0;pointer-events:none;filter:drop-shadow(0 2px 2px #0005)}
.sc-playing .sc-pointer{transition:transform .7s cubic-bezier(.35,.05,.2,1),opacity .2s}
.sc-ripple{position:absolute;left:-20px;top:-20px;width:44px;height:44px;border:3px solid #e2751d;border-radius:50%;background:#e2751d55;box-shadow:0 0 0 2px #fff,inset 0 0 0 1.5px #fff;opacity:0}
.sc-act .sc-ripple{animation:sc-ripple .5s ease-out both}
.sc-act.right .sc-ripple{border-style:dashed}
@keyframes sc-ripple{from{transform:scale(.2);opacity:1}60%{transform:scale(.95);opacity:1}to{transform:scale(1.05);opacity:0}}
.sc-act .sc-cursor{animation:sc-press .3s ease both}
@keyframes sc-press{40%{transform:scale(.82)}}
.sc-keys{position:absolute;left:20px;top:22px;padding:3px 8px;border:1px solid #1d2b2f;border-bottom-width:3px;border-radius:6px;background:#fff;color:#1d2b2f;font-size:11.5px;font-weight:700;white-space:nowrap}
.sc-keys.flip{left:auto;right:6px}

.sc-hasmenu{position:relative;align-self:center}
.sc-appmenu{position:absolute;right:0;top:calc(100% + 5px);z-index:3;padding:8px 12px;border:1px solid #d9e3d4;border-radius:8px;background:#fff;box-shadow:0 10px 26px #122d3029;white-space:nowrap}
.sc-moving .sc-appmenu{animation:sc-pop .18s ease both}
.sc-listrow{display:flex;align-items:center;gap:10px;padding:12px 14px}
.sc-linked{position:relative;display:flex;flex-direction:column;gap:3px;padding:8px 12px 10px;border-top:1px solid #dfe4e8;background:#fbfcfd}
.sc-linked>span{position:relative;display:flex;align-items:center;gap:8px;padding:2px 5px;border-radius:4px}
.sc-linked .sc-clip{width:76px;flex:none}
.sc-linked i{flex:1!important;font-style:normal;color:#39745a}
.sc-linked .old{background:#fdf1dc}
.sc-linked .old i{color:#93590f}
.sc-editor{left:24px;right:auto;width:min(440px,calc(100% - 28px));height:min(330px,calc(100% - 40px))}
.sc-tools{display:flex;gap:8px;padding:7px 12px;border-bottom:1px solid #e3e7ec;background:#f7f8fa;flex:none}
.sc-tools i{width:15px;height:15px;border:1.5px solid #93a1ad;border-radius:3px}
.sc-tools i:nth-child(2n){border-radius:50%}
.sc-ostitle .sc-muted{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sc-canvas{position:relative;display:grid;place-items:center;flex:1;min-height:0;background:#fff radial-gradient(#cfd8de 1px,transparent 1px) 0 0/16px 16px}
.sc-lamp .base,.sc-lamp .stand{fill:#37545c}
.sc-lamp .shade{fill:#e0a53a;stroke:#b57f1c}
.sc-lamp .shade.light{fill:#f7dc9b}
.sc-animate .sc-lamp *{transition:x .6s ease,y .6s ease,width .6s ease,height .6s ease,transform .6s ease,fill .6s ease}

.sc-idea{position:absolute;inset:14px;display:flex;align-items:center;gap:26px;padding:0 14px}
.sc-idea .sc-panel{box-shadow:0 8px 22px #1d2b2f1f}
.sc-main{width:216px;flex:none}
.sc-main .sc-file{padding:5px 12px}
.sc-main .picture{display:grid;place-items:center;padding:12px 0 4px}
.sc-shelf{position:relative;display:flex;flex:1;flex-wrap:wrap;align-content:flex-start;min-width:0;min-height:272px;align-items:flex-start;justify-content:center;gap:10px 18px;padding:12px 14px 16px;border:1px dashed #a9c2ba;border-radius:12px}
.sc-shelf>b{width:100%;color:#4a6466;font-size:13px}
.sc-card{position:relative;display:flex;flex-direction:column;align-items:center;width:140px;min-height:206px;text-align:center;perspective:640px}
.sc-card .face{display:grid;place-items:center;width:122px;height:140px;margin-bottom:12px;border:1px solid #bcd0c9;border-left:5px solid #087f80;border-radius:8px;background:#fff;box-shadow:12px 14px 20px #1d2b2f2b;transform:rotateY(-26deg)}
.sc-card .face svg{width:78px;height:120px}
.sc-card.case .face{border-left-color:#6d5bb5}
.sc-card.draft .face{border:1.5px dashed #6d5bb5;box-shadow:none;transform:none}
.sc-moving .sc-card{animation:sc-fly .7s cubic-bezier(.2,.7,.2,1) both}
.sc-lanes{position:absolute;inset:12px;display:grid;grid-template:repeat(2,minmax(0,1fr))/repeat(4,minmax(0,1fr));gap:12px 0}
.sc-lanes>*{min-width:0}
.sc-lane{position:relative;grid-area:1/1/2/-1;padding:7px 12px;border:1px dashed #a9c2ba;border-radius:12px;color:#4a6466}
.sc-lane.case{display:flex;align-items:flex-end;grid-area:2/1/3/-1;border-color:#b9b0dd}
.sc-lane b{margin-right:8px;font-size:13px}
.sc-lanes .sc-card{grid-row:1;justify-self:center;width:128px;min-height:0;margin-top:34px;align-self:start}
.sc-lanes .sc-card[data-t=v1]{grid-column:1}
.sc-lanes .sc-card[data-t=v2]{grid-column:2}
.sc-lanes .sc-card[data-t=v3]{grid-area:2/3}
.sc-lanes .sc-card[data-t=v4]{grid-column:4}
.sc-lanes .sc-card .face{width:84px;height:84px;margin-bottom:9px}
.sc-lanes .sc-card .face svg{width:50px;height:76px}
.sc-elbow{position:absolute;grid-area:1/2/3/4;inset:76px 25% calc(50% - 60px);border:solid #6d5bb5;border-width:2px 2px 0 0;border-radius:0 14px 0 0}
.sc-moving .sc-lane.case,.sc-moving .sc-elbow{animation:sc-in .35s ease both}
@keyframes sc-fly{from{transform:translate(-150px,30px) scale(.7);opacity:0}}

.sc-origin,.sc-caserow{display:flex;align-items:center;gap:10px}
.sc-origin{padding:8px 12px}
.sc-caserow{position:relative;flex-wrap:wrap;padding-top:8px;border-top:1px solid #edf0ec}
.sc-caserow>.sc-col{flex:1 1 150px}
.sc-links{display:flex;flex-direction:column;align-items:flex-start}
.sc-note{display:flex;flex-direction:column;gap:5px;padding:8px 9px;border:1px solid #dfe5e2;border-radius:6px;background:#f8faf8}
.sc-plain{font-weight:400;flex-wrap:wrap}
.sc-switch{display:flex;padding:3px;border:1px solid #d6dfd9;border-radius:7px;background:#e8eeea;color:#68777b}
.sc-switch>*{padding:3px 10px;font-weight:500}
.sc-switch b{border-radius:5px;background:#fff;color:#445b57}
.sc-graph{position:relative;display:flex;gap:8px;margin:8px 10px 8px 0}
.sc-version{position:relative;display:flex;flex-direction:column;justify-content:center;margin-bottom:4px;padding:0 8px;border:1px solid transparent;border-radius:6px;line-height:1.35}
.sc-version.on{border-color:#cfe5d9;background:#e8f4ee}
.sc-version .sc-row{font-family:ui-monospace,Consolas,monospace;font-size:10.5px}
.sc-moving .sc-version{animation:sc-in .35s ease both}
.sc-detail{width:236px;flex:none}
.sc-tabrow{display:flex;gap:10px;padding:0 12px;border-bottom:1px solid #e4eae3;color:#68777b;font-size:11px;white-space:nowrap}
.sc-tabrow span{position:relative;padding:4px 0 6px}
.sc-tabrow .on{color:#087f80;font-weight:650;box-shadow:inset 0 -2px #087f80}
.sc-foot{border-top:1px solid #edf0ec;background:#fafcfa}
.sc-foot .sc-btn{padding:5px 6px;font-size:11.5px}

@container scene (max-width:560px){
.sc-app{inset:8px}
.sc-rail{display:none}
.sc-where,.sc-filter,.sc-more,.sc-railfoot,.sc-railcaption{display:none}
.sc-world[data-focus=rail] .sc-rail{display:flex;width:100%;gap:1px;padding-top:9px}
.sc-rail .sc-nav{padding-block:4px}
.sc-rail .sc-tree{padding-block:2.5px}
.sc-world[data-focus=rail] .sc-page{display:none}
.sc-scroll{padding:12px 12px 16px}
.sc-os{right:8px;bottom:8px;width:calc(100% - 16px);height:min(300px,calc(100% - 16px))}
.sc-editor{left:8px}
.sc-appmenu{left:0;right:auto}
.sc-world[data-focus=os] .sc-app{opacity:.35}
.sc-world:not([data-focus=os]) .sc-os{display:none}
.sc-menu{left:64px}
.sc-veil{padding:6px}
.sc-ends{flex-wrap:wrap}
.sc-ends>.sc-field{flex:1 1 100%}
.sc-split{flex-direction:column;align-items:stretch}
.sc-save,.sc-detail{width:auto}
.sc-split>*{width:100%}
.sc-idea{inset:8px;flex-direction:column;justify-content:center;gap:14px;padding:0}
.sc-main{display:flex;flex-wrap:wrap;align-items:center;width:100%;max-width:310px}
.sc-main .sc-panelhead{width:100%}
.sc-main .picture{padding:4px 14px}
.sc-main .picture svg{width:42px;height:64px}
.sc-main .sc-files{flex:1}
.sc-main .sc-file{padding:3px 8px}
.sc-shelf{flex:none;width:100%;min-height:176px;max-width:310px;gap:2px 8px;padding:6px 8px 8px}
.sc-card{width:128px;min-height:134px}
.sc-card .face{width:84px;height:84px;margin-bottom:7px}
.sc-card .face svg{width:50px;height:76px}
.sc-lanes{inset:8px}
.sc-lanes .sc-card{width:auto;margin-top:30px}
.sc-lanes .sc-card .face{width:56px;height:60px;box-shadow:6px 8px 12px #1d2b2f2b}
.sc-lanes .sc-card .face svg{width:36px;height:55px}
.sc-lanes .sc-card .sc-muted{padding:0 4px;font-size:11px;line-height:1.3}
.sc-elbow{inset:60px 25% calc(50% - 50px)}
.sc-welcome{grid-template-columns:1fr}
.sc-path{gap:6px;padding:9px 13px 11px}
.sc-path>.sc-strong{font-size:15px}
.sc-path .sc-btn{padding:6px 11px}
.sc-path>small{display:none}
}
`;

let sheet: CSSStyleSheet | undefined;

/** Adds the scene styles once. A <style> element would need a policy that allows inline styles. */
export function useSceneStyles() {
  useInsertionEffect(() => {
    // jsdom, used by the tests, has no adopted stylesheets.
    if (sheet || !document.adoptedStyleSheets) return;
    sheet = new CSSStyleSheet();
    sheet.replaceSync(SCENE_CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, []);
}
