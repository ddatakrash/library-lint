// The few parts of the Figma node tree the plugin touches.
let nextId = 1;

function node(type, name, props = {}, children) {
  const n = { id: String(nextId++), type, name, visible: true, parent: null, removed: false, x: 0, y: 0, ...props };
  const setChildren = (list) => { n.children = list; list.forEach((c) => { c.parent = n; }); };
  if (children || ['FRAME', 'GROUP', 'INSTANCE', 'COMPONENT', 'SECTION', 'PAGE'].includes(type)) setChildren(children || []);
  if (type === 'FRAME') n.layoutMode = props.layoutMode || 'VERTICAL';
  if (type === 'TEXT') Object.assign(n, { fontName: { family: 'Inter', style: 'Regular' }, getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }] });
  if (type === 'INSTANCE') n.getMainComponentAsync = async () => (props.main === undefined ? { name, remote: true, parent: null } : props.main);
  n.remove = () => {
    if (n.parent) n.parent.children = n.parent.children.filter((c) => c !== n);
    n.parent = null; n.removed = true;
  };
  n.insertChild = (index, child) => {
    const old = child.parent;
    if (old) old.children = old.children.filter((c) => c !== child);
    if (old && old.type === 'GROUP' && !old.children.length) old.remove();
    n.children.splice(index, 0, child); child.parent = n;
  };
  return n;
}

const text = (name, characters, props) => node('TEXT', name, { characters, ...props });
const instance = (name, props, children) => node('INSTANCE', name, props, children);

function install(page, library = {}) {
  const find = (n, id) => (n.id === id ? n : (n.children || []).reduce((hit, c) => hit || find(c, id), null));
  global.figma = {
    mixed: Symbol('mixed'),
    getNodeByIdAsync: async (id) => find(page, id),
    loadFontAsync: async () => {},
    importComponentByKeyAsync: async (key) => {
      if (!library[key]) throw new Error('Component not found');
      return { createInstance: library[key] };
    },
  };
}

module.exports = { node, text, instance, install };
