import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowDownLeft, ArrowUpRight, Bell, Boxes, Check, ChevronDown, CircleHelp,
  Clock3, Command, CreditCard, IndianRupee, LayoutDashboard, LogOut, Menu, Mic,
  Package, Plus, Search, Settings2, ShieldCheck, ShoppingBag, Sparkles, Users,
  Volume2, X, Zap,
} from 'lucide-react'
import { api, money, websocketUrl } from './api'

const nav = [
  { id: 'overview', name: 'Overview', icon: LayoutDashboard },
  { id: 'voice', name: 'Voice assistant', icon: Mic },
  { id: 'ledger', name: 'Live ledger', icon: CreditCard },
  { id: 'customers', name: 'Customers', icon: Users },
  { id: 'inventory', name: 'Inventory', icon: Boxes },
  { id: 'approvals', name: 'Approvals', icon: ShieldCheck },
]

function App() {
  const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('vanikhata-user') || 'null'))
  const [page, setPage] = useState('overview')
  const [started, setStarted] = useState(false)
  const [mobileNav, setMobileNav] = useState(false)
  const [stats, setStats] = useState(null)
  const [customers, setCustomers] = useState([])
  const [products, setProducts] = useState([])
  const [transactions, setTransactions] = useState([])
  const [approvals, setApprovals] = useState([])
  const [logs, setLogs] = useState([])
  const [toast, setToast] = useState('')
  const [socketState, setSocketState] = useState('connecting')
  const [geminiConfigured, setGeminiConfigured] = useState(false)

  const refresh = useCallback(async () => {
    if (!localStorage.getItem('vanikhata-token')) return
    try {
      const [s, c, p, t, a, l, health] = await Promise.all([
        api('/dashboard/stats'), api('/customers'), api('/products'), api('/transactions'),
        api('/approvals'), api('/agent/logs'), api('/health'),
      ])
      setStats(s); setCustomers(c); setProducts(p); setTransactions(t); setApprovals(a); setLogs(l)
      setGeminiConfigured(health.gemini_configured)
    } catch (error) {
      setToast(error.message)
    }
  }, [])

  useEffect(() => { refresh() }, [refresh, user])
  useEffect(() => {
    const expire = () => setUser(null)
    window.addEventListener('auth-expired', expire)
    return () => window.removeEventListener('auth-expired', expire)
  }, [])
  useEffect(() => {
    const token = localStorage.getItem('vanikhata-token')
    if (!token) return
    const ws = new WebSocket(websocketUrl('/ws/dashboard', token))
    ws.onopen = () => setSocketState('live')
    ws.onclose = () => setSocketState('offline')
    ws.onmessage = () => refresh()
    return () => ws.close()
  }, [user, refresh])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3600)
    return () => clearTimeout(timer)
  }, [toast])

  function signOut() {
    localStorage.removeItem('vanikhata-token')
    localStorage.removeItem('vanikhata-user')
    setUser(null)
  }
  function onLogin(value) {
    localStorage.setItem('vanikhata-token', value.access_token)
    localStorage.setItem('vanikhata-user', JSON.stringify(value.user))
    setUser(value.user)
  }

  if (!user) return started ? <Login onLogin={onLogin} onBack={() => setStarted(false)} /> : <Landing onStart={() => setStarted(true)} />

  return (
    <div className="app-shell">
      {mobileNav && <button className="mobile-backdrop" onClick={() => setMobileNav(false)} aria-label="Close menu" />}
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand"><div className="brand-mark"><Volume2 size={20} /></div><div><b>VaniKhata</b><small>STORE INTELLIGENCE</small></div></div>
        <div className="shop-chip"><div className="shop-avatar">{user.shop_name?.slice(0, 1) || 'V'}</div><div><b>{user.shop_name}</b><small>Retail workspace</small></div><ChevronDown size={16} /></div>
        <div className="nav-caption">WORKSPACE</div>
        <nav>{nav.map(item => <button key={item.id} onClick={() => { setPage(item.id); setMobileNav(false) }} className={`nav-item ${page === item.id ? 'active' : ''}`}><item.icon size={18} /><span>{item.name}</span>{item.id === 'approvals' && stats?.pending_approvals > 0 && <em>{stats.pending_approvals}</em>}</button>)}</nav>
        <div className="sidebar-bottom">
          <div className="help-card"><div className="help-icon"><CircleHelp size={17} /></div><b>Need a hand?</b><p>Your assistant is ready whenever you are.</p><button onClick={() => setPage('voice')}>Talk to Vani <ArrowUpRight size={14} /></button></div>
          <button className="profile" onClick={signOut}><div className="profile-avatar">{user.name?.slice(0, 1) || 'O'}</div><div className="profile-info"><b>{user.name}</b><small>{user.role === 'owner' ? 'Shop owner' : 'Team member'}</small></div><LogOut size={16} /></button>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar"><button className="mobile-menu" onClick={() => setMobileNav(true)}><Menu size={20} /></button><div className="breadcrumb">Workspace <span>/</span> <b>{nav.find(item => item.id === page)?.name}</b></div><div className="topbar-actions"><div className="connection"><i className={socketState === 'live' ? 'online' : ''} />{socketState === 'live' ? 'Live updates' : 'Connecting'}</div><button className="icon-btn" title="Notifications" onClick={() => setPage('approvals')}><Bell size={18} />{stats?.pending_approvals > 0 && <i />}</button><div className="top-avatar">{user.name?.slice(0, 1)}</div></div></header>
        <div className="content">
          {page === 'overview' && <Dashboard stats={stats} products={products} onNavigate={setPage} />}
          {page === 'voice' && <VoicePage products={products} onRefresh={refresh} onToast={setToast} onNavigate={setPage} logs={logs} geminiConfigured={geminiConfigured} />}
          {page === 'ledger' && <LedgerPage transactions={transactions} customers={customers} />}
          {page === 'customers' && <CustomersPage customers={customers} onRefresh={refresh} onToast={setToast} />}
          {page === 'inventory' && <InventoryPage products={products} onRefresh={refresh} onToast={setToast} />}
          {page === 'approvals' && <ApprovalsPage approvals={approvals} canApprove={user.role === 'owner'} onRefresh={refresh} onToast={setToast} />}
        </div>
      </main>
      {toast && <div className="toast"><span className="toast-dot" />{toast}<button onClick={() => setToast('')}><X size={15} /></button></div>}
    </div>
  )
}

