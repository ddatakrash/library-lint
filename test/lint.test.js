const test = require('node:test');
const assert = require('node:assert/strict');
const { node, text, instance, install } = require('./fake-figma');
const { DEFAULTS, checkLayout, layoutsFor, applyFix } = require('../code');

const rulesFound = async (child, rules = {}) => (await checkLayout(node('FRAME', 'Email', {}, [child]), { ...DEFAULTS, ...rules })).issues.map((i) => i.rule);

test('a layout made of library instances is clean', async () => {
  assert.deepEqual(await rulesFound(instance('header', {}, [text('Title', 'Spring sale')])), []);
});

test('finds modules that left the library', async () => {
  assert.deepEqual(await rulesFound(node('FRAME', 'card', { detachedInfo: { type: 'library', componentKey: 'k' } })), ['detached']);
  assert.deepEqual(await rulesFound(instance('card', { main: null })), ['missing']);
  assert.deepEqual(await rulesFound(instance('card', { main: { name: 'card', remote: false } })), ['local']);
  assert.deepEqual(await rulesFound(instance('card', { main: { name: 'card', remote: false } }), { allowLocal: true }), []);
  assert.deepEqual(await rulesFound(node('RECTANGLE', 'photo')), ['loose']);
});

test('the name pattern looks at the component set, not at the variant', async () => {
  const main = { name: 'size=large', remote: true, parent: { type: 'COMPONENT_SET', name: 'card/product' } };
  assert.deepEqual(await rulesFound(instance('x', { main }), { modulePattern: '^card/' }), []);
  assert.deepEqual(await rulesFound(instance('x', { main }), { modulePattern: '^footer' }), ['name']);
});

test('an invalid pattern is ignored instead of breaking the check', async () => {
  assert.deepEqual(await rulesFound(instance('card'), { modulePattern: '(' }), []);
});

test('hidden layers controlled by a boolean property are fine', async () => {
  const controlled = node('FRAME', 'icon', { visible: false, componentPropertyReferences: { visible: 'Icon#1' } });
  assert.deepEqual(await rulesFound(instance('card', {}, [controlled])), []);
  assert.deepEqual(await rulesFound(instance('card', {}, [node('FRAME', 'icon', { visible: false })])), ['stranded']);
});

test('placeholder copy counts only when it is visible', async () => {
  assert.deepEqual(await rulesFound(instance('card', {}, [text('Title', 'Hi {{first_name}}')])), ['placeholder']);
  assert.deepEqual(await rulesFound(instance('card', {}, [text('Title', '{{x}}', { visible: false, componentPropertyReferences: { visible: 'a' } })])), []);
});

test('selecting an inner layer checks the layout around it once', () => {
  const title = text('Title', 'a'), other = text('Body', 'b');
  const email = node('FRAME', 'Email', {}, [instance('card', {}, [title, other])]);
  const page = node('PAGE', 'Page', {}, [node('SECTION', 'Campaign', {}, [email])]);
  assert.deepEqual(layoutsFor([title, other], page), [email]);
  assert.deepEqual(layoutsFor([], page), [email]);
});

test('reattach swaps in the library component and keeps the copy', async () => {
  const detached = node('FRAME', 'card', { detachedInfo: { type: 'library', componentKey: 'card' } }, [text('Label', 'New'), text('Label', 'Only today'), text('Title', 'Spring sale')]);
  const email = node('FRAME', 'Email', {}, [instance('header'), detached, instance('footer')]);
  install(node('PAGE', 'Page', {}, [email]), { card: () => instance('card', {}, [text('Title', 'Title'), text('Label', 'Label'), text('Label', 'Label')]) });
  await applyFix(detached.id, 'reattach');
  assert.deepEqual(email.children.map((c) => c.type), ['INSTANCE', 'INSTANCE', 'INSTANCE']);
  assert.deepEqual(email.children[1].children.map((t) => t.characters), ['Spring sale', 'New', 'Only today']);
});

test('reattach stops when copy would be lost', async () => {
  const detached = node('FRAME', 'card', { detachedInfo: { type: 'library', componentKey: 'card' } }, [text('Legal', 'Terms apply')]);
  const email = node('FRAME', 'Email', {}, [detached]);
  install(node('PAGE', 'Page', {}, [email]), { card: () => instance('card', {}, [text('Title', 'Title')]) });
  await assert.rejects(applyFix(detached.id, 'reattach'), /Terms apply/);
  assert.deepEqual(email.children, [detached]);
});

test('unwrap lifts the modules and keeps their order', async () => {
  for (const type of ['FRAME', 'GROUP']) {
    const wrapper = node(type, 'Wrapper', {}, [instance('b'), instance('c')]);
    const email = node('FRAME', 'Email', {}, [instance('a'), wrapper, instance('d')]);
    install(node('PAGE', 'Page', {}, [email]));
    await applyFix(wrapper.id, 'unwrap');
    assert.equal(email.children.map((c) => c.name).join(''), 'abcd');
  }
});
