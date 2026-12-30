// Page code for the RAID and ZFS tabs. The maths is in capacity.js.
import * as c from './capacity.js';
import { readHash, stateUrl } from './state.js';
import { el, table, values } from '/web/ui.js';

const $ = (id) => document.getElementById(id);
const FIELDS = ['disks', 'size', 'unit', 'spares', 'level', 'layout', 'width'];
const TITLES = { raid: 'RAID Calculator', zfs: 'ZFS Calculator' };
const siteName = document.title.split(' · ').at(-1);
let tab;

const options = (types) => Object.entries(types).map(([id, t]) => el('option', { value: id }, `${t.name} (${t.about})`));
$('level').append(...options(c.RAID));
$('layout').append(...options(c.ZFS));

function readInput() {
  return {
    disks: c.parseCount($('disks').value, 'Number of disks', 1),
    size: c.parseSize($('size').value, $('unit').value),
    spares: $('spares').value.trim() ? c.parseCount($('spares').value, 'Hot spares', 0) : 0,
  };
}

const headline = (title, usable) => [
  el('h2', {}, title),
  el('p', { class: 'answer' }, c.decimalSize(usable), ' ', el('small', {}, c.binarySize(usable))),
];
const some = (bytes) => (bytes > 0 ? c.bothSizes(bytes) : null);

// One row per level or layout, or the reason why it is not possible.
function compare(label, types, calculate, text) {
  const rows = Object.entries(types).map(([id, type]) => {
    try {
      const r = calculate(id);
      return [text(type, r), c.decimalSize(r.usable), c.binarySize(r.usable), r.survives === 0 ? 'None' : `Any ${r.survives} ${r.survives === 1 ? 'disk' : 'disks'}`];
    } catch (e) {
      return [type.name, '–', '–', e.message];
    }
  });
  return el('details', { id: 'compare' }, el('summary', {}, label),
    table([{ name: 'Type', text: true }, { name: 'Usable', num: true }, { name: 'In TiB', num: true }, { name: 'Fault tolerance', text: true }], rows));
}

const TB_NOTE = 'Disks are sold in TB (1000-based). Windows and many tools count in TiB (1024-based), so they show the smaller number.';

const SPEED_NOTE = 'Speed gain is compared with a single disk. It is the theoretical best for large files; the controller, network and other hardware can be slower.';

function showRaid() {
  const input = readInput();
  const level = $('level').value;
  const r = c.raid({ ...input, level });
  return [
    ...headline(`Usable space with ${c.RAID[level].name}`, r.usable),
    values([
      ['Fault tolerance', c.survivesText(r, 'each is in a different pair')],
      ['Speed gain', c.speedText(r.speed)],
      ['Efficiency', `${c.percent(r.usable, r.raw)} of the raw space`],
    ]),
    compare('Compare RAID levels', c.RAID, (id) => c.raid({ ...input, level: id }), (type) => type.name),
    el('details', { id: 'details' }, el('summary', {}, 'More details'),
      values([
        ['Raw space', c.bothSizes(r.raw)],
        ['Used for protection', some(r.redundancy)],
        ['Hot spares', some(r.spare)],
        ['One disk', c.bothSizes(input.size)],
        ['Small random writes', c.smallWriteText(r.speed)],
      ]),
      el('p', { class: 'hint' }, SPEED_NOTE),
      el('p', { class: 'hint' }, TB_NOTE),
      el('p', { class: 'hint' }, 'The file system takes a little more, depending on its type and settings.')),
  ];
}

