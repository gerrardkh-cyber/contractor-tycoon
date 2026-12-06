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
  display:flex;flex-direction:column;gap:${j.owedGap}px;
  padding-bottom:${s.gapSmall}px;border-bottom:${s.hairline}px solid ${c.border};
}
.job-money-figures{display:grid;grid-template-columns:repeat(3,1fr);gap:${s.gapSmall}px}
/* Order 017 §1-6: what the people on site are owed, and by when. */
.job-owed{
  margin:0;min-height:${j.owedMinHeight}px;
  font-size:${j.owedSize};color:${c.textDim};
  font-variant-numeric:tabular-nums;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.job-owed.is-hidden{visibility:hidden}
.job-owed.is-urgent{color:${c.bad};font-weight:600}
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

/* Order 015 §1-2: the completion line. It is in the layout from the first
   second of the job, it is always exactly one line tall, and it never wraps -
   so nothing below it ever moves because this line had more to say. */
.job-deadline{
  margin:0;min-height:${j.deadlineMinHeight}px;line-height:${j.deadlineMinHeight}px;
  font-size:${f.small};color:${c.textDim};
  font-variant-numeric:tabular-nums;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.job-deadline.is-urgent{color:${c.warn};font-weight:600}
/* Past the date, this line is the fee, and it is the loudest thing on screen
   after the wording of the cards. Order 015 §3-4. */
/* The same height as the line it replaces, on purpose: going late must not
   make this row taller or shorter than it was. Order 015 §1-2. */
.job-deadline.is-late{color:${c.bad};font-weight:700;font-size:${j.lateFeeSize}}

/* Said once, the first time a card ever lands. Order 014 §3-5 - and, order 016
   §1-5, once more the first time the site runs out of money, which is the same
   line in a louder colour because this one asks the player to act. */
.job-hint{
  margin:0;padding:${j.hintPadY}px ${j.hintPadX}px;
  background:${c.blueprintPaper};border-left:${s.accentBar}px solid ${c.blueprint};
  border-radius:${s.radiusSmall}px;
  font-size:${f.small};color:${c.text};
}
.job-hint.is-urgent{border-left-color:${c.warn}}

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

/* Order 016 §3-2: what the client thinks of us, and what it is worth on this
   contract, said in one line before a spade goes in. */
.job-offer-trust{
  margin:0;font-size:${j.offerTrustSize};color:${c.textDim};
  font-variant-numeric:tabular-nums;
}
.job-offer-trust.is-good{color:${c.good};font-weight:600}
.job-offer-trust.is-bad{color:${c.warn};font-weight:600}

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
/* Order 015 §1-1: answered, and waiting for the hand to come off the screen.
   Only the opacity moves, so the row keeps its exact height and place, and
   nothing on it answers a press any more. */
.job-card.is-spent{
  opacity:${j.cardSpentOpacity};
  transition:opacity ${j.cardSpentMs}ms ${easing.out};
}
.job-card.is-spent .job-actions{pointer-events:none}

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

/* The client's refusal. Order 015 §1-3: it lands over the wording, at the top
   of the card, which is the one part of a card nobody has to press - and it
   fades out rather than blinking off. */
.job-stamp{
  position:absolute;top:${j.stampTop}px;right:${j.stampRight}px;
  padding:${j.stampPadY}px ${j.stampPadX}px;
  border:${j.stampBorder}px solid ${c.bad};border-radius:${j.stampRadius}px;
  color:${c.bad};font-size:${j.stampTextSize};font-weight:700;letter-spacing:.06em;
  pointer-events:none;opacity:0;
  transform:rotate(${j.stampAngle}deg) scale(${j.stampFromScale});
  transition:opacity ${j.stampInMs}ms ${easing.out},transform ${j.stampInMs}ms ${easing.out};
}
.job-stamp.is-stamped{
  opacity:${j.stampOpacity};
  transform:rotate(${j.stampAngle}deg) scale(1);
}
.job-stamp.is-fading{
  opacity:0;
  transition:opacity ${j.stampOutMs}ms ${easing.inOut};
}

/* The final account. Order 014 §9, rebuilt by order 015 §2: eight figures,
   and for three of them the cards behind the figure. */
.job-account{display:flex;flex-direction:column;gap:${s.gapSmall}px;flex:1 1 auto;min-height:0}
.job-account-rows{
  display:flex;flex-direction:column;
  flex:1 1 auto;min-height:0;overflow-y:auto;
  -webkit-overflow-scrolling:touch;
}
.job-account-row{
  display:flex;justify-content:space-between;align-items:center;gap:${s.gap}px;
  /* Order 015 §1-4: every row that can be pressed is at least this tall, and
     the ones that cannot match them so the list keeps one rhythm. */
  min-height:${j.accountRowMinHeight}px;padding:${j.accountRowPadY}px 0;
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

/* A figure that opens. Order 015 §2-2. The whole row is the button. */
.job-account-group{display:flex;flex-direction:column}
button.job-account-open{
  appearance:none;background:none;border:0;border-bottom:${s.hairline}px solid ${c.border};
  width:100%;text-align:left;cursor:pointer;
  padding:0;
}
button.job-account-open:disabled{cursor:default}
.job-account-head{
  display:flex;align-items:center;gap:${s.gapSmall}px;
  min-height:${j.accountRowMinHeight}px;padding:${j.accountRowPadY}px 0;
}
.job-account-head .job-account-label{flex:1 1 auto;min-width:0}
.job-account-head .job-account-value{flex:0 0 auto}

/* The arrow. Two borders turned forty-five degrees: no image, no font. */
.job-chevron{
  flex:0 0 auto;width:${j.chevron}px;height:${j.chevron}px;
  border-right:${j.chevronStroke}px solid ${c.textFaint};
  border-bottom:${j.chevronStroke}px solid ${c.textFaint};
  transform:rotate(-45deg);
  transition:transform ${j.causeOpenMs}ms ${easing.out};
}
button.job-account-open.is-open .job-chevron{transform:rotate(45deg)}
button.job-account-open:disabled .job-chevron{opacity:0}

.job-causes{
  display:flex;flex-direction:column;
  padding:${j.causePadY}px 0 ${j.causePadY}px ${j.causeIndent}px;
  border-bottom:${s.hairline}px solid ${c.border};
}
.job-cause{
  display:flex;justify-content:space-between;align-items:baseline;gap:${j.causeGap}px;
  padding:${j.causePadY}px 0;
}
.job-cause-text{font-size:${j.causeTextSize};color:${c.textDim};flex:1 1 auto;min-width:0}
.job-cause-amount{
  font-size:${j.causeTextSize};color:${c.warn};flex:0 0 auto;
  font-variant-numeric:tabular-nums;
}

/* Order 015 §2-3: what the fee was for, said without being asked. */
.job-late-note{
  margin:0;padding:${j.causePadY}px 0 ${j.causePadY}px ${j.causeIndent}px;
  font-size:${j.causeTextSize};color:${c.textDim};
  font-variant-numeric:tabular-nums;
}

/* Order 016 §2-2: an account the client drew up itself. */
.job-account-forced{
  align-self:flex-start;
  padding:${j.forcedPadY}px ${j.forcedPadX}px;border-radius:${s.radiusPill}px;
  background:${c.scrim};border:${s.hairline}px solid ${c.bad};
  font-size:${j.forcedTextSize};font-weight:700;letter-spacing:.04em;color:${c.bad};
}

/* Order 017 §3-1: what was never built, beside the contract it was part of. */
.job-account-note{
  margin-left:auto;margin-right:${s.gapSmall}px;
  font-size:${j.accountNoteSize};color:${c.bad};
  font-variant-numeric:tabular-nums;white-space:nowrap;
}
.job-account-note.is-hidden{display:none}

/* Order 015 §2-4: the worst of it, straight above the profit. */
.job-worst{
  margin:0;padding:${j.worstPadY}px 0;
  font-size:${j.worstTextSize};color:${c.bad};
}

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

/* ------------------------------------------------------------------ */
/* Order 016 §1-1: the site has stopped for want of money.            */
/* ------------------------------------------------------------------ */
/* Over the picture, where the work is - and nowhere near the tray, because a
   line appearing in the panel is the very thing order 015 §1-1 forbids. At the
   foot of the picture, so the defect notices keep the top to themselves. */
.job-stall{
  position:absolute;bottom:${j.stallBottom}px;left:${s.pad}px;right:${s.pad}px;
  display:flex;justify-content:center;pointer-events:none;z-index:1;
}
.job-stall-tag{
  padding:${j.stallPadY}px ${j.stallPadX}px;border-radius:${s.radiusPill}px;
  background:${c.scrim};border:${s.hairline}px solid ${c.warn};
  box-shadow:0 ${s.shadowDrop}px ${s.shadowBlur}px ${c.shadow};
  font-size:${j.stallTextSize};font-weight:700;color:${c.warn};
  white-space:nowrap;
}

/* ------------------------------------------------------------------ */
/* Order 015 §3-3: the defect claim notice.                           */
/* ------------------------------------------------------------------ */
/* Over the picture, never in the panel: a notice that pushed the tray down
   would be the very thing order 015 §1-1 is about. */
.job-notices{
  position:absolute;top:${j.noticeTop}px;left:${s.pad}px;right:${s.pad}px;
  display:flex;flex-direction:column;gap:${j.noticeGap}px;
  align-items:center;pointer-events:none;z-index:1;
}
.job-notice{
  width:100%;max-width:${j.noticeMaxWidth}px;
  padding:${j.noticePadY}px ${j.noticePadX}px;
  background:${c.scrim};
  border:${s.hairline}px solid ${c.bad};
  border-left:${s.accentBar}px solid ${c.bad};
  border-radius:${s.radiusSmall}px;
  box-shadow:0 ${s.shadowDrop}px ${s.shadowBlur}px ${c.shadow};
  opacity:0;transform:translateY(${-j.noticeShift}px);
  transition:opacity ${j.noticeInMs}ms ${easing.out},transform ${j.noticeInMs}ms ${easing.out};
}
.job-notice.is-shown{opacity:1;transform:translateY(0)}
.job-notice.is-going{
  opacity:0;transform:translateY(${-j.noticeShift}px);
  transition:opacity ${j.noticeOutMs}ms ${easing.inOut},transform ${j.noticeOutMs}ms ${easing.inOut};
}
.job-notice-title{
  display:block;font-size:${j.noticeTitleSize};font-weight:700;
  letter-spacing:.06em;text-transform:uppercase;color:${c.bad};
}
.job-notice-text{
  margin:${s.gapTiny}px 0 0;font-size:${j.noticeTextSize};color:${c.text};
  font-variant-numeric:tabular-nums;
}

@media (prefers-reduced-motion:reduce){
  .iso-art,.iso-bar-fill,.iso-start,.job-card,.job-action,.job-stamp,
  .job-notice,.job-chevron{transition-duration:0s}
}

/* Last on purpose. Every section above sets its own display, and a class this
   plain would lose the tie to whichever of them was written later. */
.is-hidden{display:none}
`;
}
