// The six-section street proposal shown after the budget plans, its chat and its print copy.
// Pure functions that return HTML strings, so they can be tested with plain Node.
// The app owns every number here: cost lines, totals, budget, rank and input statuses.
// The AI writes only the wording inside each section.

export const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const money = amount => `RM${Number(amount || 0).toLocaleString('en-MY')}`;

export const STATUS_LABELS = { measured: 'Measured', estimated: 'Estimated', reported: 'Reported', missing: 'Missing' };

// How Hush knows each planning input. These are facts about the app's data, not AI output.
export function proposalInputs({ reportCount = 0 } = {}) {
  return [
    { name: 'Street geometry and nearby places (OpenStreetMap)', status: 'measured' },
    { name: `Resident reports (${reportCount})`, status: 'reported' },
    { name: 'Walkers per hour', status: 'estimated' },
    { name: 'Sun exposure at this hour', status: 'estimated' },
    { name: 'Pedestrian counts', status: 'missing' },
    { name: 'Quantities and unit rates', status: 'missing' },
    { name: 'Utility, drainage and ownership records', status: 'missing' },
  ];
}

const list = (items, tag = 'ul') => items?.length ? `<${tag}>${items.map(item => `<li>${esc(item)}</li>`).join('')}</${tag}>` : '';
const field = (label, value) => value ? `<p><b>${esc(label)}:</b> ${esc(value)}</p>` : '';
const section = (number, title, body) =>
  `<section class="proposal-section"><h4><span>${number}</span>${esc(title)}</h4>${body}</section>`;

// The cost table comes from the selected plan in the app, never from the model.
export function costTableHtml(plan, budget) {
  const rows = plan.included.map(item => `<tr><td><strong>${esc(item.title)}</strong>${item.detail ? `<small>${esc(item.detail)}</small>` : ''}</td><td>${money(item.cost)}</td></tr>`).join('');
  return `<table class="proposal-costs"><thead><tr><th scope="col">Item</th><th scope="col">Allowance</th></tr></thead><tbody>${rows}</tbody>`
    + `<tfoot><tr><th scope="row">Total estimate</th><td>${money(plan.cost)}</td></tr>`
    + `<tr><th scope="row">Available budget</th><td>${money(budget)}</td></tr>`
    + `<tr><th scope="row">Still available</th><td>${money(plan.remaining)}</td></tr></tfoot></table>`
    + '<p class="proposal-small">Allowances are Hush planning figures, not contractor quotations.</p>';
}

export function proposalBodyHtml({ proposal, plan, budget, street, segment, rank, inputs }) {
  const p = proposal;
  const inputRows = inputs.map(input => `<li><span>${esc(input.name)}</span><span class="proposal-badge is-${esc(input.status)}">${esc(STATUS_LABELS[input.status] || input.status)}</span></li>`).join('');
  const segmentLine = [segment?.id && `Segment ${segment.id}`, Number.isFinite(segment?.length_m) && `about ${segment.length_m} m mapped`,
    rank && `ranked ${rank.rank} of ${rank.total} at ${rank.hour}, priority ${rank.score}`].filter(Boolean).join(' · ');
  return section(1, 'Decision requested', `<p>${esc(p.decision.action)}</p>${field('Responsible unit', p.decision.responsible_unit)}`)
    + section(2, 'Location and priority', `<p class="proposal-facts">${esc(street)}${segmentLine ? ` · ${esc(segmentLine)}` : ''}</p>`
      + `<p>${esc(p.location.summary)}</p>${list(p.location.reasons)}`
      + `<h5>Inputs</h5><ul class="proposal-inputs">${inputRows}</ul>`)
    + section(3, 'Recommended works and alternative', field('Problem', p.works.problem)
      + field(`Recommended (${plan.label}: ${plan.title})`, p.works.recommended)
      + field('Alternative', p.works.alternative) + field('Phasing', p.works.phasing))
    + section(4, 'Preliminary cost and delivery constraints', costTableHtml(plan, budget)
      + (p.delivery.constraints.length ? `<h5>Delivery constraints</h5>${list(p.delivery.constraints)}` : '')
      + (p.delivery.exclusions.length ? `<h5>Exclusions</h5>${list(p.delivery.exclusions)}` : '')
      + (p.delivery.to_obtain.length ? `<h5>To obtain before pricing</h5>${list(p.delivery.to_obtain)}` : ''))
    + section(5, 'Implementation and handover', `<h5>Remaining site checks</h5>${list(p.implementation.checks)}`
      + field('Proposed owner', p.implementation.owner) + field('Next milestone', p.implementation.next_milestone))
    + section(6, 'Expected impact and verification', `<p>${esc(p.impact.beneficiaries)}</p><h5>What the council can check</h5>${list(p.impact.verification)}`);
}

const warningsHtml = warnings => (warnings || []).map(warning => `<p class="proposal-warning" role="note">${esc(warning)}</p>`).join('');
export const DRAFT_FOOTNOTE = 'Draft only. It does not change the priority score, plans, budget or report status. AI can be wrong: check every section before use.';

