// 通过最小 React 替身驱动面板行为。
//
// 宿主侧由 routes.test.js 覆盖，但决定“向宿主请求什么”的按钮在客户端，源码级断言
// 看不出一次点击实际产生了哪些参数。这些测试渲染面板、派发真实点击，并读取请求与
// 渲染结果。
//
// `useState` 按组件 hook 保存状态，每次 `setState` 都标记需要重渲染；驱动重复渲染
// 直到没有待处理项，因此一次点击走的是浏览器会走的同一条同步路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const makeElement = () => ({
  style: { setProperty() {} },
  dataset: {},
  attributes: {},
  listeners: {},
  children: [],
  setAttribute(name, value) { this.attributes[name] = String(value) },
  addEventListener(name, listener) { this.listeners[name] = listener },
  appendChild(value) { this.children.push(value) },
  replaceChildren() { this.children = [] },
  remove() {}
})

// 把元素树转成 React 会提交的树：每个函数组件按 React 的调用顺序执行，hook 才能与
// 渲染顺序一一对应。宿主元素（字符串标签）原样返回。
const resolve = (node) => {
  if (Array.isArray(node)) return node.map(resolve)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return resolve(node.type(node.props))
  if (typeof node.type === 'symbol') return resolve(node.children)
  return { type: node.type, props: node.props, children: (node.children || []).map(resolve) }
}

// 已解析树中的第一个宿主 `button`，驱动据此调用 React 会接到点击上的处理器。
const findButton = (node) => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findButton(child)
      if (hit) return hit
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (node.type === 'button') return node
  return findButton(node.children)
}

// 按大括号配平定位组件源码范围，驱动因此不依赖组件被导出（它没有导出：客户端只暴露
// Cordis 插件）。
const componentSource = (source, name) => {
  const start = source.indexOf('function ' + name + '(')
  assert.ok(start >= 0, name + ' not found in the client bundle')
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') {
      depth--
      if (depth === 0) return source.slice(start, i + 1)
    }
  }
  throw new Error('unbalanced braces for ' + name)
}

