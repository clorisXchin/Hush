// The two panels under the plan cards in the budget dialog, for the plan that is selected:
//   "Check the shade, today and grown": the street with the plan's trees numbered, the shade at the chosen hour,
//   and the walkway shade before, with young trees and with grown trees, for that hour and for the whole day.
//   "Plan sheet": the blueprint a work crew builds from (key plan, enlarged details, schedule, title block).
// Both are drawn from the positions the placement code chooses for this street (v2-plan-layout.mjs), the same
// code a saved proposal uses. Nothing here changes the plan or saves anything.
import { planLayout } from './v2-plan-layout.mjs';
import { localSite } from './v2-site.mjs';
import { streetContext, money, pct, hourText, f0 } from './v2-street-drawing.mjs';
import { shadeCases, shadeBars, GROWN_NOTE } from './v2-shade-compare.mjs';
import { shadeViewSVG, shadeChartSVG, shadeLegendItems } from './v2-shade-view.mjs';
import { sheetModel, sheetPages, SHEET_W, SHEET_H } from './v2-plan-sheet.mjs';
import { HOURS } from './v2-shade.mjs';
export const SHEET_STYLE_KEY = 'hush-plan-sheet-style';
export const sheetLinkFor = (road, planId, budget) => `./plan-sheet.html?road=${encodeURIComponent(road.id)}&plan=${planId}&budget=${Math.round(budget)}`;
const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};
const readStyle = () => { try { return localStorage.getItem(SHEET_STYLE_KEY) === 'paper' ? 'paper' : 'blueprint'; } catch { return 'blueprint'; } };
const writeStyle = style => { try { localStorage.setItem(SHEET_STYLE_KEY, style); } catch { /* the choice lasts for this page */ } };
export function createPlanCheck(container) {
  const state = { hour: 12, growth: 'today', style: readStyle() };
  const cache = new Map();
  let token = 0;
  let observer = null;
  function clear() {
    token++;
    observer?.disconnect();
    container.replaceChildren();
    container.hidden = true;
  }
  function message(title, text) {
    observer?.disconnect();
    const box = node('section', 'plan-check-empty');
    box.append(node('h3', '', title), node('p', '', text));
    container.replaceChildren(box);
    container.hidden = false;
  }
  // road: the street; plan: the selected fixed plan (id, label, cost); site: siteFromMap(); data: brickfields-map.json.
  function show({ road, plan, site, data, budget }) {
    const mine = ++token;
    if (!road || !plan) { clear(); return; }
    if (!site || !data) { message('Check the shade, today and grown', 'The map data is still loading. Reopen this plan in a moment.'); return; }
    const key = `${road.id}|${plan.id}`;
    let entry = cache.get(key);
    if (entry) { draw(entry, plan, road, budget); return; }
    message('Check the shade, today and grown', `Checking the shade for ${plan.label}…`);
    // Let the dialog paint first: the shade check runs ten hours, before and after, young and grown.
    setTimeout(() => {
      if (mine !== token) return;
      const layout = planLayout(road, plan.id, site, { budget });
      if (!layout.ok) { entry = { layout }; } else {
        const local = localSite(site, layout.plan.corridor);
        entry = { layout, local, around: streetContext(layout.plan, data), data,
          cases: shadeCases(layout.plan, { buildings: local.buildings, mappedTrees: local.mappedTrees }) };
        entry.model = sheetModel(layout.plan, data, { shade: entry.cases });
      }
      cache.set(key, entry);
      if (mine === token) draw(entry, plan, road, budget);
    }, 20);
  }
  function draw(entry, plan, road, budget) {
    observer?.disconnect();
    const { layout } = entry;
    if (!layout.ok) {
      message('Check the shade, today and grown', layout.reason === 'outside'
        ? 'The shade check and the plan sheet are drawn for streets in the Brickfields planning area. This street is outside it.'
        : `No spot on this street passes the placement rules for trees (clear of buildings, crossings, roads and mapped trees), so ${plan.label} cannot be drawn here.`);
      return;
    }
    const grow = entry.cases.canGrow;
    if (!grow) state.growth = 'today';
    container.hidden = false;
    const check = node('section', 'plan-check');
    check.setAttribute('aria-labelledby', 'plan-check-title');
    const heading = node('h3', '', 'Check the shade, today and grown');
    heading.id = 'plan-check-title';
    const trees = layout.fits;
    const lead = node('p', 'plan-check-lead', `${plan.label} on ${road.name}: ${trees} young tree${trees === 1 ? '' : 's'} at the spots the placement rules allow, starting where the walkway has least shade.`);
    check.append(heading, lead);
    if (layout.fits < layout.wanted) {
      check.append(node('p', 'plan-check-notice', `This street has room for ${layout.fits} of the ${layout.wanted} trees in ${plan.label}. The drawings show the ${layout.fits} that fit, at ${money(layout.plan.cost_rm)}. The card above is priced for ${layout.wanted}.`));
    }
    const grid = node('div', 'plan-check-grid');
    const mapBox = node('div', 'plan-check-map');
    const legend = node('ul', 'plan-check-legend');
    for (const [className, text] of shadeLegendItems) { const item = node('li'); item.append(node('i', className), document.createTextNode(text)); legend.append(item); }
    const side = node('div', 'plan-check-side');
    // controls
    const hourBox = node('div', 'plan-check-hour');
    const hourLabel = node('label', '', 'Time of day ');
    hourLabel.htmlFor = 'plan-check-hour';
    const hourOut = node('output', '', hourText(state.hour));
    hourOut.htmlFor = 'plan-check-hour';
    hourLabel.append(hourOut);
    const slider = node('input');
    Object.assign(slider, { type: 'range', id: 'plan-check-hour', min: String(HOURS[0]), max: String(HOURS.at(-1)), step: '1', value: String(state.hour) });
    hourBox.append(hourLabel, slider);
    const growBox = node('div', 'plan-check-growth');
    growBox.setAttribute('role', 'group');
    growBox.setAttribute('aria-label', 'Tree size');
    const today = node('button', '', 'Trees today'), grown = node('button', '', 'Trees grown');
    today.type = grown.type = 'button';
    growBox.append(today, grown);
    growBox.hidden = !grow;
    const sentence = node('p', 'plan-check-sentence');
    sentence.setAttribute('aria-live', 'polite');
    const bars = node('div', 'plan-check-bars');
    const chartBox = node('div', 'plan-check-chart');
    const chartTitle = node('h4', '', 'Through the day');
    const chartKey = node('p', 'plan-check-key');
    chartKey.innerHTML = `<span class="k-before">Dashed grey</span> before. <span class="k-young">Light green</span> ${grow ? 'young trees' : 'after'}.${grow ? ' <span class="k-grown">Dark green</span> grown trees.' : ''}`;
    chartBox.append(chartTitle, node('div', 'plan-check-chart-svg'), chartKey);
    const note = node('p', 'plan-check-note');
    note.textContent = `${grow ? `${GROWN_NOTE} ` : ''}Shade is modelled for 21 March from mapped buildings, mapped trees and assumed crowns. It is not a temperature. The hour and tree size change this view only, not the plan.`;
    side.append(hourBox, growBox, sentence, bars, chartBox, note);
    grid.append(mapBox, side);
    check.append(grid, legend);
    // the plan sheet
    const sheet = node('section', 'plan-sheet-panel');
    sheet.setAttribute('aria-labelledby', 'plan-sheet-title');
    const sheetHeading = node('h3', '', 'Plan sheet');
    sheetHeading.id = 'plan-sheet-title';
    const sheetLead = node('p', 'plan-check-lead', 'One page for the work crew: a key plan, enlarged details with the distances to measure, a schedule that adds up to the cost, and the shade check. Positions are suggestions from mapped data and need a site review before work.');
    const tools = node('div', 'plan-sheet-tools');
    const style = node('div', 'plan-sheet-style');
    style.setAttribute('role', 'group');
    style.setAttribute('aria-label', 'Sheet style');
    const blueprint = node('button', '', 'Blueprint'), paper = node('button', '', 'Paper');
    blueprint.type = paper.type = 'button';
    style.append(blueprint, paper);
    const open = node('a', 'plan-sheet-open', 'Open full sheet to print');
    open.href = sheetLinkFor(road, plan.id, budget);
    open.target = '_blank';
    open.rel = 'noopener';
    tools.append(style, open);
    const scroller = node('div', 'plan-sheet-scroll');
    const fit = node('div', 'plan-sheet-fit');
    scroller.append(fit);
    const pagesNote = node('p', 'plan-check-note');
    sheet.append(sheetHeading, sheetLead, tools, scroller, pagesNote);
    container.replaceChildren(check, sheet);
    // drawing
    function drawMap() {
      const view = shadeViewSVG(layout.plan, entry.around, entry.local, { hour: state.hour, growth: state.growth });
      mapBox.innerHTML = view.svg;
      if (view.reason) mapBox.append(node('p', 'plan-check-notice', `${hourText(state.hour)}: ${view.reason}`));
      hourOut.textContent = hourText(state.hour);
      today.setAttribute('aria-pressed', String(state.growth === 'today'));
      grown.setAttribute('aria-pressed', String(state.growth === 'grown'));
      const entries = shadeBars(entry.cases, state.hour, state.growth);
      bars.replaceChildren(...entries.map(({ label, value, kind, active }) => {
        const row = node('div', `pc-bar${active ? ' is-active' : ''}`);
        const track = node('i', 'pc-track'), fill = node('b', `is-${kind}`);
        fill.style.width = `${Math.max(0, Math.min(100, value ?? 0))}%`;
        track.append(fill);
        row.append(node('span', '', label), track, node('strong', '', pct(value)));
        return row;
      }));
      sentence.textContent = entries.length && entries[0].value !== null
        ? `At ${hourText(state.hour)} the walkway is in shade for ${entries.map(item => `${pct(item.value)} ${item.kind === 'before' ? 'today' : item.kind === 'grown' ? 'with grown trees' : grow ? 'with young trees' : 'after the plan'}`).join(', ')}.`
        : `At ${hourText(state.hour)} the sun is too low for a shade estimate.`;
      chartBox.querySelector('.plan-check-chart-svg').innerHTML = shadeChartSVG(entry.cases, { hour: state.hour });
    }
    function drawSheet() {
      const pages = sheetPages(entry.model, { style: state.style });
      fit.innerHTML = pages[0];
      blueprint.setAttribute('aria-pressed', String(state.style === 'blueprint'));
      paper.setAttribute('aria-pressed', String(state.style === 'paper'));
      pagesNote.textContent = pages.length > 1 ? `The schedule continues on ${pages.length - 1} more sheet${pages.length === 2 ? '' : 's'}. Open the full sheet to see and print them.` : '';
      pagesNote.hidden = pages.length < 2;
      refit();
    }
    function refit() {
      const room = scroller.clientWidth || SHEET_W;
      const scale = Math.max(.5, Math.min(1, room / SHEET_W));
      fit.style.width = `${Math.round(SHEET_W * scale)}px`;
      fit.style.height = `${Math.round(SHEET_H * scale)}px`;
      const page = fit.firstElementChild;
      if (page) page.style.transform = `scale(${scale})`;
    }
    slider.addEventListener('input', () => { state.hour = Number(slider.value); drawMap(); });
    today.addEventListener('click', () => { state.growth = 'today'; drawMap(); });
    grown.addEventListener('click', () => { state.growth = 'grown'; drawMap(); });
    blueprint.addEventListener('click', () => { state.style = 'blueprint'; writeStyle('blueprint'); drawSheet(); });
    paper.addEventListener('click', () => { state.style = 'paper'; writeStyle('paper'); drawSheet(); });
    drawMap();
    drawSheet();
    if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(refit); observer.observe(scroller); }
  }
  return { show, clear };
}