function Landing({ onStart }) {
  const activity = [
    { ini: 'RK', name: 'Ramesh Kirana', note: 'Credit added · Today', amt: '+1,200', tone: 'g' },
    { ini: 'SG', name: 'Sita General Store', note: 'Payment received · Yesterday', amt: '−850', tone: 'o' },
    { ini: 'MT', name: 'Mohan Traders', note: 'Due in 2 days', amt: '+2,400', tone: 'p' },
  ]
  return <div className="lp">
    <header className="lp-nav">
      <div className="lp-logo">vani<i>khata</i></div>
      <nav><a href="#why">Why VaniKhata</a><a href="#how">How it works</a><a href="#preview">Product preview</a></nav>
      <button className="lp-btn" onClick={onStart}>Start tracking credit <ArrowUpRight size={15} /></button>
    </header>
    <main className="lp-hero" id="top">
      <section className="lp-copy">
        <div className="lp-eyebrow"><span /> YOUR CUSTOMER CREDIT, UNDER CONTROL</div>
        <h1>Give credit<br /><em>with clarity.</em></h1>
        <p>A simpler way to keep track of the credit you give your customers. Speak an entry in Hindi or English, and every balance stays together in one clear ledger.</p>
        <div className="lp-actions"><button className="lp-btn big" onClick={onStart}>Start tracking credit <ArrowUpRight size={16} /></button><a className="lp-link" href="#how">See how it works ↓</a></div>
        <div className="lp-trust"><span><Check size={13} /></span> Made for the everyday business of trust</div>
      </section>
      <section className="lp-visual" id="preview">
        <div className="lp-float f1"><div className="lp-fic g"><CreditCard size={16} /></div><div><small>Credit recorded</small><b>Just now</b></div><Check size={14} /></div>
        <div className="lp-card">
          <div className="lp-card-top"><div className="lp-mini"><span>V</span> vanikhata</div><div className="lp-dots"><i /><i /><i /></div></div>
          <div className="lp-pill">EXAMPLE</div>
          <small className="lp-cap">LEDGER OVERVIEW</small>
          <div className="lp-bal-label">Outstanding balance</div>
          <div className="lp-bal">₹1,07,100 <em>↗ 4.8%</em></div>
          <div className="lp-sub">Across 6 customers</div>
          <div className="lp-recent"><span>Recent activity</span><a>View all ↗</a></div>
          {activity.map(a => <div className="lp-row" key={a.name}><div className={`lp-av ${a.tone}`}>{a.ini}</div><div><b>{a.name}</b><small>{a.note}</small></div><strong>{a.amt}</strong></div>)}
        </div>
        <div className="lp-float f2"><div className="lp-fic o"><Sparkles size={16} /></div><div><small>A clearer picture</small><b>All in one place</b></div></div>
        <div className="lp-note">Illustrative ledger preview · Sample data</div>
      </section>
    </main>
    <section className="lp-features" id="why">
      <div className="lp-eyebrow"><span /> A LEDGER THAT WORKS FOR YOU</div>
      <h2>Clear records make<br />better relationships.</h2>
      <p>When credit is part of how you do business, keeping the details straight should feel simple.</p>
      <div className="lp-fgrid" id="how">
        {[
          { n: '01 / BALANCES', icon: IndianRupee, t: 'Know what\u2019s outstanding.', d: 'See customer credit together, so you can get a clearer picture at a glance.' },
          { n: '02 / FOLLOW-THROUGH', icon: Clock3, t: 'Keep the next step in view.', d: 'Bring due dates and recent activity into one place, ready when you need them.', dark: true },
          { n: '03 / AI-ASSISTED', icon: Sparkles, t: 'Spend less time piecing it together.', d: 'Use an AI-assisted ledger to make your customer credit easier to understand.' },
        ].map(f => <button key={f.n} className={`lp-fcard ${f.dark ? 'dark' : ''}`} onClick={onStart}><div className="lp-ficon"><f.icon size={20} /></div><small>{f.n}</small><b>{f.t}</b><p>{f.d}</p><ArrowUpRight size={16} className="lp-farrow" /></button>)}
      </div>
    </section>
    <section className="lp-stats">{[['10×', 'faster ledger entries'], ['3 langs', 'Hindi, Hinglish, English'], ['₹0', 'lost to forgotten dues'], ['24/7', 'always in sync']].map(([v, l]) => <div key={l}><b>{v}</b><span>{l}</span></div>)}</section>
    <section className="lp-steps" id="steps">
      <div className="lp-eyebrow"><span /> HOW IT WORKS</div>
      <h2>Three steps. <em>No typing.</em></h2>
      <div className="lp-sgrid">{[
        { n: '1', t: 'Say it', d: '“Ramesh ke khate mein 12 tin oil daal do.” Speak naturally, even mid-correction.' },
        { n: '2', t: 'Vani checks it', d: 'Customer, stock and credit limit are verified before anything is saved.' },
        { n: '3', t: 'Approve & done', d: 'Over-limit orders wait for the owner. Everything else is recorded instantly.' },
      ].map(s => <div className="lp-step" key={s.n}><span>{s.n}</span><b>{s.t}</b><p>{s.d}</p></div>)}</div>
    </section>
    <section className="lp-quotes">{[
      ['“I stopped carrying a notebook. I just talk and the khata is updated.”', 'Ramesh · Kirana owner'],
      ['“The approval step means my staff can’t overshoot a customer’s limit.”', 'Sita · General store'],
      ['“Dues are visible at a glance — collections got much easier.”', 'Mohan · Wholesale trader'],
    ].map(([q, a]) => <figure key={a}><blockquote>{q}</blockquote><figcaption>{a}</figcaption></figure>)}</section>
    <section className="lp-faq"><h2>Common <em>questions</em></h2>{[
      ['Which languages does Vani understand?', 'Hindi, Hinglish and English — including corrections like “nahi ruko, 12 tin”.'],
      ['Is my data safe?', 'Every shop’s data is separated, and sign-in is required for every action.'],
      ['What if a customer is over their credit limit?', 'The order is held and the owner gets an approval request. Nothing changes until it’s approved.'],
    ].map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</section>
    <section className="lp-cta"><h2>Ready to give credit <em>with clarity?</em></h2><button className="lp-btn big light" onClick={onStart}>Start tracking credit <ArrowUpRight size={16} /></button></section>
    <footer className="lp-footer"><div className="lp-logo">vani<i>khata</i></div><span>Voice-first ledger for everyday business · © 2026</span></footer>
  </div>
}

function Login({ onLogin, onBack }) {
  const [email, setEmail] = useState('owner@demo.local')
  const [password, setPassword] = useState('Demo123!')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [register, setRegister] = useState(false)
  const [shop, setShop] = useState('')
  const [name, setName] = useState('')
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      onLogin(await api(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body: JSON.stringify(register ? { shop_name: shop, name, email, password } : { email, password }) }))
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <div className="login-page"><div className="login-decoration"><div className="login-orbit orbit-one" /><div className="login-orbit orbit-two" /><div className="login-copy"><div className="brand-mark"><Volume2 size={21} /></div><span className="eyebrow">YOUR STORE, IN SYNC</span><h1>Good business<br />starts with a<br /><em>good khata.</em></h1><p>Meet the voice-first ledger built for the rhythm of your shop.</p><div className="login-stats"><div><b>10×</b><small>faster entries</small></div><div><b>24/7</b><small>always in sync</small></div></div></div></div><div className="login-panel"><div className="login-form-wrap">{onBack && <button type="button" className="text-button" onClick={onBack}>← Back</button>}<div className="mobile-brand"><div className="brand-mark"><Volume2 size={20} /></div><b>VaniKhata</b></div><span className="eyebrow">{register ? 'GET STARTED' : 'WELCOME BACK'}</span><h2>{register ? 'Create your workspace' : 'Sign in to your store'}</h2><p className="muted">{register ? 'Set up your shop ledger in a few steps.' : 'Your store is ready when you are.'}</p><form onSubmit={submit}>{register && <><label>Store name<input required value={shop} onChange={e => setShop(e.target.value)} placeholder="e.g. Sharma General Store" /></label><label>Your name<input required value={name} onChange={e => setName(e.target.value)} placeholder="Full name" /></label></>}<label>Email address<input type="email" required value={email} onChange={e => setEmail(e.target.value)} /></label><label>Password<input type="password" minLength="8" required value={password} onChange={e => setPassword(e.target.value)} /></label>{error && <div className="form-error">{error}</div>}<button className="button primary wide" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowUpRight size={16} /></button></form>{!register && <div className="demo-hint"><Sparkles size={16} /><span><b>Demo mode</b><br />owner@demo.local / Demo123!</span></div>}<p className="switch-auth">{register ? 'Already have a workspace?' : 'New to VaniKhata?'} <button onClick={() => { setRegister(!register); setError('') }}>{register ? 'Sign in' : 'Create an account'}</button></p><div className="login-legal">Secure workspace · Your data stays yours</div></div></div></div>
}