const mountPanel = ({ fetchImpl, location }) => {
  const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  // 在 launcher 自己的渲染过程中重新赋值：React 的 hook 按组件实例区分，而本驱动
  // 用一个计数器按调用序号索引它们。
  let hooks = []
  let cursor = 0
  let dirty = false
  const effectDeps = []
  let effectCursor = 0
  let pending = []
  const registrations = []
  const docListeners = {}
  let definition = null

  // hook 按调用序号索引。本 bundle 中每个组件都不带 props 和 children 调用，因此一个
  // 计数器足以忠实代替 React 渲染时安装的 dispatcher。
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: Symbol('Fragment'),
    useState: (initial) => {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial
      return [hooks[i], (next) => { hooks[i] = typeof next === 'function' ? next(hooks[i]) : next; dirty = true }]
    },
    useRef: (initial) => {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = { current: initial }
      return hooks[i]
    },
    useEffect: (fn, deps) => {
      // effect 必须真正执行：面板首次列表加载就是其中之一，只记录不执行的 mock 会让
      // 面板永远停在“加载中…”。
      const i = effectCursor++
      const previous = effectDeps[i]
      const changed = !previous || !deps || deps.length !== previous.length ||
        deps.some((d, k) => d !== previous[k])
      if (changed) pending.push({ i, fn, deps })
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn
  }

  const context = {
    console,
    React,
    fetch: fetchImpl,
    setTimeout: () => 0,
    clearTimeout: () => {},
    AbortController: class { constructor() { this.signal = {} } abort() {} },
    localStorage: { getItem: () => null, setItem: () => {} },
    navigator: { language: 'en' },
    document: {
      body: { appendChild() {} },
      documentElement: { dataset: {}, style: { setProperty() {} } },
      head: { appendChild() {} },
      createElement: makeElement,
      querySelector: () => null,
      // 面板打开时会注册 document 级监听器；驱动把它们收起来，测试因此能真的派发
      // Escape 与面板外的按下，而不只是断言源码里出现过某个字符串。
      addEventListener(name, listener) {
        if (!docListeners[name]) docListeners[name] = []
        docListeners[name].push(listener)
      },
      removeEventListener(name, listener) {
        const list = docListeners[name] || []
        const i = list.indexOf(listener)
        if (i >= 0) list.splice(i, 1)
      }
    },
    window: {
      addEventListener() {},
      removeEventListener() {},
      // 交接成功后客户端整页跳转到替代实例；默认吞掉，需要断言的用例传入自己的
      // location.replace。
      location: location || { replace() {} },
      __ModuleLoader__: { load(value) { definition = value } }
    }
  }
  context.globalThis = context

  // 加载真实 bundle，并从它注册的工厂里取回组件，让组件闭包落在 bundle 自己的作用域
  // 上，而不是本测试不得不编造的名字上。
  vm.runInNewContext(source, context, { filename: 'lib/client.js' })
  const factory = definition.factory((name) => {
    if (name === 'react') return React
    throw new Error('unexpected module request: ' + name)
  })
  const slots = {
    inject(name, factory2) { factory2() },
    register(options, render) { registrations.push({ options, render }); return () => {} }
  }
  factory.apply({
    inject(names, mount) {
      if (Array.from(names).indexOf('settingsScope') !== -1) return
      mount({ slots, on() {} })
    },
    on() {}
  })
  const panel = registrations.find((r) => r.options.id === 'instance-manager-panel')
  assert.ok(panel, 'the panel must register itself on shell.overlay')

  // 面板打开前 overlay 不渲染任何内容，因此驱动走与用户相同的两步：从图标打开
  // launcher 菜单，再选择本插件的行。每次渲染都有自己的 hook 作用域，面板的 hook
  // 不会被覆盖。
  const withHooks = (fn) => {
    const previous = hooks
    hooks = []
    cursor = 0
    effectCursor = 0
    try {
      return fn()
    } finally {
      hooks = previous
    }
  }
  const launcher = registrations.find((r) => r.options.id === 'utility-launcher')
  assert.ok(launcher, 'the launcher must register itself on the shell overlay layer')
  const menuIcon = withHooks(() => findButton(resolve(launcher.render())))
  assert.ok(menuIcon, 'the launcher must render a button')
  menuIcon.props.onClick()
  const item = registrations.find((r) => r.options.id === 'instance-manager')
  assert.ok(item, 'this plugin must contribute a row to the launcher menu')
  const menuRow = withHooks(() => findButton(resolve(item.render())))
  assert.ok(menuRow, 'the row must render a button')
  menuRow.props.onClick()
  // 关闭后重新从 launcher 行打开面板，走的是用户真实会走的入口。
  const reopen = () => {
    const row = withHooks(() => findButton(resolve(item.render())))
    row.props.onClick()
  }

  const flush = async () => {
    // 只排空微任务不够：点击处理器会 `await` 真实 fetch，因此驱动持续重渲染，直到
    // 树连续两轮安静。只跑一轮会在请求中途采样面板，把忙碌标签当成最终结果。
    let quiet = 0
    for (let round = 0; round < 200 && quiet < 2; round++) {
      cursor = 0
      effectCursor = 0
      dirty = false
      pending = []
      resolve(panel.render())
      const toRun = pending
      for (const { i, fn, deps } of toRun) {
        effectDeps[i] = deps
        fn()
      }
      quiet = (dirty || toRun.length > 0) ? 0 : quiet + 1
      await new Promise((r) => setImmediate(r))
    }
  }
  const renderTree = () => { cursor = 0; return resolve(panel.render()) }
  return { flush, panel, renderTree, docListeners, reopen }
}

// 已解析的树混合元素与数组（Fragment 解析为其 children 数组），遍历必须同时下降
// 两者。只走元素的遍历在顶层找不到任何东西，因为根本身是数组。
const findAll = (node, predicate, out = []) => {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
    return out
  }
  if (!node || typeof node !== 'object') return out
  if (node.type && predicate(node)) out.push(node)
  for (const child of node.children || []) findAll(child, predicate, out)
  return out
}

const textOf = (node) => {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children || []).map(textOf).join('')
}
const LIST_ONE = {
  ok: true,
  selfVersion: '0.9.10',
  items: [{ port: 3080, managed: true, current: false, ui: true, rowKey: 'local:3080', pid: 1, startedAt: 0 }]
}

