// Library Lint: checks that a layout is still made of library components, and repairs what is safe to repair.
// Figma loads a single file and has no module system, so the exports at the bottom only exist for the tests.

const DEFAULTS = {
  modulePattern: '',                                        // empty: any component name is accepted
  placeholderPattern: '\\{\\{.+?\\}\\}|lorem ipsum',
  allowLocal: false,                                        // components that live in this file instead of a library
};

const RULES_NAMESPACE = 'librarylint';
const CONTAINERS = ['FRAME', 'COMPONENT', 'SECTION'];

function toRegExp(source) {
  if (!source) return null;
  try { return new RegExp(source, 'i'); } catch (e) { return null; }
}

function shorten(text, max = 48) {
  const s = text.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

async function describeInstance(instance) {
  const main = await instance.getMainComponentAsync();
  if (!main) return { main: null, name: instance.name };
  const set = main.parent && main.parent.type === 'COMPONENT_SET' ? main.parent : null;
  return { main, name: set ? set.name : main.name };
}

function hasInstances(node) {
  return 'children' in node && node.children.some((c) => c.type === 'INSTANCE' || (c.type !== 'INSTANCE' && hasInstances(c)));
}

// Hidden layers that nobody can switch back on from the properties panel.
// When a parent is already hidden only the parent is reported.
function strandedLayers(instance) {
  const found = [];
  (function walk(node) {
    for (const child of node.children || []) {
      if (child.visible) { walk(child); continue; }
      const refs = child.componentPropertyReferences;
      if (!refs || !refs.visible) found.push(child);
    }
  })(instance);
  return found;
}

function visibleTexts(node, out = []) {
  if (node.visible === false) return out;
  if (node.type === 'TEXT') out.push(node);
  for (const child of node.children || []) visibleTexts(child, out);
  return out;
}

// ---------- checks ----------

async function checkModule(node, rules) {
  const issues = [];
  const add = (severity, rule, message, fix) => issues.push({ nodeId: node.id, layer: node.name, severity, rule, message, fix: fix || null });

  if (node.visible === false) {
    add('error', 'hidden', 'Hidden module. Exports and handoff tools still read it.', 'remove');
    return issues;
  }

  if (node.type !== 'INSTANCE') {
    const origin = node.detachedInfo;
    if (origin && origin.type === 'library') add('error', 'detached', 'Detached from a library component. It will not get updates.', 'reattach');
    else if (origin) add('error', 'detached', 'Detached from a component of this file.');
    else if (hasInstances(node)) add('error', 'nested', 'Modules are wrapped in an extra ' + node.type.toLowerCase() + '.', 'unwrap');
    else add('warning', 'loose', 'Loose ' + node.type.toLowerCase() + ', not a component.');
  } else {
    const { main, name } = await describeInstance(node);
    const pattern = toRegExp(rules.modulePattern);
    if (!main) add('error', 'missing', 'The main component is gone.');
    else if (!main.remote && !rules.allowLocal) add('error', 'local', '"' + name + '" is a local component, not a library one.');
    else if (pattern && !pattern.test(name)) add('error', 'name', '"' + name + '" does not match the module name pattern.');

    const stranded = strandedLayers(node);
    if (stranded.length) add('warning', 'stranded', 'Hidden without a property: ' + stranded.slice(0, 3).map((l) => l.name).join(', ') + (stranded.length > 3 ? ` and ${stranded.length - 3} more` : '') + '.');
  }

  const placeholder = toRegExp(rules.placeholderPattern);
  const leftover = placeholder && visibleTexts(node).find((t) => placeholder.test(t.characters));
  if (leftover) add('error', 'placeholder', 'Placeholder copy: "' + shorten(leftover.characters) + '"');
  return issues;
}

async function checkLayout(layout, rules) {
  const issues = [];
  if (layout.layoutMode === 'NONE') {
    issues.push({ nodeId: layout.id, layer: layout.name, severity: 'warning', rule: 'autolayout', message: 'The layout has no auto layout, so modules can drift apart.', fix: null });
  }
  for (const node of layout.children) issues.push(...await checkModule(node, rules));
  return { id: layout.id, name: layout.name, modules: layout.children.length, issues };
}

// A layout is a frame that holds instances directly, or that used to (detached ones count).
function isLayout(node) {
  return node.type === 'FRAME' && node.children.some((c) => c.type === 'INSTANCE' || c.detachedInfo);
}

function findLayouts(roots) {
  const found = [];
  (function walk(nodes) {
    for (const node of nodes) {
      if (isLayout(node)) found.push(node);
      else if (CONTAINERS.includes(node.type)) walk(node.children);
    }
  })(roots);
  return found;
}

// A click on any inner layer should check the layout around it.
function layoutAround(node) {
  let outermost = null;
  for (let n = node; n && n.type !== 'PAGE'; n = n.parent) if (isLayout(n)) outermost = n;
  return outermost;
}

function layoutsFor(selection, page) {
  if (!selection.length) return findLayouts(page.children);
  const all = selection.flatMap((node) => { const l = layoutAround(node); return l ? [l] : findLayouts([node]); });
  return [...new Set(all)];
}

// ---------- fixes ----------

async function loadFonts(texts) {
  const fonts = new Map();
  for (const text of texts) {
    if (!text.characters.length) { if (text.fontName !== figma.mixed) fonts.set(JSON.stringify(text.fontName), text.fontName); continue; }
    for (const font of text.getRangeAllFontNames(0, text.characters.length)) fonts.set(JSON.stringify(font), font);
  }
  await Promise.all([...fonts.values()].map((f) => figma.loadFontAsync(f)));
}

// Layers are matched by name and by order among equal names ("Label", "Label", "Title").
function pairTexts(from, to) {
  const queues = new Map();
  for (const text of to) queues.set(text.name, (queues.get(text.name) || []).concat(text));
  const pairs = [], lost = [];
  for (const text of from) {
    const target = (queues.get(text.name) || []).shift();
    if (target) pairs.push([text, target]); else lost.push(text);
  }
  return { pairs, lost };
}

async function reattach(node) {
  const component = await figma.importComponentByKeyAsync(node.detachedInfo.componentKey);
  const instance = component.createInstance();
  try {
    const { pairs, lost } = pairTexts(visibleTexts(node), visibleTexts(instance));
    if (lost.length) throw new Error('"' + node.name + '" has copy with no place in the library version (' + shorten(lost[0].characters, 30) + '). Fix this one by hand.');
    await loadFonts(pairs.map(([, target]) => target));
    for (const [source, target] of pairs) if (source.characters !== target.characters) target.characters = source.characters;
    node.parent.insertChild(node.parent.children.indexOf(node), instance);
    if (node.layoutSizingHorizontal === 'FILL') instance.layoutSizingHorizontal = 'FILL';
    else { instance.x = node.x; instance.y = node.y; }
    node.remove();
  } catch (error) {
    instance.remove();
    throw error;
  }
}

function unwrap(node) {
  const parent = node.parent;
  let index = parent.children.indexOf(node);
  const { x, y } = node, free = parent.layoutMode === 'NONE', inGroup = node.type === 'GROUP';
  for (const child of [...node.children]) {
    const at = { x: child.x, y: child.y };
    parent.insertChild(index++, child);
    if (free) { child.x = at.x + (inGroup ? 0 : x); child.y = at.y + (inGroup ? 0 : y); }   // group children already use the parent's coordinates
  }
  if (!node.removed) node.remove();                         // an emptied group removes itself
}

async function applyFix(nodeId, fix) {
  const node = await figma.getNodeByIdAsync(nodeId);
  if (!node || node.removed) return;
  if (fix === 'remove') node.remove();
  else if (fix === 'reattach') await reattach(node);
  else if (fix === 'unwrap') unwrap(node);
}

// ---------- plugin ----------

// Rules live in the file, so everyone who opens it lints against the same ones.
function readRules() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(figma.root.getSharedPluginData(RULES_NAMESPACE, 'rules') || '{}')); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}

