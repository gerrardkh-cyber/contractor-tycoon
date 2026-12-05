// The site screen's stylesheet, built from theme.ts and injected once.
// Order 012 §3, and the approvals tray order 014 §3 put under it.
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
  const { color: c, size: s, font: f, iso: i, job: j, easing } = theme;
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
/* Order 014: the band takes whatever the panel below does not need, and
   never less than its floor. With an empty tray that is order 013's 60%
   exactly; with a full one the tray gets the room instead. The picture itself
   is untouched: same framing, same sky, same margin over the roof. */
.iso-scene{
  flex:1 1 auto;min-height:${i.sceneMinPercent}%;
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
  flex:0 0 auto;
  min-height:${i.panelMinPercent}%;max-height:${i.panelMaxPercent}%;
  display:flex;
  background:${c.panel};border-top:${s.hairline}px solid ${c.border};
}
/* The same column as the picture above it, so a desktop window does not
   stretch one line of text and one button across the whole screen. */
.iso-panel-inner{
  flex:1 1 auto;min-width:0;min-height:0;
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

.iso-start{
  margin-top:auto;align-self:stretch;
  min-height:${i.buttonHeight}px;padding:0 ${i.buttonPadX}px;
  background:${c.accent};color:${c.accentText};
  border:${s.hairline}px solid ${c.accentDim};border-radius:${s.radius}px;
  font-weight:600;cursor:pointer;
  transition:transform ${theme.motion.pressMs}ms ${easing.out};
}
.iso-start:active{transform:scale(${i.buttonPressScale})}

/* ------------------------------------------------------------------ */
/* Order 014 §3: the money, the tray, and the final account.          */
/* ------------------------------------------------------------------ */

/* Three figures across the top: what is in hand, what has arrived, and what
   the client is sitting on. The third is the one the game is about. */
.job-money{
  display:grid;grid-template-columns:repeat(3,1fr);gap:${s.gapSmall}px;
  padding-bottom:${s.gapSmall}px;border-bottom:${s.hairline}px solid ${c.border};
}
.job-figure{display:flex;flex-direction:column;gap:${j.figureGap}px;min-width:0}
.job-figure-label{
  font-size:${j.figureLabelSize};color:${c.textDim};
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.job-figure-value{
  font-size:${j.figureValueSize};font-weight:600;color:${c.text};
  font-variant-numeric:tabular-nums;
}
.job-figure-value.is-good{color:${c.good}}
.job-figure-value.is-warn{color:${c.warn}}

.job-trust{margin-left:auto;display:flex;align-items:baseline;gap:${s.gapTiny}px;flex:0 0 auto}
.job-trust-label{font-size:${f.tiny};color:${c.textFaint}}
.job-trust-value{font-size:${f.small};color:${c.textDim};font-variant-numeric:tabular-nums}

/* The closeout clock. It turns when there is little of it left. */
.job-deadline{
  margin:0;font-size:${f.small};color:${c.textDim};
  font-variant-numeric:tabular-nums;
}
.job-deadline.is-urgent{color:${c.bad};font-weight:600}

/* Said once, the first time a card ever lands. Order 014 §3-5. */
.job-hint{
  margin:0;padding:${j.hintPadY}px ${j.hintPadX}px;
  background:${c.blueprintPaper};border-left:${s.accentBar}px solid ${c.blueprint};
  border-radius:${s.radiusSmall}px;
  font-size:${f.small};color:${c.text};
}

.job-section-title{
  margin:0;font-size:${j.sectionTitleSize};font-weight:600;
  letter-spacing:.04em;text-transform:uppercase;color:${c.textFaint};
}

/* The offer, before a spade goes in the ground. */
.job-offer{display:flex;flex-direction:column;gap:${s.gapSmall}px;flex:1 1 auto;min-height:0}
.job-offer-tag{
  align-self:flex-start;
  padding:${s.tagPadY}px ${s.tagPadX}px;border-radius:${s.radiusPill}px;
  background:${c.blueprintDim};color:${c.text};font-size:${f.tiny};font-weight:600;
}
.job-offer-house{margin:0;font-size:${f.big};font-weight:600;color:${c.text}}
.job-offer-money{display:flex;align-items:baseline;gap:${s.gapSmall}px}
.job-offer-contract{
  font-size:${f.huge};font-weight:600;color:${c.accent};
  font-variant-numeric:tabular-nums;line-height:1.1;
}
.job-offer-terms{margin:0;font-size:${f.small};color:${c.textDim};max-width:${s.siteMinWidth}px}

/* The tray itself. It takes what the panel has left and scrolls inside it. */
.job-tray{display:flex;flex-direction:column;gap:${s.gapSmall}px;flex:1 1 auto;min-height:0}
.job-cards{
  display:flex;flex-direction:column;gap:${j.cardGap}px;
  flex:1 1 auto;min-height:0;overflow-y:auto;
  -webkit-overflow-scrolling:touch;
}
/* An empty tray takes no room, so its one line sits under the heading rather
   than at the foot of the panel. */
.job-cards:empty{flex:0 0 auto}
.job-empty{margin:0;font-size:${f.small};color:${c.textFaint}}

.job-card{
  position:relative;overflow:hidden;
  padding:${j.cardPadY}px ${j.cardPadX}px;
  background:${c.panelRaised};
  border:${s.hairline}px solid ${c.border};
  border-left:${j.cardAccentWidth}px solid ${c.warn};
  border-radius:${j.cardRadius}px;
  display:flex;flex-direction:column;gap:${s.gapSmall}px;
  flex:0 0 auto;
  transition:opacity ${j.cardOutMs}ms ${easing.out},transform ${j.cardOutMs}ms ${easing.out};
}
.job-card.is-gone{opacity:0;transform:translateX(${j.cardOutShift}px)}

/* The wording is the biggest thing on the card, because it is the only
   evidence the player gets. Order 014 §3-3. */
.job-card-text{margin:0;font-size:${j.cardTextSize};line-height:1.35;color:${c.text}}
.job-card-meta{
  display:flex;flex-wrap:wrap;gap:${s.gapSmall}px;
  font-size:${j.cardMetaSize};color:${c.textDim};
}
.job-card-held{color:${c.warn};font-variant-numeric:tabular-nums}

.job-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:${j.buttonGap}px}
.job-action{
  min-height:${j.buttonHeight}px;padding:0 ${s.padCell}px;
  background:${c.panelSunk};color:${c.text};
  border:${s.hairline}px solid ${c.borderBright};border-radius:${s.radiusSmall}px;
  font-size:${j.buttonTextSize};cursor:pointer;
  transition:transform ${theme.motion.pressMs}ms ${easing.out},opacity ${theme.motion.hoverMs}ms linear;
}
.job-action:active:not(:disabled){transform:scale(${j.buttonPressScale})}
.job-action:disabled{opacity:.4;cursor:default}
.job-action-inner{display:flex;flex-direction:column;align-items:center;gap:${s.gapTiny}px}
.job-action-label{font-weight:600}
.job-action-note{font-size:${f.tiny};color:${c.textDim};font-variant-numeric:tabular-nums}
.job-action-accept{border-color:${c.badDim}}
.job-action-fix{border-color:${c.goodDim}}

.job-fixing{
  margin:0;font-size:${j.buttonTextSize};color:${c.textDim};
  font-variant-numeric:tabular-nums;display:none;
}
.job-card.is-fixing .job-actions{display:none}
.job-card.is-fixing .job-fixing{display:block}

/* The client's refusal, stamped across the card it was refused on. */
.job-stamp{
  position:absolute;top:50%;right:${j.cardPadX}px;
  padding:${j.stampPadY}px ${j.stampPadX}px;
  border:${j.stampBorder}px solid ${c.bad};border-radius:${j.stampRadius}px;
  color:${c.bad};font-size:${j.stampTextSize};font-weight:700;letter-spacing:.06em;
  pointer-events:none;opacity:0;
  transform:translateY(-50%) rotate(${j.stampAngle}deg) scale(${j.stampFromScale});
  transition:opacity ${j.stampInMs}ms ${easing.out},transform ${j.stampInMs}ms ${easing.out};
}
.job-stamp.is-stamped{
  opacity:${j.stampOpacity};
  transform:translateY(-50%) rotate(${j.stampAngle}deg) scale(1);
}

/* The final account. Order 014 §9. */
.job-account{display:flex;flex-direction:column;gap:${s.gapSmall}px;flex:1 1 auto;min-height:0}
.job-account-rows{display:flex;flex-direction:column}
.job-account-row{
  display:flex;justify-content:space-between;align-items:baseline;gap:${s.gap}px;
  padding:${j.accountRowPadY}px 0;
  border-bottom:${s.hairline}px solid ${c.border};
}
.job-account-label{font-size:${j.accountLabelSize};color:${c.textDim}}
.job-account-value{
  font-size:${j.accountValueSize};color:${c.text};
  font-variant-numeric:tabular-nums;
}
.job-account-value.is-good{color:${c.good}}
.job-account-value.is-warn{color:${c.warn}}
.job-account-value.is-bad{color:${c.bad}}
.job-profit{
  display:flex;justify-content:space-between;align-items:baseline;gap:${s.gap}px;
  padding-top:${s.gapSmall}px;
}
.job-profit-label{font-size:${j.accountLabelSize};color:${c.text};font-weight:600}
.job-profit-value{
  font-size:${j.accountProfitSize};font-weight:600;
  font-variant-numeric:tabular-nums;
}
.job-profit-value.is-good{color:${c.good}}
.job-profit-value.is-bad{color:${c.bad}}

@media (prefers-reduced-motion:reduce){
  .iso-art,.iso-bar-fill,.iso-start,.job-card,.job-action,.job-stamp{transition-duration:0s}
}

/* Last on purpose. Every section above sets its own display, and a class this
   plain would lose the tie to whichever of them was written later. */
.is-hidden{display:none}
`;
}