const panelWithFetch = (overrides = {}) => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: (init && init.method) || 'GET' })
    const query = String(url).split('?')[1] || ''
    let payload = { ok: true }
    if (/action=list/.test(query)) payload = overrides.list || LIST_ONE
    else if (/action=start/.test(query)) payload = overrides.start || { ok: true, port: 3081, pid: 2 }
    return { json: async () => payload }
  }
  const mounted = mountPanel({ fetchImpl })
  return { panel: mounted, calls, docListeners: mounted.docListeners, reopen: mounted.reopen }
}

const buttonByText = (tree, matcher) =>
  findAll(tree, (n) => n.type === 'button' && matcher.test(textOf(n)))[0]

const LIST_FULL = {
  ok: true,
  selfVersion: '0.13.1',
  items: [{
    port: 3080, managed: true, current: true, ui: true, rowKey: 'local:3080',
    pid: 1959, startedAt: Date.now() - 45 * 60 * 1000,
    rss: Math.round(1.06 * 1024 * 1024 * 1024),
    version: '0.15.0', sessions: 7, activeJobs: 2
  }]
}

test('the status row shows every field in both its text and its tooltip', async () => {
  const { panel } = panelWithFetch({ list: LIST_FULL })
  await panel.flush()
  const line = findAll(panel.renderTree(), (n) => n.props.className === 'dshim-line2')[0]
  assert.ok(line, 'a row must render its status line')
  const rendered = textOf(line)
  assert.equal(line.props.title, rendered, 'the tooltip carries the whole status string')
  // 逐个字段断言：只匹配 pid 会让「其余字段都不渲染」也通过测试。
  for (const expected of [
    /pid 1959/, /up \d+m/, /1\.06 GB/, /v0\.15\.0/, /7 sessions/, /2 background jobs/, /this panel/
  ]) {
    assert.match(rendered, expected, 'the rendered line must keep ' + expected)
    assert.match(line.props.title, expected, 'the tooltip must keep ' + expected)
  }

  const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const rule = source.match(/\.dshim-line2\{[^}]*\}/)[0]
  assert.doesNotMatch(rule, /text-overflow:ellipsis/, 'an ellipsis would hide the fields again')
  assert.match(rule, /white-space:normal/, 'the status line wraps when the row is narrow')
})

test('the row renders host, manager and launch CLI versions and their skew badges', async () => {
  const { panel } = panelWithFetch({
    list: {
      ok: true,
      selfVersion: '0.15.0',
      selfManagerVersion: '0.15.0',
      selfHostVersion: '0.4.0-rc.1',
      selfLauncherVersion: '0.4.0-rc.1',
      startupCli: { kind: 'node-bin', path: '/opt/dsh/lib/bin.js', version: '0.4.0-rc.1' },
      items: [
        {
          port: 3080, managed: true, current: true, ui: true, rowKey: 'local:3080',
          pid: 1, startedAt: 0, version: '0.15.0', managerVersion: '0.15.0',
          hostVersion: '0.4.0-rc.1', launcherVersion: '0.4.0-rc.1',
          launcherKind: 'node-bin', launcher: 'web', runtime: 'node'
        },
        {
          port: 3081, managed: true, current: false, ui: true, rowKey: 'local:3081',
          pid: 2, startedAt: 0, version: '0.14.0', managerVersion: '0.14.0',
          hostVersion: '0.4.0-rc.1', launcherVersion: '0.4.0-rc.1',
          launcherKind: 'cli', launcher: 'desktop', runtime: 'desktop'
        },
        {
          port: 3082, managed: true, current: false, ui: true, rowKey: 'local:3082',
          pid: 3, startedAt: 0, version: '0.15.0', managerVersion: '0.15.0',
          hostVersion: '0.4.0-rc.2', launcherVersion: '0.4.0-rc.1',
          launcherKind: 'cli', launcher: 'web', runtime: 'node'
        }
      ]
    }
  })
  await panel.flush()
  const tree = panel.renderTree()
  const lines = findAll(tree, (n) => n.props.className === 'dshim-line2')
  assert.equal(lines.length, 3)
  assert.match(textOf(lines[0]), /DSH v0\.4\.0-rc\.1 · mgr v0\.15\.0 · cli v0\.4\.0-rc\.1/)
  assert.match(textOf(lines[1]), /DSH v0\.4\.0-rc\.1 · mgr v0\.14\.0 · cli v0\.4\.0-rc\.1/)
  assert.match(textOf(lines[2]), /DSH v0\.4\.0-rc\.2 · mgr v0\.15\.0 · cli v0\.4\.0-rc\.1/)
  const managerSkew = findAll(tree, (n) => n.props.className === 'dshim-badge dshim-badge-old')
  assert.equal(managerSkew.length, 1)
  assert.match(managerSkew[0].props.title, /manager v0\.14\.0.*panel runs v0\.15\.0/)
  const hostSkew = findAll(tree, (n) => n.props.className === 'dshim-badge dshim-badge-host')
  assert.equal(hostSkew.length, 2, 'one DSH host skew and one launcher/DSH skew')
  assert.ok(hostSkew.some((badge) => /DSH v0\.4\.0-rc\.2.*v0\.4\.0-rc\.1/.test(badge.props.title)))
  assert.ok(hostSkew.some((badge) => /CLI v0\.4\.0-rc\.1.*v0\.4\.0-rc\.2/.test(badge.props.title)))
})

