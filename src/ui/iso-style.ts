// The isometric site screen's stylesheet, built from theme.ts and injected
// once. Order 012 §3.
//
// Kept apart from style.ts on purpose: that sheet dresses the drawn game this
// demo stands in front of, and nothing here should inherit from it.
//
// Motion rule, as everywhere else in this UI: only opacity and transform are
// animated, so a stage change never makes the page lay itself out again.

import { theme } from './theme';

export function injectIsoStyles(): void {
  const node = document.createElement('style');
  node.textContent = sheet();
  document.head.append(node);
}

function sheet(): string {
  const { color: c, size: s, font: f, iso: i, easing } = theme;
  return `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%}
body{
  margin:0;background:${c.panel};color:${c.text};
  font-family:${f.stack};font-size:${f.body};
  -webkit-font-smoothing:antialiased;overflow:hidden;
}
#app{height:100%}
button{font:inherit;color:inherit}

.iso-app{
  display:flex;flex-direction:column;
  height:100%;height:100dvh;
}

/* The lot and the sky behind it. The picture sits on the floor of this band,
   so the sky is above the house rather than a gap under it. */
.iso-scene{
  flex:0 0 ${i.scenePercent}%;
  position:relative;overflow:hidden;
  background:linear-gradient(180deg,${i.skyTop},${i.skyMid} ${i.skyMidStop}%,${i.skyHorizon});
}

/* Every layer is this same box, so anything a later order draws on the lot -
   workers, plant, markers - lands on the lot the picture already shows.
   The top is held off the edge of the band: the picture sits on the floor of
   this box, so on a tall window it grows until it fills the height, and
   without that gap the ridge of the roof would touch the sky's top edge. */
.iso-layers{
  position:absolute;top:${i.topMarginPercent}%;left:0;right:0;bottom:0;
  margin:0 auto;max-width:${i.sceneMaxWidth}px;
}
.iso-layer{position:absolute;inset:0;pointer-events:none}

.iso-art{
  position:absolute;inset:0;width:100%;height:100%;
  object-fit:contain;object-position:bottom center;
  opacity:0;transition:opacity ${i.fadeMs}ms ${easing.inOut};
}
.iso-art.is-shown{opacity:1}

/* Where the approvals tray goes later. For now it carries the stage, how far
   along the build is, and the one button. */
.iso-panel{
  flex:1 1 auto;min-height:0;
  display:flex;
  background:${c.panel};border-top:${s.hairline}px solid ${c.border};
}
/* The same column as the picture above it, so a desktop window does not
   stretch one line of text and one button across the whole screen. */
.iso-panel-inner{
  flex:1 1 auto;min-width:0;
  display:flex;flex-direction:column;gap:${s.gap}px;
  width:100%;max-width:${i.sceneMaxWidth}px;margin:0 auto;
  padding:${s.padModal}px ${s.pad}px;
}

.iso-head{display:flex;align-items:baseline;gap:${s.gapSmall}px}
.iso-count{
  font-size:${f.body};color:${c.textDim};
  font-variant-numeric:tabular-nums;flex:0 0 auto;
}
.iso-name{font-size:${f.big};font-weight:600;color:${c.text}}

.iso-bar{
  background:${c.panelSunk};border:${s.hairline}px solid ${c.border};
  border-radius:${s.radiusPill}px;height:${i.barHeight}px;overflow:hidden;
}
.iso-bar-fill{
  background:${c.accent};height:100%;width:100%;
  transform-origin:left center;transform:scaleX(0);
  transition:transform ${i.barEaseMs}ms linear;
}

.iso-next{
  margin-top:auto;align-self:stretch;
  min-height:${i.buttonHeight}px;padding:0 ${i.buttonPadX}px;
  background:${c.accent};color:${c.accentText};
  border:${s.hairline}px solid ${c.accentDim};border-radius:${s.radius}px;
  font-weight:600;cursor:pointer;
  transition:transform ${theme.motion.pressMs}ms ${easing.out};
}
.iso-next:active{transform:scale(${i.buttonPressScale})}

@media (prefers-reduced-motion:reduce){
  .iso-art,.iso-bar-fill,.iso-next{transition-duration:0s}
}
`;
}