function PageHeading({ eyebrow, title, text, action }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{text && <p>{text}</p>}</div>{action}</div>
}

function Dashboard({ stats, products, onNavigate }) {
  const items = [
    { title: 'Customers', value: stats?.customer_count ?? '—', foot: 'Active in your ledger', icon: Users, tone: 'blue' },
    { title: 'Outstanding', value: stats ? money(stats.outstanding) : '—', foot: 'Across all khatas', icon: IndianRupee, tone: 'orange' },
    { title: 'Products', value: stats?.product_count ?? '—', foot: 'Tracked in inventory', icon: Package, tone: 'purple' },
    { title: "Today's entries", value: stats?.today_count ?? '—', foot: 'Transactions recorded', icon: Activity, tone: 'green' },
  ]
  return <><PageHeading eyebrow="FRIDAY, YOUR STORE IS LOOKING GOOD" title="Good afternoon" text="Here’s what’s happening across your store today." action={<button className="button primary" onClick={() => onNavigate('voice')}><Mic size={16} /> New voice entry</button>} /><div className="stat-grid">{items.map(item => <div className="stat-card" key={item.title}><div className="stat-top"><span>{item.title}</span><div className={`stat-icon ${item.tone}`}><item.icon size={17} /></div></div><strong>{item.value}</strong><small>{item.foot}</small></div>)}</div>
    {stats?.pending_approvals > 0 && <button className="alert-banner" onClick={() => onNavigate('approvals')}><div><ShieldCheck size={19} /><b>{stats.pending_approvals} order{stats.pending_approvals === 1 ? '' : 's'} need your approval</b></div><span>Review now <ArrowUpRight size={15} /></span></button>}
    <div className="dashboard-grid"><section className="panel recent-panel"><div className="panel-heading"><div><h3>Recent transactions</h3><p>Your latest ledger activity</p></div><button className="text-button" onClick={() => onNavigate('ledger')}>View ledger <ArrowUpRight size={14} /></button></div>{stats?.recent_transactions?.length ? <div className="table-scroll"><table><thead><tr><th>Customer</th><th>Item</th><th>Amount</th><th>Balance after</th></tr></thead><tbody>{stats.recent_transactions.map(row => <tr key={row.id}><td><div className="person-cell"><span className="person-avatar">{row.customer[0]}</span><b>{row.customer}</b></div></td><td>{row.items?.map(i => `${i.quantity} × ${i.product}`).join(', ')}</td><td className="amount-cell">{money(row.total)}</td><td>{money(row.new_balance)}</td></tr>)}</tbody></table></div> : <EmptyState icon={CreditCard} title="Your ledger starts here" text="Use the voice assistant or add your first transaction." action={() => onNavigate('voice')} actionText="Try voice assistant" />}</section><section className="panel stock-panel"><div className="panel-heading"><div><h3>Stock snapshot</h3><p>Items to keep an eye on</p></div><button className="icon-btn subtle" onClick={() => onNavigate('inventory')}><ArrowUpRight size={16} /></button></div><div className="stock-list">{products.slice(0, 5).map((p, index) => <div className="stock-row" key={p.id}><div className={`product-icon product-${index % 5}`}><Package size={17} /></div><div className="stock-name"><b>{p.name}</b><small>{money(p.unit_price)} / {p.unit}</small></div><div className={`stock-count ${p.stock < 15 ? 'low-stock' : ''}`}><b>{p.stock}</b><small>{p.unit}</small></div></div>)}</div></section></div><div className="demo-callout"><div className="callout-icon"><Zap size={18} /></div><div><b>Try the live demo</b><p>Say “Ramesh ke khate mein 10 tin oil daal do, nahi ruko, 12 tin.”</p></div><button className="text-button" onClick={() => onNavigate('voice')}>Launch assistant <ArrowUpRight size={14} /></button></div></>
}

function EmptyState({ icon: Icon, title, text, action, actionText }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={20} /></div><b>{title}</b><p>{text}</p>{action && <button className="text-button" onClick={action}>{actionText} <ArrowUpRight size={14} /></button>}</div>
}

function VoicePage(props) {
  return props.geminiConfigured ? <GeminiLivePage {...props} /> : <VoiceDemoPage {...props} />
}