test('the panel closes on Escape', async () => {
  const { panel, docListeners } = panelWithFetch()
  await panel.flush()
  assert.ok(panel.renderTree(), 'the panel opens from the utility menu')
  const onKey = (docListeners.keydown || []).slice(-1)[0]
  assert.ok(onKey, 'an open panel must listen for keydown')
  onKey({ key: 'Escape' })
  await panel.flush()
  assert.equal(panel.renderTree(), null, 'Escape dismisses the panel')
})

test('a press outside the panel closes it, a press inside keeps it open', async () => {
  const { panel, docListeners } = panelWithFetch()
  await panel.flush()
  const onDown = (docListeners.mousedown || []).slice(-1)[0]
  assert.ok(onDown, 'an open panel must listen for presses outside it')

  onDown({ target: { closest: (selector) => selector === '.dshim-panel' ? {} : null } })
  await panel.flush()
  assert.ok(panel.renderTree(), 'a press on a row inside the panel must not dismiss it')

  onDown({ target: { closest: () => null } })
  await panel.flush()
  assert.equal(panel.renderTree(), null, 'a press outside the panel dismisses it')
})

test('dismissing the panel mid-start does not let the start be submitted twice', async () => {
  let settleStart
  const startGate = new Promise((resolve) => { settleStart = resolve })
  let startCalls = 0
  const mounted = mountPanel({
    fetchImpl: async (url) => {
      const query = String(url).split('?')[1] || ''
      if (/action=start/.test(query)) {
        startCalls++
        await startGate
        return { json: async () => ({ ok: true, port: 3081, pid: 2 }) }
      }
      if (/action=list/.test(query)) return { json: async () => LIST_ONE }
      return { json: async () => ({ ok: true }) }
    }
  })
  await mounted.flush()
  buttonByText(mounted.renderTree(), /New instance/).props.onClick()
  assert.equal(startCalls, 1, 'the first click starts a request')

  // 请求还在途时收起面板，再从 launcher 行打开：新的 PanelBody 不能重新变得可点。
  ;(mounted.docListeners.keydown || []).slice(-1)[0]({ key: 'Escape' })
  await mounted.flush()
  assert.equal(mounted.renderTree(), null, 'the panel is dismissed')
  mounted.reopen()
  await mounted.flush()
  const busyButton = buttonByText(mounted.renderTree(), /Starting|New instance/)
  assert.ok(busyButton, 'the start button is still rendered')
  assert.equal(busyButton.props.disabled, true, 'an in-flight start keeps the button disabled after reopening')
  busyButton.props.onClick()
  await mounted.flush()
  assert.equal(startCalls, 1, 'a second click must not launch another instance')

  settleStart()
  await mounted.flush()
  assert.equal(buttonByText(mounted.renderTree(), /New instance/).props.disabled, false,
    'the button returns to idle once the request settles')
})

