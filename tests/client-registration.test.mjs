import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

test('client module registers sidebar tab, header entry and conversation dock', () => {
  const source = fs.readFileSync(fileURLToPath(new URL('../client.js', import.meta.url)), 'utf8')
  let registered = null
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(definition) { registered = definition } } },
    console, Date, setTimeout, clearTimeout, setInterval: () => 1, clearInterval: () => {},
  }, { filename: 'client.js' })
  assert.ok(registered, 'client module must call __ModuleLoader__.load')
  assert.equal(registered.id, '@sysucy/agent-hub')

  const ReactStub = {
    createElement: () => null,
    useState: value => [value, () => {}],
    useEffect: () => {},
    useRef: () => ({ current: null }),
    useCallback: fn => fn,
    useMemo: fn => fn(),
  }
  const module = registered.factory(name => {
    if (name === 'react') return ReactStub
    throw new Error(`unexpected require: ${name}`)
  })
  for (const service of ['slots', 'sidebarRightTabs', 'sidebarRight', 'locale']) {
    assert.ok(module.inject.includes(service), `missing client inject ${service}`)
  }

  const slots = {}
  let tabType = null
  const ctx = {
    effect(fn) { fn() },
    slots: {
      inject(_name, callback) { callback() },
      register(spec, render) { slots[spec.name] = { spec, render }; return () => {} },
    },
    sidebarRightTabs: { register(definition) { tabType = definition; return () => {} } },
    sidebarRight: { openTab() {} },
    locale: { getLocale: () => ({ active: 'zh' }), subscribe: () => () => {} },
  }
  module.apply(ctx)
  assert.equal(tabType?.id, '@sysucy/agent-hub')
  assert.ok(slots['sidebar.right.pane.tab'], 'missing sidebar pane')
  assert.ok(slots['conversation.session.header.utilities'], 'missing header entry')
  const dock = slots['conversation.input.dock']
  assert.ok(dock, 'missing conversation dock')
  assert.equal(dock.spec.id, 'agent-hub-dispatch')
  assert.equal(dock.spec.order, 10)
})