// The whole proposal area inside the plan result, for each state of the AI call.
export function proposalAreaHtml(run, { selectedPlan, generatedAt = '' } = {}) {
  const head = '<header class="proposal-head"><div><p class="proposal-kicker">Street proposal</p><h3 id="proposal-title">Draft proposal</h3></div>';
  if (!run) return '';
  if (run.status === 'unavailable')
    return `<section class="proposal" aria-labelledby="proposal-title">${head}</header><p class="proposal-note">The AI proposal works on the deployed site. The plans above still work without it.</p></section>`;
  if (run.status === 'loading')
    return `<section class="proposal" aria-labelledby="proposal-title" aria-busy="true">${head}</header><p class="proposal-status" role="status">Amazon Bedrock is drafting the proposal for ${esc(run.plan.label)}…</p></section>`;
  if (run.status === 'error')
    return `<section class="proposal" aria-labelledby="proposal-title">${head}</header><p class="proposal-error" role="alert">${esc(run.error)} The plans above still work without AI.</p><button type="button" class="proposal-button" data-proposal-action="retry">Try again</button></section>`;
  const stale = selectedPlan && selectedPlan.id !== run.plan.id
    ? `<p class="proposal-stale">This draft is for ${esc(run.plan.label)}. <button type="button" class="proposal-link" data-proposal-action="update">Update proposal for ${esc(selectedPlan.label)}</button></p>` : '';
  const undo = run.undo?.length ? '<button type="button" class="proposal-button is-quiet" data-proposal-action="undo">Undo last change</button>' : '';
  return `<section class="proposal" aria-labelledby="proposal-title">${head}<div class="proposal-actions">${undo}<button type="button" class="proposal-button" data-proposal-action="print">Save as PDF</button></div></header>`
    + `<p class="proposal-meta"><strong>${esc(run.proposal.label)}</strong> · AI-generated ${esc(generatedAt)} · ${esc(run.modelName || 'Claude')} on Amazon Bedrock</p>`
    + stale + warningsHtml(run.proposal.warnings)
    + `<div class="proposal-body">${proposalBodyHtml({ proposal: run.proposal, plan: run.plan, budget: run.budget, street: run.street, segment: run.request.segment, rank: run.rank, inputs: run.request.inputs })}</div>`
    + `<p class="proposal-note">${DRAFT_FOOTNOTE}</p>`
    + chatHtml(run) + '</section>';
}

// The chat under the proposal. Officer text is shown as typed; nothing here is HTML from the AI.
export function chatHtml(run) {
  const turns = (run.chat || []).map(turn => {
    if (turn.role === 'officer') return `<li class="proposal-turn is-officer"><span class="proposal-who">You</span><p>${esc(turn.text)}</p></li>`;
    if (turn.role === 'held') return `<li class="proposal-turn is-held" role="status"><span class="proposal-who">Safety check</span><p>${esc(turn.text)}</p></li>`;
    if (turn.role === 'error') return `<li class="proposal-turn is-error" role="alert"><p>${esc(turn.text)}</p></li>`;
    if (turn.role === 'note') return `<li class="proposal-turn is-note" role="status"><p>${esc(turn.text)}</p></li>`;
    return `<li class="proposal-turn is-assistant"><span class="proposal-who">AI</span><p class="proposal-understood"><b>Understood as:</b> ${esc(turn.understood_as)}</p>`
      + `<p>${esc(turn.answer)}</p>${turn.revised ? '<p class="proposal-changed">The proposal above was updated.</p>' : ''}${warningsHtml(turn.warnings)}</li>`;
  }).join('');
  const busy = run.chatBusy ? '<li class="proposal-turn is-assistant" role="status"><p>Amazon Bedrock is reading your message…</p></li>' : '';
  return '<section class="proposal-chat" aria-labelledby="proposal-chat-title"><h4 id="proposal-chat-title">Ask about this proposal or request a change</h4>'
    + `<ol class="proposal-turns" aria-live="polite">${turns}${busy}</ol>`
    + '<form class="proposal-chat-form" data-proposal-chat novalidate>'
    + '<label class="proposal-sr" for="proposal-chat-input">Message to the AI</label>'
    + `<textarea id="proposal-chat-input" name="message" rows="2" maxlength="500" placeholder="For example: make the site checks shorter, or why Plan C?" ${run.chatBusy ? 'disabled' : ''}></textarea>`
    + `<button type="submit" class="proposal-button" ${run.chatBusy ? 'disabled' : ''}>Send</button></form>`
    + '<p class="proposal-small">Messages go to Amazon Bedrock with the street data. Personal details are removed first. The AI cannot change the plan, costs, budget or score.</p></section>';
}

// A clean copy for the browser's print dialog, where the officer chooses "Save as PDF".
export function proposalPrintHtml(run, { generatedAt = '', printedAt = '' } = {}) {
  return `<article class="proposal-print-doc"><header><p>Hush · Brickfields street proposal</p><h1>${esc(run.street)}: ${esc(run.plan.label)}, ${esc(run.plan.title)}</h1>`
    + `<p><strong>${esc(run.proposal.label)}</strong> · AI-generated ${esc(generatedAt)} · ${esc(run.modelName || 'Claude')} on Amazon Bedrock · printed ${esc(printedAt)}</p></header>`
    + warningsHtml(run.proposal.warnings)
    + proposalBodyHtml({ proposal: run.proposal, plan: run.plan, budget: run.budget, street: run.street, segment: run.request.segment, rank: run.rank, inputs: run.request.inputs })
    + `<p class="proposal-note">${DRAFT_FOOTNOTE}</p></article>`;
}

// The last few turns, as the chat endpoint accepts them.
export function chatHistory(chat, limit = 6) {
  return (chat || []).flatMap(turn => turn.role === 'officer' ? [{ role: 'officer', text: turn.text }]
    : turn.role === 'assistant' ? [{ role: 'assistant', text: turn.answer }] : [])
    .map(turn => ({ ...turn, text: String(turn.text).slice(0, 800) })).filter(turn => turn.text.trim()).slice(-limit);
}