test('the start button sends the typed port, and omits it when left empty', async () => {
  const { panel, calls } = panelWithFetch()
  await panel.flush()

  // 空字段：请求完全不能携带 port。空字符串会被客户端的查询构造器丢弃，但字面量
  // "0" 或 "undefined" 到达宿主正是这里要防的一类缺陷。
  let tree = panel.renderTree()
  buttonByText(tree, /New instance/).props.onClick()
  await panel.flush()
  const startCalls = calls.filter((c) => /action=start/.test(c.url))
  assert.equal(startCalls.length, 1)
  assert.equal(startCalls[0].method, 'POST')
  assert.doesNotMatch(startCalls[0].url, /port=/, 'an empty field must not send a port')

  // 输入的端口必须原样出现。
  const { panel: panel2, calls: calls2 } = panelWithFetch()
  await panel2.flush()
  tree = panel2.renderTree()
  const input = findAll(tree, (n) => n.type === 'input')[0]
  assert.ok(input, 'the port field must be rendered')
  input.props.onChange({ target: { value: '3333' } })
  await panel2.flush()
  tree = panel2.renderTree()
  buttonByText(tree, /New instance/).props.onClick()
  await panel2.flush()
  const typed = calls2.filter((c) => /action=start/.test(c.url))
  assert.equal(typed.length, 1)
  assert.match(typed[0].url, /port=3333/)
})

test('the start button leaves the busy state after the host answers', async () => {
  const { panel } = panelWithFetch()
  await panel.flush()
  buttonByText(panel.renderTree(), /New instance/).props.onClick()
  await panel.flush()
  // 请求结束后按钮仍标着“启动中…”，等于面板把自己锁在所有后续操作之外。
  const after = buttonByText(panel.renderTree(), /New instance/)
  assert.ok(after, 'the start button must return to its idle label')
  assert.equal(after.props.disabled, false, 'the start button must be usable again')
})

test('a failed follow-up refresh still releases the busy state', async () => {
  // `starting` 在运行操作后刷新的同一个 finally 中复位，且早于刷新：刷新抛出异常
  // 时，屏幕上绝不能留下被禁用的“启动中…”按钮——那会让面板锁在所有后续操作之外。
  let listCalls = 0
  const panel = mountPanel({
    fetchImpl: async (url) => {
      const query = String(url).split('?')[1] || ''
      if (/action=start/.test(query)) return { json: async () => ({ ok: true, port: 3081, pid: 2 }) }
      if (/action=list/.test(query)) {
        listCalls += 1
        // 首次列表加载（挂载 effect）成功；start 之后的刷新失败。
        if (listCalls > 1) throw new Error('list read failed')
        return { json: async () => LIST_ONE }
      }
      return { json: async () => ({ ok: true }) }
    }
  })
  await panel.flush()
  buttonByText(panel.renderTree(), /New instance/).props.onClick()
  await panel.flush()
  const after = buttonByText(panel.renderTree(), /New instance/)
  assert.ok(after, 'a failed refresh must not leave the button on its busy label')
  assert.equal(after.props.disabled, false, 'the start button must be usable again')
})

test('the start button reports a refused port instead of staying busy', async () => {
  const { panel } = panelWithFetch({
    start: { ok: false, code: 'port_in_use', port: 3333, error: 'port 3333 is already in use' }
  })
  await panel.flush()
  const input = findAll(panel.renderTree(), (n) => n.type === 'input')[0]
  input.props.onChange({ target: { value: '3333' } })
  await panel.flush()
  buttonByText(panel.renderTree(), /New instance/).props.onClick()
  await panel.flush()
  const tree = panel.renderTree()
  assert.ok(buttonByText(tree, /New instance/), 'the button must return to idle after a refusal')
  assert.match(textOf(tree), /already in use/, 'the host error must reach the panel')
})

test('the stop button arms in a warning state and only stops on the second click', async () => {
  const { panel, calls } = panelWithFetch()
  await panel.flush()
  const stop = buttonByText(panel.renderTree(), /Stop/)
  assert.ok(stop, 'a stoppable row must render a stop button')
  assert.equal(stop.props.className, 'dshim-btn-danger', 'idle state keeps the error outline')

  stop.props.onClick({ stopPropagation() {} })
  await panel.flush()
  const armed = buttonByText(panel.renderTree(), /Confirm/)
  assert.ok(armed, 'the first click must arm rather than stop')
  assert.equal(armed.props.className, 'dshim-btn-warn', 'the armed state uses the warning style')
  assert.equal(calls.filter((c) => /action=stop/.test(c.url)).length, 0, 'arming must not stop anything')

  armed.props.onClick({ stopPropagation() {} })
  await panel.flush()
  assert.equal(calls.filter((c) => /action=stop/.test(c.url)).length, 1, 'the second click performs the stop')
})