function VoiceDemoPage({ products, onRefresh, onToast, onNavigate, logs, geminiConfigured }) {
  const [command, setCommand] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const [liveState, setLiveState] = useState('idle')
  const [liveResponse, setLiveResponse] = useState('')
  const recognition = useRef(null)
  const requestKey = useRef(null)
  const liveSocket = useRef(null)
  const inputStream = useRef(null)
  const inputContext = useRef(null)
  const inputProcessor = useRef(null)
  const playbackContext = useRef(null)
  const nextPlaybackTime = useRef(0)
  const canListen = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)

  function startAudioCapture(stream, socket) {
    const context = new window.AudioContext({ sampleRate: 16000 })
    inputContext.current = context
    const source = context.createMediaStreamSource(stream)
    const processor = context.createScriptProcessor(2048, 1, 1)
    inputProcessor.current = processor
    processor.onaudioprocess = event => {
      if (socket.readyState !== WebSocket.OPEN) return
      const input = event.inputBuffer.getChannelData(0)
      const ratio = context.sampleRate / 16000
      const length = Math.floor(input.length / ratio)
      const pcm = new Int16Array(length)
      for (let i = 0; i < length; i++) {
        const start = Math.floor(i * ratio)
        const end = Math.min(input.length, Math.floor((i + 1) * ratio))
        let total = 0
        for (let j = start; j < end; j++) total += input[j]
        const sample = total / Math.max(1, end - start)
        pcm[i] = Math.max(-1, Math.min(1, sample)) < 0
          ? Math.max(-1, Math.min(1, sample)) * 0x8000
          : Math.max(-1, Math.min(1, sample)) * 0x7fff
      }
      const bytes = new Uint8Array(pcm.buffer)
      let binary = ''
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
      socket.send(JSON.stringify({ realtimeInput: { audio: { data: btoa(binary), mimeType: 'audio/pcm;rate=16000' } } }))
    }
    source.connect(processor)
    processor.connect(context.destination)
  }

  function playGeminiAudio(base64) {
    const context = playbackContext.current || new window.AudioContext({ sampleRate: 24000 })
    playbackContext.current = context
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    const audio = context.createBuffer(1, Math.floor(bytes.byteLength / 2), 24000)
    const channel = audio.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 32768
    const source = context.createBufferSource()
    source.buffer = audio
    source.connect(context.destination)
    const at = Math.max(context.currentTime, nextPlaybackTime.current)
    source.start(at)
    nextPlaybackTime.current = at + audio.duration
  }

  async function startLive() {
    if (!geminiConfigured) return
    setError(''); setLiveState('connecting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true } })
      inputStream.current = stream
      const token = localStorage.getItem('vanikhata-token')
      const socket = new WebSocket(websocketUrl('/agent/live', token))
      liveSocket.current = socket
      socket.onmessage = event => {
        const payload = JSON.parse(event.data)
        if (payload.setupComplete) {
          setLiveState('listening'); setListening(true); startAudioCapture(stream, socket)
        }
        if (payload.type === 'connection') setLiveState('connecting')
        if (payload.type === 'error' || payload.type === 'tool_error') setError(payload.message)
        if (payload.type === 'tool_result') {
          setResult(payload.result); setBusy(false); onRefresh()
        }
        const content = payload.serverContent
        if (content?.inputTranscription?.text) {
          requestKey.current = null
          setCommand(previous => `${previous} ${content.inputTranscription.text}`.trim())
        }
        if (content?.outputTranscription?.text) setLiveResponse(previous => `${previous} ${content.outputTranscription.text}`.trim())
        for (const part of content?.modelTurn?.parts || []) {
          if (part.inlineData?.mimeType?.startsWith('audio/pcm') && part.inlineData.data) playGeminiAudio(part.inlineData.data)
          if (part.text) setLiveResponse(previous => `${previous} ${part.text}`.trim())
        }
        if (content?.turnComplete) setBusy(false)
      }
      socket.onerror = () => setError('Gemini Live connection failed. Check the backend API key and network.')
      socket.onclose = event => {
        setLiveState('idle'); setListening(false)
        if (event.code === 4403) setError('Gemini API key is missing on the backend. Demo mode is still available.')
      }
    } catch (e) {
      setLiveState('idle'); setError(e.message || 'Microphone access was not granted.')
      inputStream.current?.getTracks().forEach(track => track.stop())
    }
  }

  function stopLive() {
    inputProcessor.current?.disconnect()
    inputProcessor.current = null
    inputStream.current?.getTracks().forEach(track => track.stop())
    inputStream.current = null
    inputContext.current?.close()
    inputContext.current = null
    playbackContext.current?.close()
    playbackContext.current = null
    liveSocket.current?.close()
    liveSocket.current = null
    setLiveState('idle'); setListening(false); setBusy(false)
  }

  useEffect(() => () => stopLive(), [])

  async function run(confirmed = false) {
    if (!command.trim()) return
    setBusy(true); setError('')
    try {
      if (geminiConfigured) {
        if (liveSocket.current?.readyState !== WebSocket.OPEN || liveState !== 'listening') throw new Error('Connect the Gemini Live microphone first.')
        liveSocket.current.send(JSON.stringify({ realtimeInput: { text: confirmed ? 'Yes, I confirm. Please save this transaction.' : command } }))
        return
      }
      requestKey.current ||= crypto.randomUUID()
      const data = await api('/agent/command', { method: 'POST', body: JSON.stringify({ command, confirmed, idempotency_key: requestKey.current }) })
      setResult(data)
      onRefresh()
      if (data.status === 'completed') speak(data.message)
      if (data.status === 'pending') speak(`Warning. ${data.customer} is over the credit limit. Owner approval is required.`)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  function speak(text) {
    if ('speechSynthesis' in window && text) {
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = 'hi-IN'
      window.speechSynthesis.speak(utterance)
    }
  }
  function startListening() {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition
    const instance = new Speech()
    instance.lang = 'hi-IN'; instance.interimResults = true; instance.continuous = false
    instance.onresult = event => {
      const value = Array.from(event.results).map(row => row[0].transcript).join(' ')
      updateCommand(value)
    }
    instance.onend = () => setListening(false)
    instance.onerror = event => { setListening(false); setError(`Microphone: ${event.error}. You can type the command instead.`) }
    recognition.current = instance; setListening(true); instance.start()
  }
  function updateCommand(value) { requestKey.current = null; setCommand(value); setResult(null) }
  function seedDemo() { updateCommand('Ramesh ke khate mein 10 tin oil daal do, nahi ruko, 12 tin.'); setError('') }
  const approval = result?.status === 'pending'
  const confirmation = result?.status === 'confirmation_required'
  return <><PageHeading eyebrow="YOUR COUNTER, HANDS-FREE" title="Talk to Vani" text="Speak naturally in Hindi, Hinglish or English. Vani will prepare the ledger entry for you." action={<div className="mode-pill"><span /> DEMO MODE</div>} /><div className="voice-layout"><section className="voice-card"><div className="voice-card-top"><div className="live-tag"><i /> {listening ? 'LISTENING' : busy ? 'THINKING' : 'READY WHEN YOU ARE'}</div><button className="icon-btn subtle"><Settings2 size={17} /></button></div>  <div className={`mic-orb ${listening ? 'mic-active' : ''}`}><div className="mic-ring ring-a" /><div className="mic-ring ring-b" /><button aria-label={listening ? 'Stop listening' : 'Start listening'} onClick={() => listening ? recognition.current?.stop() : startListening()} disabled={!canListen || busy}><Mic size={27} /></button></div><h2>{listening ? 'I’m listening…' : 'What would you like to do?'}</h2><p className="voice-helper">{canListen ? 'Tap the microphone and speak your command.' : 'Voice recognition isn’t available in this browser. Type your command below.'}</p><div className="voice-input"><textarea value={command} onChange={e => updateCommand(e.target.value)} placeholder="Try: Ramesh ke khate mein 12 tin oil daal do…" rows={3} /><div className="voice-input-footer"><span><Command size={13} /> Hinglish understood</span><button className="button primary" disabled={!command.trim() || busy} onClick={() => run(false)}>{busy ? <><span className="spinner" /> Processing</> : <><Sparkles size={15} /> Process command</>}</button></div></div><button className="demo-command" onClick={seedDemo}><Sparkles size={14} /><span><b>Load demo command</b><small>See the approval workflow in action</small></span><ArrowUpRight size={16} /></button>{error && <div className="inline-error">{error}</div>}</section><section className="voice-side"><div className="panel transcript-panel"><div className="panel-heading"><div><h3>Command transcript</h3><p>Corrections are applied automatically</p></div><span className="transcript-dot" /></div>{command ? <div className="transcript-content"><span className="transcript-label">YOU SAID</span><p>{command}</p>{/\b(?:nahi|wait|actually|ruko|instead)\b/i.test(command) && <div className="correction-note"><Check size={14} /><span>Correction detected — using the latest quantity: <b>{command.match(/\b(\d+)\s*(?:tin|tins|can|cans|kg|kilo|packet|packets|pcs|piece|pieces|unit|units)\b/gi)?.slice(-1)[0] || 'updated request'}</b></span></div>}</div> : <div className="transcript-empty"><div className="empty-icon"><Volume2 size={18} /></div><span>Your words will appear here</span></div>}</div>
        <div className="panel activity-panel"><div className="panel-heading"><div><h3>Agent activity</h3><p>Every action is checked before it’s saved</p></div><Activity size={17} className="activity-icon" /></div><div className="activity-steps">{['lookup_customer', 'check_inventory', 'validate_order_rules', 'request_owner_approval', 'commit_transaction'].map((tool, i) => { const entry = [...logs].reverse().find(item => item.tool === tool); const active = result && (tool === 'lookup_customer' || tool === 'check_inventory' || tool === 'validate_order_rules' || (approval && tool === 'request_owner_approval') || (result.status === 'completed' && tool === 'commit_transaction')); const skipped = tool === 'request_owner_approval' && result && !approval; return <div key={tool} className={`activity-step ${active ? 'step-done' : ''} ${skipped ? 'step-skipped' : ''}`}><div className="step-marker">{active ? <Check size={12} /> : <span>{i + 1}</span>}</div><div className="step-copy"><b>{tool}()</b><small>{entry?.details || stepText(tool, result)}</small></div>{active && <span className="step-time"><Check size={13} /></span>}</div>})}</div><div className={`latency-note ${approval ? 'warning-note' : ''}`}><Clock3 size={14} /> {approval ? 'Owner decision required — no changes made yet' : result?.status === 'completed' ? 'Transaction saved atomically' : 'No transaction is saved until you confirm'}</div></div>
      </section></div>      {(confirmation || approval || result?.status === 'completed') && <div className={`result-card ${approval ? 'result-warning' : ''}`}><div className="result-symbol">{approval ? <ShieldCheck size={20} /> : result.status === 'completed' ? <Check size={20} /> : <CreditCard size={20} />}</div><div className="result-copy"><b>{approval ? 'Owner approval needed' : result.status === 'completed' ? 'Transaction recorded' : 'Confirm this transaction'}</b><p>{approval ? `${result.customer}: ${result.quantity} ${result.unit} ${result.product}, ${money(result.total)}. New balance ${money(result.new_balance)} exceeds the ${money(result.credit_limit)} limit. Stock and balance are unchanged.` : result.status === 'completed' ? `${result.customer} · ${money(result.total)} · Balance ${money(result.new_balance)}${result.stock_remaining != null ? ` · ${result.stock_remaining} ${result.unit} left` : ''}` : result.message}</p></div>{confirmation && <button className="button primary" onClick={() => run(true)} disabled={busy}><Check size={15} /> Confirm & save</button>}{approval && <button className="button orange" onClick={() => { onNavigate('approvals'); onToast(`Approval #${result.id} is ready for review`) }}><ShieldCheck size={15} /> Review approval</button>}</div>}</>
}

function GeminiLivePage({ onRefresh, onNavigate, logs }) {
  const [status, setStatus] = useState('idle')
  const [command, setCommand] = useState('')
  const [draft, setDraft] = useState('')
  const [response, setResponse] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const socketRef = useRef(null)
  const streamRef = useRef(null)
  const inputRef = useRef(null)
  const processorRef = useRef(null)
  const playbackRef = useRef(null)
  const playbackAt = useRef(0)

  function playAudio(encoded) {
    const context = playbackRef.current || new window.AudioContext({ sampleRate: 24000 })
    playbackRef.current = context
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    const buffer = context.createBuffer(1, bytes.byteLength / 2, 24000)
    const channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = view.getInt16(i * 2, true) / 32768
    const source = context.createBufferSource()
    source.buffer = buffer
    source.connect(context.destination)
    const startAt = Math.max(context.currentTime, playbackAt.current)
    source.start(startAt)
    playbackAt.current = startAt + buffer.duration
  }

  function beginAudio(stream, socket) {
    const context = new window.AudioContext({ sampleRate: 16000 })
    inputRef.current = context
    const source = context.createMediaStreamSource(stream)
    const processor = context.createScriptProcessor(2048, 1, 1)
    processorRef.current = processor
    processor.onaudioprocess = event => {
      if (socket.readyState !== WebSocket.OPEN) return
      const input = event.inputBuffer.getChannelData(0)
      const ratio = context.sampleRate / 16000
      const pcm = new Int16Array(Math.floor(input.length / ratio))
      for (let i = 0; i < pcm.length; i++) {
        const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio))
        let total = 0
        for (let j = start; j < end; j++) total += input[j]
        const sample = Math.max(-1, Math.min(1, total / Math.max(1, end - start)))
        pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff
      }
      const bytes = new Uint8Array(pcm.buffer)
      let raw = ''
      for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i])
      socket.send(JSON.stringify({ realtimeInput: { audio: { data: btoa(raw), mimeType: 'audio/pcm;rate=16000' } } }))
    }
    source.connect(processor)
    processor.connect(context.destination)
  }

  async function connect() {
    setError(''); setStatus('connecting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true } })
      streamRef.current = stream
      const token = localStorage.getItem('vanikhata-token')
      const socket = new WebSocket(websocketUrl('/agent/live', token))
      socketRef.current = socket
      socket.onmessage = event => {
        const payload = JSON.parse(event.data)
        if (payload.setupComplete) { setStatus('listening'); beginAudio(stream, socket) }
        if (payload.type === 'tool_result') { setResult(payload.result); onRefresh() }
        if (payload.type === 'error' || payload.type === 'tool_error') setError(payload.message)
        if (payload.serverContent?.inputTranscription?.text) setCommand(previous => `${previous} ${payload.serverContent.inputTranscription.text}`.trim())
        if (payload.serverContent?.outputTranscription?.text) setResponse(previous => `${previous} ${payload.serverContent.outputTranscription.text}`.trim())
        for (const part of payload.serverContent?.modelTurn?.parts || []) {
          if (part.inlineData?.mimeType?.startsWith('audio/pcm') && part.inlineData.data) playAudio(part.inlineData.data)
          if (part.text) setResponse(previous => `${previous} ${part.text}`.trim())
        }
      }
      socket.onclose = event => {
        setStatus('idle')
        stream.getTracks().forEach(track => track.stop())
        if (event.code === 4403) setError('Gemini key is not available on the server. Check backend/.env.')
      }
      socket.onerror = () => setError('Could not connect to Gemini Live. Check the backend key and network connection.')
    } catch (e) {
      setStatus('idle')
      streamRef.current?.getTracks().forEach(track => track.stop())
      setError(e.message || 'Microphone access was not granted.')
    }
  }

  function disconnect() {
    processorRef.current?.disconnect()
    processorRef.current = null
    streamRef.current?.getTracks().forEach(track => track.stop())
    streamRef.current = null
    inputRef.current?.close(); inputRef.current = null
    playbackRef.current?.close(); playbackRef.current = null
    socketRef.current?.close(); socketRef.current = null
    setStatus('idle')
  }

  function send(text) {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError('Connect the Gemini Live microphone before sending a command.')
      return
    }
    socketRef.current.send(JSON.stringify({ realtimeInput: { text } }))
  }

  useEffect(() => () => disconnect(), [])
  const approval = result?.status === 'pending'
  const confirmable = result?.status === 'confirmation_required'
  return <><PageHeading eyebrow="GEMINI LIVE · REAL-TIME AUDIO" title="Talk to Vani" text="Live audio and function calls. Your API key stays on the backend." action={<div className="mode-pill"><span /> REAL AI MODE</div>} /><div className="voice-layout"><section className="voice-card"><div className="voice-card-top"><div className="live-tag"><i className={status === 'listening' ? 'online' : ''} />{status === 'listening' ? 'LIVE · LISTENING' : status === 'connecting' ? 'CONNECTING' : 'READY TO CONNECT'}</div><button className="button ghost" onClick={status === 'idle' ? connect : disconnect}>{status === 'idle' ? <><Mic size={15} /> Connect microphone</> : <><X size={15} /> Disconnect</>}</button></div><div className={`mic-orb ${status === 'listening' ? 'mic-active' : ''}`}><div className="mic-ring ring-a" /><div className="mic-ring ring-b" /><button aria-label="Gemini Live microphone" disabled={status !== 'idle'} onClick={connect}><Mic size={27} /></button></div><h2>{status === 'listening' ? 'I’m listening…' : 'Start a live conversation'}</h2><p className="voice-helper">Speak Hindi, Hinglish or English. Interrupt naturally to correct a quantity.</p><div className="voice-input"><textarea value={draft} onChange={e => setDraft(e.target.value)} placeholder="Or type a command for Gemini Live…" rows={2} /><div className="voice-input-footer"><span><Sparkles size={13} /> Gemini Live API</span><button className="button primary" disabled={!draft.trim()} onClick={() => { send(draft); setDraft('') }}>Send to Vani <ArrowUpRight size={14} /></button></div></div>{error && <div className="inline-error">{error}</div>}</section><section className="voice-side"><div className="panel transcript-panel"><div className="panel-heading"><div><h3>Live transcript</h3><p>Audio transcriptions from the active session</p></div><button className="text-button" onClick={() => { setCommand(''); setResponse(''); setResult(null) }}>Clear</button></div><div className="transcript-content"><span className="transcript-label">YOU SAID</span><p>{command || 'Your words will appear here.'}</p>{/\b(?:nahi|wait|actually|ruko|instead)\b/i.test(command) && <div className="correction-note"><Check size={14} /><span>Correction detected — using the final quantity from your request.</span></div>}</div><div className="transcript-content ai-transcript"><span className="transcript-label">VANI</span><p>{response || 'Spoken responses will appear here.'}</p></div></div><div className="panel activity-panel"><div className="panel-heading"><div><h3>Agent activity</h3><p>Validated server-side before any write</p></div><Activity size={17} className="activity-icon" /></div><div className="activity-steps">{['lookup_customer', 'check_inventory', 'validate_order_rules', 'request_owner_approval', 'commit_transaction'].map((tool, i) => { const entry = [...logs].reverse().find(item => item.tool === tool); const active = result && (i < 3 || (approval && i === 3) || (result.status === 'completed' && i === 4)); return <div key={tool} className={`activity-step ${active ? 'step-done' : ''}`}><div className="step-marker">{active ? <Check size={12} /> : <span>{i + 1}</span>}</div><div className="step-copy"><b>{tool}()</b><small>{entry?.details || stepText(tool, result)}</small></div></div>})}</div><div className={`latency-note ${approval ? 'warning-note' : ''}`}><Clock3 size={14} />{approval ? 'Waiting for an owner decision' : 'Nothing is committed without confirmation'}</div></div></section></div>{confirmable && <div className="result-card"><div className="result-symbol"><CreditCard size={20} /></div><div className="result-copy"><b>Confirm this transaction</b><p>{result.message}</p></div><button className="button primary" onClick={() => send('Yes, I confirm. Please save this transaction.')}>Confirm & save</button></div>}{approval && <div className="result-card result-warning"><div className="result-symbol"><ShieldCheck size={20} /></div><div className="result-copy"><b>Owner approval required</b><p>{result.customer}: {result.quantity} {result.unit} {result.product} · {money(result.total)} · Balance {money(result.new_balance)} exceeds limit. Stock and balance remain unchanged.</p></div><button className="button orange" onClick={() => onNavigate('approvals')}>Review approval <ArrowUpRight size={14} /></button></div>}{result?.status === 'completed' && <div className="result-card"><div className="result-symbol"><Check size={20} /></div><div className="result-copy"><b>Transaction recorded</b><p>{result.message}</p></div></div>}</>
}