function showZfs() {
  const input = readInput();
  const layout = $('layout').value;
  const width = $('width').value.trim() ? c.parseCount($('width').value, 'Disks per vdev', 1) : null;
  const r = c.zfs({ ...input, layout, width });
  const { name } = c.ZFS[layout];
  const shape = layout === 'stripe' ? `${r.groups} × single disk` : `${r.groups} × ${r.width}-disk ${name.replace('Mirror', 'mirror')}`;
  return [
    ...headline('Estimated usable space', r.usable),
    r.leftOver > 0 && el('p', { class: 'error' }, `${r.leftOver} ${r.leftOver === 1 ? 'disk does' : 'disks do'} not fit into a vdev of ${r.width} and ${r.leftOver === 1 ? 'is' : 'are'} not used.`),
    values([
      ['Pool', shape],
      ['Fault tolerance', c.survivesText(r, `no vdev loses more than ${r.survives}`)],
      ['Speed gain', c.speedText(r.speed)],
      ['Filled to 80%', c.bothSizes(r.usable * 0.8)],
      ['Efficiency', `${c.percent(r.usable, r.raw)} of the raw space`],
    ]),
    el('p', { class: 'hint' }, 'ZFS slows down when a pool is nearly full, so staying under about 80% is common advice.'),
    r.width > 12 && layout !== 'stripe' && el('p', { class: 'hint' }, `A vdev of ${r.width} disks is wide: rebuilding takes long. Several smaller vdevs are usually better.`),
    // Stripes ignore the vdev size, and mirrors use pairs unless chosen here.
    compare('Compare layouts', c.ZFS, (id) => c.zfs({ ...input, layout: id, width: (id === 'mirror') === (layout === 'mirror') ? width : null }),
      (type, x) => (type === c.ZFS.stripe ? type.name : `${type.name}, ${x.groups} × ${x.width} disks`)),
    el('details', { id: 'details' }, el('summary', {}, 'More details'),
      values([
        ['Raw space', c.bothSizes(r.raw)],
        [layout === 'mirror' ? 'Used for copies' : 'Used for parity', some(r.redundancy)],
        ['Lost to padding', some(r.padding)],
        ['Kept by ZFS', c.bothSizes(r.slop)],
        ['Hot spares', some(r.spare)],
        ['Unused disks', some(r.leftOver * input.size)],
        ['One disk', c.bothSizes(input.size)],
        ['Small random writes', c.smallWriteText(r.speed)],
      ]),
      el('p', { class: 'hint' }, 'Estimated for 128 KiB records and 4 KiB sectors (ashift=12), without compression. Real pools differ a little; compression usually fits more data.'),
      el('p', { class: 'hint' }, SPEED_NOTE),
      el('p', { class: 'hint' }, TB_NOTE)),
  ];
}

// ---- Page state ----

const urlFor = (name) => stateUrl(name, Object.fromEntries(FIELDS.map((id) => [id, $(id).value])));

function readUrl() {
  tab = location.pathname.endsWith('/zfs') ? 'zfs' : 'raid';
  for (const [id, value] of Object.entries(readHash(location.hash))) $(id).value = value;
}

function update() {
  document.title = `${TITLES[tab]} · ${siteName}`;
  for (const node of document.querySelectorAll('[data-tab]')) node.hidden = node.dataset.tab !== tab;
  if ($('layout').value === 'stripe') $('width-field').hidden = true;
  $('width').placeholder = $('layout').value === 'mirror' ? '2' : 'All in one vdev';

  const open = ['compare', 'details'].filter((id) => $(id)?.open); // stay open while typing
  let content = [];
  // Nothing is calculated until both main fields are filled in.
  if ($('disks').value.trim() && $('size').value.trim()) {
    try { content = tab === 'raid' ? showRaid() : showZfs(); } catch (e) { content = [el('p', { class: 'error' }, e.message)]; }
  }
  $('result').replaceChildren(...content.filter(Boolean));
  for (const id of open) if ($(id)) $(id).open = true;

  for (const a of document.querySelectorAll('.tabs a')) {
    const name = a.pathname.split('/').at(-1);
    a.href = urlFor(name);
    if (name === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

// Browsers limit how often the URL may change, so wait for a pause in typing.
let timer;
for (const id of FIELDS) {
  $(id).addEventListener('input', () => {
    update();
    clearTimeout(timer);
    timer = setTimeout(() => history.replaceState(null, '', urlFor(tab)), 300);
  });
}

for (const a of document.querySelectorAll('.tabs a')) {
  a.addEventListener('click', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // new tab or window
    e.preventDefault();
    clearTimeout(timer);
    history.replaceState(null, '', urlFor(tab)); // so that Back returns to what was just typed
    tab = a.pathname.split('/').at(-1);
    history.pushState(null, '', urlFor(tab));
    update();
  });
}
window.addEventListener('popstate', () => { clearTimeout(timer); readUrl(); update(); });

readUrl();
update();