test('the stop confirmation warns about live sessions and background jobs', async () => {
  const list = {
    ok: true,
    selfVersion: '0.15.0',
    items: [{
      port: 3080, managed: true, current: false, ui: true, rowKey: 'local:3080',
      pid: 1, startedAt: 0, sessions: 3, activeJobs: 2
    }]
  }
  const { panel } = panelWithFetch({ list })
  await panel.flush()
  assert.equal(findAll(panel.renderTree(), (n) => n.props.className === 'dshim-stopwarn').length, 0,
    'the warning appears only after the first click arms the stop')
  buttonByText(panel.renderTree(), /Stop/).props.onClick({ stopPropagation() {} })
  await panel.flush()
  const warning = findAll(panel.renderTree(), (n) => n.props.className === 'dshim-stopwarn')[0]
  assert.ok(warning, 'the armed stop must carry the activity warning')
  assert.match(textOf(warning), /3 live sessions, 2 background jobs/)
})

test('stop-all warns about the active work it will interrupt before the second click', async () => {
  const list = {
    ok: true,
    selfVersion: '0.15.0',
    items: [
      { port: 3080, managed: true, current: false, ui: true, rowKey: 'local:3080', sessions: 2, activeJobs: 1 },
      { port: 3081, managed: true, current: false, ui: true, rowKey: 'local:3081', sessions: 1, activeJobs: 2 },
      {
        port: 3082, managed: true, current: false, ui: true, rowKey: 'local:3082',
        runtime: 'desktop', sessions: 5, activeJobs: 4
      }
    ]
  }
  const { panel, calls } = panelWithFetch({ list })
  await panel.flush()
  buttonByText(panel.renderTree(), /^Stop all$/).props.onClick()
  await panel.flush()
  const warning = findAll(panel.renderTree(), (n) => n.props.className === 'dshim-note dshim-stopwarn')[0]
  assert.ok(warning, 'the armed batch stop must warn before stopping')
  assert.match(textOf(warning), /3 live sessions, 3 background jobs/,
    'desktop activity is excluded because stop-all never stops that host')
  assert.equal(calls.filter((c) => /action=stop-all/.test(c.url)).length, 0,
    'the first click only arms the confirmation')
  buttonByText(panel.renderTree(), /Confirm stop all/).props.onClick()
  await panel.flush()
  assert.equal(calls.filter((c) => /action=stop-all/.test(c.url)).length, 1)
})

// 诊断面是抽屉里的第三个标签。它读的是本机共享文件，因此必须带上该实例的 pid——
// 崩溃记录用它区分本机的多个实例，而 pid 只有实例列表里有。
const DIAGNOSTICS_REPLY = {
  ok: true,
  port: 3080,
  pid: 1,
  crash: { exists: true, truncated: false, lines: ['[t] uncaughtException pid=1 port=3080', 'Error: boom'] },
  selfExit: { exists: true, truncated: false, lines: ['[t] self-exit trigger=stop-self pid=1 port=3080'] },
  requests: { exists: true, truncated: false, lines: ['[t] action=stop instance=3080 peer=127.0.0.1 ua=browser'] }
}

const panelWithDiagnostics = () => {
  const calls = []
  const panel = mountPanel({
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: (init && init.method) || 'GET' })
      const query = String(url).split('?')[1] || ''
      if (/action=diagnostics/.test(query)) return { json: async () => DIAGNOSTICS_REPLY }
      if (/action=list/.test(query)) return { json: async () => LIST_ONE }
      return { json: async () => ({ ok: true }) }
    }
  })
  return { panel, calls }
}

