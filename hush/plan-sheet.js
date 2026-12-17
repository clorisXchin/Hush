// The plan sheet page: opens one saved proposal version and draws it with v2-plan-sheet.mjs.
import { sheetModel, sheetPages, SHEET_W, SHEET_H } from './v2-plan-sheet.mjs';
import { shadeCases } from './v2-shade-compare.mjs';
import { siteFromMap, localSite } from './v2-site.mjs';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const proposalId = params.get('proposal');
const requestedVersion = params.get('version');
let model = null;
function say(message, isError = false) {
  const box = $('status');
  box.textContent = message;
  box.hidden = !message;
  box.classList.toggle('error', isError);
}
async function api(path) {
  const response = await fetch(path);
  if (!response.ok) throw Error(`${path} unavailable`);
  return response.json();
}
// Each sheet is drawn at its design size and scaled to the width of the screen. On a phone it stays at 60% so the
// schedule can be read, and the page scrolls sideways. Printing resets the scale.
const MIN_SCALE = .6;
function fit() {
  const room = Math.min(SHEET_W, $('pages').clientWidth - 24);
  const scale = Math.max(MIN_SCALE, room / SHEET_W);
  for (const holder of document.querySelectorAll('.page-fit')) {
    holder.style.width = `${Math.round(SHEET_W * scale)}px`;
    holder.style.height = `${Math.round(SHEET_H * scale)}px`;
    holder.firstElementChild.style.transform = `scale(${scale})`;
  }
}
function draw() {
  $('pages').innerHTML = sheetPages(model).map(page => `<div class="page-fit">${page}</div>`).join('');
  fit();
}
$('print').addEventListener('click', () => window.print());
window.addEventListener('resize', fit);
const printedAt = () => new Date().toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
function shadeFor(plan, data) {
  const site = localSite(siteFromMap(data), plan.corridor);
  return shadeCases(plan, { buildings: site.buildings, mappedTrees: site.mappedTrees });
}
function ready(title) {
  document.title = title;
  $('lede').hidden = false;
  $('print').disabled = false;
  say('');
  draw();
}
async function openSavedVersion() {
  const query = requestedVersion ? `?version=${encodeURIComponent(requestedVersion)}` : '';
  const [{ proposal, selected }, mapResponse] = await Promise.all([
    api(`/api/proposals/${encodeURIComponent(proposalId)}${query}`),
    fetch('./brickfields-map.json'),
  ]);
  if (!mapResponse.ok) throw Error('Brickfields map data unavailable');
  const data = await mapResponse.json();
  const plan = selected.plan;
  model = sheetModel(plan, data, { version: selected.version, published: proposal.published_version === selected.version, shade: shadeFor(plan, data), printedAt: printedAt() });
  $('back-3d').href = `./map-3d.html?proposal=${encodeURIComponent(proposal.id)}&version=${selected.version}`;
  $('back-planner').href = `./v2-map.html?portal=brickfields&street=${encodeURIComponent(proposal.road_id || plan.street)}`;
  ready(`Plan sheet · ${plan.street} · version ${selected.version} | Hush`);
}
async function init() {
  if (!proposalId) {
    say('Open a plan sheet from a saved proposal. The Implementation view lists them.', true);
    return;
  }
  try {
    await openSavedVersion();
  } catch (error) {
    console.error(error);
    say('This plan sheet could not be loaded. Check the link, or open it again from the Implementation view.', true);
  }
}
init();