function stepText(tool, result) {
  if (!result) return ({ lookup_customer: 'Find the right khata', check_inventory: 'Verify available stock', validate_order_rules: 'Check quantity and credit limit', request_owner_approval: 'Only when the limit is exceeded', commit_transaction: 'After confirmation or approval' })[tool]
  if (tool === 'lookup_customer') return `Matched ${result.customer || 'customer'}`
  if (tool === 'check_inventory') return 'Stock is available for this order'
  if (tool === 'validate_order_rules') return result.status === 'pending' ? 'Credit limit exceeded' : 'Order checks passed'
  if (tool === 'request_owner_approval') return 'Owner approval is pending'
  return 'Awaiting confirmation'
}

function LedgerPage({ transactions, customers }) {
  return <><PageHeading eyebrow="EVERY RUPEE, ACCOUNTED FOR" title="Live ledger" text="A clear view of customer dues and every transaction." /><div className="stat-grid compact-stats"><div className="stat-card"><div className="stat-top"><span>Total customer dues</span><div className="stat-icon orange"><IndianRupee size={17} /></div></div><strong>{money(customers.reduce((sum, c) => sum + c.balance, 0))}</strong><small>Across {customers.length} customers</small></div><div className="stat-card"><div className="stat-top"><span>Transactions recorded</span><div className="stat-icon blue"><CreditCard size={17} /></div></div><strong>{transactions.length}</strong><small>Most recent 100 entries</small></div></div><section className="panel full-panel"><div className="panel-heading"><div><h3>Transaction history</h3><p>Sales, customer balances and itemized records</p></div></div><div className="table-scroll"><table><thead><tr><th>Customer</th><th>Items</th><th>Previous balance</th><th>Amount</th><th>New balance</th><th>Date</th></tr></thead><tbody>{transactions.map(tx => <tr key={tx.id}><td><div className="person-cell"><span className="person-avatar">{tx.customer[0]}</span><b>{tx.customer}</b></div></td><td>{tx.items.map(item => `${item.quantity} × ${item.product}`).join(', ')}</td><td>{money(tx.previous_balance)}</td><td className="amount-cell">{money(tx.total)}</td><td><b>{money(tx.new_balance)}</b></td><td>{new Date(tx.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td></tr>)}</tbody></table>{!transactions.length && <EmptyState icon={CreditCard} title="No transactions yet" text="Confirmed orders will show up here." />}</div></section></>
}

function CustomersPage({ customers, onRefresh, onToast }) {
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(null)
  const filtered = customers.filter(c => c.name.toLowerCase().includes(search.toLowerCase()) || c.phone.includes(search))
  async function save(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload = { name: form.get('name'), phone: form.get('phone'), balance: Number(form.get('balance')), credit_limit: Number(form.get('credit_limit')) }
    try { await api(editing.id ? `/customers/${editing.id}` : '/customers', { method: editing.id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); setEditing(null); onRefresh(); onToast('Customer saved successfully') } catch (e) { onToast(e.message) }
  }
  return <><PageHeading eyebrow="KNOW YOUR CUSTOMERS" title="Customer khatas" text="Manage customer details, balances and credit limits." action={<button className="button primary" onClick={() => setEditing({ name: '', phone: '', balance: 0, credit_limit: 50000 })}><Plus size={16} /> Add customer</button>} /><div className="toolbar"><div className="search-box"><Search size={16} /><input placeholder="Search customers…" value={search} onChange={e => setSearch(e.target.value)} /></div><span>{filtered.length} customers</span></div><section className="panel full-panel"><div className="table-scroll"><table><thead><tr><th>Customer</th><th>Phone</th><th>Outstanding balance</th><th>Credit limit</th><th>Available credit</th><th></th></tr></thead><tbody>{filtered.map(c => <tr key={c.id}><td><div className="person-cell"><span className="person-avatar">{c.name[0]}</span><b>{c.name}</b></div></td><td>{c.phone || '—'}</td><td className={c.balance > c.credit_limit ? 'danger-text' : ''}><b>{money(c.balance)}</b></td><td>{money(c.credit_limit)}</td><td>{money(Math.max(0, c.credit_limit - c.balance))}</td><td><button className="text-button" onClick={() => setEditing(c)}>Edit</button></td></tr>)}</tbody></table>{!filtered.length && <EmptyState icon={Users} title="No matching customers" text="Try another search or add a new customer." />}</div></section>{editing && <Modal title={editing.id ? 'Edit customer' : 'Add customer'} onClose={() => setEditing(null)}><form className="modal-form" onSubmit={save}><label>Customer name<input name="name" required minLength="2" defaultValue={editing.name} /></label><label>Phone number<input name="phone" defaultValue={editing.phone} /></label><label>Outstanding balance (₹)<input type="number" name="balance" min="0" required defaultValue={editing.balance} /></label><label>Credit limit (₹)<input type="number" name="credit_limit" min="0" required defaultValue={editing.credit_limit} /></label><div className="modal-actions"><button type="button" className="button ghost" onClick={() => setEditing(null)}>Cancel</button><button className="button primary"><Check size={15} /> Save customer</button></div></form></Modal>}</>
}

function InventoryPage({ products, onRefresh, onToast }) {
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState(null)
  const filtered = products.filter(p => p.name.toLowerCase().includes(search.toLowerCase()))
  async function save(event) {
    event.preventDefault()
    const f = new FormData(event.currentTarget)
    const payload = { name: f.get('name'), unit: f.get('unit'), stock: Number(f.get('stock')), unit_price: Number(f.get('unit_price')) }
    try { await api(editing.id ? `/products/${editing.id}` : '/products', { method: editing.id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); setEditing(null); onRefresh(); onToast('Product saved successfully') } catch (e) { onToast(e.message) }
  }
  async function remove(product) {
    if (!window.confirm(`Delete ${product.name}?`)) return
    try { await api(`/products/${product.id}`, { method: 'DELETE' }); onRefresh(); onToast('Product deleted') } catch (e) { onToast(e.message) }
  }
  const value = products.reduce((sum, p) => sum + p.stock * p.unit_price, 0)
  return <><PageHeading eyebrow="STOCK THAT STAYS IN SYNC" title="Inventory" text="Know what’s on the shelf and what needs restocking." action={<button className="button primary" onClick={() => setEditing({ name: '', unit: 'pcs', stock: 0, unit_price: 0 })}><Plus size={16} /> Add product</button>} /><div className="stat-grid compact-stats"><div className="stat-card"><div className="stat-top"><span>Products tracked</span><div className="stat-icon blue"><Boxes size={17} /></div></div><strong>{products.length}</strong><small>Active inventory items</small></div><div className="stat-card"><div className="stat-top"><span>Inventory at cost</span><div className="stat-icon green"><IndianRupee size={17} /></div></div><strong>{money(value)}</strong><small>Current stock × unit price</small></div></div><div className="toolbar"><div className="search-box"><Search size={16} /><input placeholder="Search products…" value={search} onChange={e => setSearch(e.target.value)} /></div><span>{filtered.length} products</span></div><section className="panel full-panel"><div className="table-scroll"><table><thead><tr><th>Product</th><th>Unit price</th><th>Available stock</th><th>Stock value</th><th>Status</th><th></th></tr></thead><tbody>{filtered.map((p, i) => <tr key={p.id}><td><div className="product-cell"><div className={`product-icon product-${i % 5}`}><Package size={17} /></div><b>{p.name}</b></div></td><td>{money(p.unit_price)} / {p.unit}</td><td><b>{p.stock}</b> {p.unit}</td><td>{money(p.stock * p.unit_price)}</td><td><span className={`status-pill ${p.stock < 15 ? 'status-low' : 'status-ok'}`}><i />{p.stock < 15 ? 'Low stock' : 'In stock'}</span></td><td className="row-actions"><button className="text-button" onClick={() => setEditing(p)}>Edit</button><button className="icon-btn tiny" onClick={() => remove(p)} title="Delete product"><X size={14} /></button></td></tr>)}</tbody></table>{!filtered.length && <EmptyState icon={Boxes} title="No matching products" text="Try another search or add inventory." />}</div></section>{editing && <Modal title={editing.id ? 'Edit product' : 'Add product'} onClose={() => setEditing(null)}><form className="modal-form" onSubmit={save}><label>Product name<input name="name" required minLength="2" defaultValue={editing.name} /></label><div className="form-row"><label>Unit<input name="unit" required defaultValue={editing.unit} placeholder="tins, kg, packs…" /></label><label>Available stock<input name="stock" type="number" min="0" required defaultValue={editing.stock} /></label></div><label>Unit price (₹)<input name="unit_price" type="number" min="0" required defaultValue={editing.unit_price} /></label><div className="modal-actions"><button type="button" className="button ghost" onClick={() => setEditing(null)}>Cancel</button><button className="button primary"><Check size={15} /> Save product</button></div></form></Modal>}</>
}

function ApprovalsPage({ approvals, canApprove, onRefresh, onToast }) {
  async function decide(id, action) {
    try { const result = await api(`/approvals/${id}/${action}`, { method: 'POST' }); onRefresh(); onToast(action === 'approve' ? `Approved. ${result.customer}'s khata and stock are updated.` : 'Order rejected. No stock or balance changes were made.') } catch (e) { onToast(e.message) }
  }
  const pending = approvals.filter(a => a.status === 'pending')
  return <><PageHeading eyebrow="YOU’RE IN CONTROL" title="Approvals" text="Orders above a customer’s credit limit need your go-ahead." action={<div className="approval-count"><ShieldCheck size={16} /> {pending.length} pending</div>} />{pending.length > 0 && <div className="approval-warning"><div className="warning-icon"><ShieldCheck size={19} /></div><div><b>Nothing has been committed yet</b><p>Approving an order updates the customer's balance and deducts stock together. Rejecting leaves both unchanged.</p></div></div>}<div className="approval-list">{approvals.map(item => <article className={`approval-card ${item.status !== 'pending' ? 'approval-resolved' : ''}`} key={item.id}><div className="approval-card-head"><span className={`status-pill ${item.status === 'pending' ? 'status-pending' : item.status === 'approved' ? 'status-ok' : 'status-rejected'}`}><i />{item.status}</span><small>{new Date(item.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small></div><div className="approval-primary"><div className="person-avatar big">{item.customer[0]}</div><div><span className="eyebrow">CUSTOMER</span><h3>{item.customer}</h3><p>{item.quantity} {item.unit} {item.product}</p></div><div className="approval-amount"><small>ORDER TOTAL</small><b>{money(item.total)}</b></div></div><div className="approval-metrics"><div><small>Current balance</small><b>{money(item.previous_balance)}</b></div><div><small>New balance</small><b className="danger-text">{money(item.new_balance)}</b></div><div><small>Credit limit</small><b>{money(item.credit_limit)}</b></div><div><small>Stock available</small><b>{item.stock_available} {item.unit}</b></div></div>{item.status === 'pending' && <div className="approval-actions">{!canApprove && <span className="owner-only-note">Only the shop owner can decide this request.</span>}{canApprove && <><button className="button ghost danger-button" onClick={() => decide(item.id, 'reject')}>Reject order</button><button className="button orange" onClick={() => decide(item.id, 'approve')} disabled={item.stock_available < item.quantity}><Check size={15} /> Approve override</button></>}</div>}</article>)}{!approvals.length && <section className="panel"><EmptyState icon={ShieldCheck} title="All clear" text="Orders that exceed credit limits will appear here for your review." /></section>}</div></>
}

function Modal({ title, children, onClose }) {
  useEffect(() => { const handler = e => e.key === 'Escape' && onClose(); window.addEventListener('keydown', handler); return () => window.removeEventListener('keydown', handler) }, [onClose])
  return <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}><div className="modal"><div className="modal-heading"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={17} /></button></div>{children}</div></div>
}

export default App