test('the diagnostics tab asks the host for that instance and shows what the request log records', async () => {
  const { panel, calls } = panelWithDiagnostics()
  await panel.flush()

  // 先展开该行。
  const row = findAll(panel.renderTree(), (n) => n.type === 'div' && /dshim-row/.test(n.props.className))[0]
  assert.ok(row, 'the panel must render an instance row')
  row.props.onClick()
  await panel.flush()

  const diagTab = buttonByText(panel.renderTree(), /Diagnostics/)
  assert.ok(diagTab, 'the drawer must offer a diagnostics tab')
  diagTab.props.onClick()
  await panel.flush()

  const diagCalls = calls.filter((c) => /action=diagnostics/.test(c.url))
  assert.equal(diagCalls.length, 1, '点击标签只读取一次诊断面')
  assert.match(diagCalls[0].url, /port=3080/, '请求必须带上该行的端口')
  assert.match(diagCalls[0].url, /pid=1/, '崩溃记录按 pid 归属，因此 pid 必须一起发出')
  assert.doesNotMatch(diagCalls[0].url, /peer=/, '诊断面不走 fleet，因此不得发 peer')

  const text = textOf(panel.renderTree())
  assert.match(text, /uncaughtException pid=1/, '崩溃记录出现在抽屉里')
  // 写操作追踪含有对端地址与 User-Agent，读者必须先看到这份说明。
  assert.match(text, /peer address/)
  assert.match(text, /peer=127\.0\.0\.1/)
})

test('a remote row offers no diagnostics tab, since the files are local', async () => {
  const remote = {
    ok: true,
    selfVersion: '0.9.10',
    items: [{ port: 3080, managed: true, current: false, ui: true, remote: true, source: 'lab', pid: 9, rowKey: 'lab:3080' }]
  }
  const panel = mountPanel({
    fetchImpl: async (url) => {
      const query = String(url).split('?')[1] || ''
      return { json: async () => (/action=list/.test(query) ? remote : { ok: true }) }
    }
  })
  await panel.flush()
  const row = findAll(panel.renderTree(), (n) => n.type === 'div' && /dshim-row/.test(n.props.className))[0]
  row.props.onClick()
  await panel.flush()
  const tabs = findAll(panel.renderTree(), (n) => n.type === 'button')
  const labels = tabs.map(textOf)
  assert.ok(labels.includes('stdout') && labels.includes('stderr'))
  assert.equal(labels.includes('Diagnostics'), false, '远端行挂上它只会读到本机同号端口的记录')
})

// 重启与停止一样是破坏性操作，因此同样两步确认。两者共用一个按行索引的确认状态，
// 不记动作就无法分辨待确认的是哪一个按钮——这是共用状态机必须守住的那条性质。
test('the restart button arms before restarting, on its own port', async () => {
  const { panel, calls } = panelWithFetch()
  await panel.flush()
  const restart = buttonByText(panel.renderTree(), /^Restart$/)
  assert.ok(restart, 'a stoppable non-current row must render a restart button')
  assert.equal(restart.props.disabled, false)

  restart.props.onClick({ stopPropagation() {} })
  await panel.flush()
  assert.equal(calls.filter((c) => /action=restart/.test(c.url)).length, 0, 'arming must not restart anything')
  const armed = buttonByText(panel.renderTree(), /Confirm restart/)
  assert.ok(armed, 'the first click must arm rather than restart')
  assert.equal(armed.props.className, 'dshim-btn-warn')
  // 待确认的只有一个动作：停止按钮不得同时进入待确认状态。
  assert.equal(buttonByText(panel.renderTree(), /^Confirm\?$/), undefined,
    '两个按钮共用一个确认键时，待确认的必须是被点击的那一个')

  armed.props.onClick({ stopPropagation() {} })
  await panel.flush()
  const restartCalls = calls.filter((c) => /action=restart/.test(c.url))
  assert.equal(restartCalls.length, 1, 'the second click performs the restart')
  assert.equal(restartCalls[0].method, 'POST', '重启是写操作，必须 POST')
  assert.match(restartCalls[0].url, /port=3080/, '重启的是这一行的原端口')
})