async function report() {
  const rules = readRules();
  const layouts = [];
  for (const layout of layoutsFor(figma.currentPage.selection, figma.currentPage)) layouts.push(await checkLayout(layout, rules));
  figma.ui.postMessage({ type: 'report', layouts, rules });
}

async function handle(message) {
  if (message.type === 'focus') {
    const node = await figma.getNodeByIdAsync(message.nodeId);
    if (node) { figma.currentPage.selection = [node]; figma.viewport.scrollAndZoomIntoView([node]); }
    return;
  }
  if (message.type === 'rules') figma.root.setSharedPluginData(RULES_NAMESPACE, 'rules', JSON.stringify(message.rules));
  if (message.type === 'fix') {
    const failed = [];
    for (const { nodeId, fix } of message.items) {
      try { await applyFix(nodeId, fix); } catch (error) { failed.push(error.message); }
    }
    figma.commitUndo();
    if (failed.length) figma.notify(failed[0] + (failed.length > 1 ? ` (${failed.length - 1} more)` : ''), { error: true });
  }
  await report();
}

if (typeof figma !== 'undefined' && figma.showUI) {
  figma.showUI(__html__, { width: 380, height: 560, themeColors: true });
  figma.ui.onmessage = (message) => handle(message).catch((error) => figma.notify(error.message, { error: true }));
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(report, 250); };
  figma.on('selectionchange', later);
  figma.on('currentpagechange', later);
}

if (typeof module !== 'undefined') module.exports = { DEFAULTS, checkLayout, checkModule, layoutsFor, pairTexts, applyFix };