test('the session row shows the folded title and lineage instead of a bare short id', async () => {
  const withSession = (sessions) => {
    const panel = mountPanel({
      fetchImpl: async (url) => {
        const query = String(url).split('?')[1] || ''
        if (/action=list/.test(query)) return { json: async () => LIST_ONE }
        if (/action=sessions/.test(query)) return { json: async () => ({ ok: true, port: 3080, total: sessions.length, sessions }) }
        return { json: async () => ({ ok: true }) }
      }
    })
    return panel
  }

  const panel = withSession([
    {
      id: 'abcdef0123456789',
      createdAt: 1,
      title: 'fix login redirect',
      cwd: '/w/myproject',
      agentPreset: 'reviewer',
      parentSession: 'aaa',
      delegationDepth: 2,
      events: 47
    }
  ])
  await panel.flush()
  const row = findAll(panel.renderTree(), (n) => n.type === 'div' && /dshim-row/.test(n.props.className))[0]
  row.props.onClick()
  await panel.flush()
  const text = textOf(panel.renderTree())
  assert.match(text, /fix login redirect/, '折叠标题替代没有辨识度的短 id')
  assert.doesNotMatch(text, /abcdef01/, '有标题时不再显示短 id')
  assert.match(text, /myproject/)
  assert.match(text, /\[reviewer\]/, '预设说明这个会话由哪个预设组装')
  assert.match(text, /↧2/, '委派深度把它与顶层会话区分开')
  assert.match(text, /47 ev/)

  // 旧实例的应答只有 id：短 id 必须原样保留，而不是渲染成空。
  const legacy = withSession([{ id: 'abcdef0123456789', createdAt: 1, cwd: '/w/myproject', events: 47 }])
  await legacy.flush()
  const legacyRow = findAll(legacy.renderTree(), (n) => n.type === 'div' && /dshim-row/.test(n.props.className))[0]
  legacyRow.props.onClick()
  await legacy.flush()
  assert.match(textOf(legacy.renderTree()), /abcdef01/)
})

test('the restart button stays disabled on the current instance when no session tool is available', async () => {
  const current = {
    ok: true,
    selfVersion: '0.9.10',
    items: [{ port: 3080, managed: true, current: true, ui: true, pid: 1, startedAt: 0 }]
  }
  const panel = mountPanel({
    fetchImpl: async (url) => {
      const query = String(url).split('?')[1] || ''
      return { json: async () => (/action=list/.test(query) ? current : { ok: true }) }
    }
  })
  await panel.flush()
  const restart = buttonByText(panel.renderTree(), /^Restart$/)
  assert.ok(restart)
  assert.equal(restart.props.disabled, true, '没有可托管的会话时，重启仍会带走正在服务面板的进程')
  assert.match(restart.props.title, /no tmux or screen/)
  // 停止仍然可用：这两道关卡各自拒绝各自的动作。
  assert.equal(buttonByText(panel.renderTree(), /Stop current/).props.disabled, false)
})

test('the current instance restarts by handing off to a session and navigating to the replacement', async () => {
  const current = {
    ok: true,
    selfVersion: '0.9.10',
    selfSession: 'tmux',
    items: [{ port: 3080, managed: true, current: true, ui: true, pid: 1, startedAt: 0 }]
  }
  const calls = []
  const navigations = []
  const panel = mountPanel({
    location: { replace: (url) => navigations.push(url) },
    fetchImpl: async (url) => {
      calls.push(String(url))
      const query = String(url).split('?')[1] || ''
      if (/action=list/.test(query)) return { json: async () => current }
      return {
        json: async () => ({
          ok: true,
          code: 'handoff',
          port: 3081,
          session: { tool: 'tmux', name: 'dshim-3081' },
          url: 'http://127.0.0.1:3081/?token=TESTTOKEN'
        })
      }
    }
  })
  await panel.flush()
  const restart = buttonByText(panel.renderTree(), /^Restart$/)
  assert.ok(restart, 'a detected session tool makes the current instance restartable')
  assert.equal(restart.props.disabled, false)
  assert.match(restart.props.title, /tmux\/screen/)

  restart.props.onClick({ stopPropagation() {} })
  await panel.flush()
  const armed = buttonByText(panel.renderTree(), /Confirm restart/)
  assert.ok(armed, 'handoff still asks for confirmation first')
  armed.props.onClick({ stopPropagation() {} })
  await panel.flush()

  const restartCalls = calls.filter((u) => /action=restart/.test(u))
  assert.equal(restartCalls.length, 1)
  assert.match(restartCalls[0], /port=3080/)
  // 交接成功不是"刷新当前页面"：旧进程即将退出，页面必须直接落到替代实例上。
  assert.deepEqual(navigations, ['http://127.0.0.1:3081/?token=TESTTOKEN'])
  assert.equal(calls.filter((u) => /action=list/.test(u)).length, 1,
    '跳转后不再刷新旧实例的列表')
})
