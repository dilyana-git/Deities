import { useState, useCallback, useRef, useEffect, useMemo, lazy, Suspense, Component } from 'react'
import SkyGraph, { CAT, LCOL, cosmogonySeen } from './components/SkyGraph.jsx'
import DetailPanel from './components/DetailPanel.jsx'
/* The full-screen overlays are only reachable behind a button, and each drags
   in its own imperative engine (GuidedSky's constellation, ZodiacSky →
   ZodiacSphere). Splitting them out of the initial bundle keeps the opening —
   which only needs the graph — lean; they load on first open, behind the veil
   below. */
const GuidedSky = lazy(() => import('./components/GuidedSky.jsx'))
const ZodiacSky = lazy(() => import('./components/ZodiacSky.jsx'))
import { nodes as allNodes, links as allLinks } from './data/mythology.js'
import { categoryConfig, categoryOrder } from './data/categoryConfig.js'
import { linkTypeConfig, linkTypeOrder, relationLabel } from './data/linkTypeConfig.js'

/* Legacy guided-tour data lived here. The narratives now live in
   src/data/tours.js (richer captions + kickers) and are presented by the
   Guided Sky "STORY" overlay — see components/GuidedSky.jsx. */

/* ── error boundary for the lazy overlays ─────────────────────────────────
   A React.lazy import that fails to fetch — a network blip, or a stale chunk
   name after a deploy — throws during render, and without a boundary above the
   Suspense that takes the whole atlas down to a white screen. The sky itself is
   still perfectly good, so this offers a reload or a way back to it. */
class OverlayBoundary extends Component {
  state = { error: false }
  static getDerivedStateFromError() { return { error: true } }
  componentDidCatch(err) { console.error('Overlay failed to load:', err) }
  dismiss = () => { this.setState({ error: false }); this.props.onDismiss?.() }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div style={{ position:'fixed', inset:0, zIndex:1200, display:'grid', placeItems:'center',
        background:'rgba(4,6,12,.82)', backdropFilter:'blur(4px)' }} role="alertdialog" aria-modal="true">
        <div style={{ textAlign:'center', maxWidth:340, padding:'0 24px' }}>
          <p style={{ fontFamily:"'Crimson Pro', serif", fontSize:17, color:'#c9d0dd', margin:'0 0 18px', lineHeight:1.5 }}>
            That view couldn’t be loaded — the connection may have dropped.
          </p>
          <div style={{ display:'flex', gap:14, justifyContent:'center' }}>
            <button onClick={() => window.location.reload()} style={{
              fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.18em', textTransform:'uppercase',
              color:'#cdb88a', background:'color-mix(in oklab, #cdb88a 8%, transparent)',
              border:'1px solid rgba(205,184,138,.4)', borderRadius:8, padding:'9px 16px', cursor:'pointer' }}>
              Reload
            </button>
            <button onClick={this.dismiss} style={{
              fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.18em', textTransform:'uppercase',
              color:'#8a94a6', background:'none', border:'none', padding:'9px 8px', cursor:'pointer' }}>
              Back to the sky
            </button>
          </div>
        </div>
      </div>
    )
  }
}

/* ── adjacency helpers ───────────────────────────────────────────────────
   D3 replaces a link's source/target string id with the node object once the
   simulation is running elsewhere in the app; these two helpers are the one
   place that normalizes either shape, shared by every adjacency/BFS user. */
function linkEndpoints(l) {
  return [
    typeof l.source === 'object' ? l.source.id : l.source,
    typeof l.target === 'object' ? l.target.id : l.target,
  ]
}
function buildAdjacency(nodes, links) {
  const a = {}
  nodes.forEach(n => (a[n.id] = new Set()))
  links.forEach(l => {
    const [s, t] = linkEndpoints(l)
    a[s]?.add(t); a[t]?.add(s)
  })
  return a
}

/* ── BFS path-finding ────────────────────────────────────────────────── */
/* The query at which the detail panel stops being a side panel and covers the
   whole screen. Must match the phone-layout @media rule in index.css. */
const PANEL_COVERS_MQ = '(max-width: 760px), (max-height: 500px) and (pointer: coarse)'
function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches)
  useEffect(() => {
    const mq = matchMedia(query)
    const sync = () => setMatches(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [query])
  return matches
}

function bfs(adj, from, to) {
  if (from === to) return [from]
  const q = [from], prev = { [from]: null }
  while (q.length) {
    const cur = q.shift()
    for (const nb of (adj[cur] || [])) {
      if (!(nb in prev)) {
        prev[nb] = cur
        if (nb === to) {
          const path = [to]; let c = to
          while (prev[c] != null) { c = prev[c]; path.unshift(c) }
          return path
        }
        q.push(nb)
      }
    }
  }
  return null
}

/* ── shared styles ───────────────────────────────────────────────────── */
const S = {
  root: { width:'100%', position:'relative', background:'#06080e', overflow:'hidden' },   // height: .atlas-root in index.css
  /* The chrome belongs to the sky, not to a web page. No pills, no strokes, no
     panels — just letterspaced small caps floating directly on the void, dim
     until the cursor finds them. */
  hbtn: {
    fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.18em', color:'#8a94a6',
    background:'transparent', border:'none', padding:'6px 3px', cursor:'pointer',
    transition:'color .18s', display:'inline-flex', alignItems:'center', gap:7,
    textTransform:'uppercase',
  },
  hbtnActive: { color:'#cdb88a' },
  bareInput: {
    width:'100%', background:'transparent', border:'none',
    borderBottom:'1px solid #2a3242', borderRadius:0, padding:'9px 2px',
    color:'#dbe1ec', fontFamily:"'Crimson Pro', serif", fontSize:22,
    letterSpacing:'.01em', outline:'none',
  },
  overlay: {
    background:'rgba(9,12,19,.97)', border:'1px solid #262e3c', borderRadius:10,
    padding:6, boxShadow:'0 18px 48px rgba(0,0,0,.55)', backdropFilter:'blur(10px)',
  },
  input: {
    width:'100%', background:'rgba(6,8,14,.7)', border:'1px solid #262e3c', borderRadius:7,
    padding:'9px 11px', color:'#aab2c0', fontFamily:"'Crimson Pro', serif", fontSize:16,
    outline:'none',
  },
  acItem: {
    display:'flex', alignItems:'center', gap:9, width:'100%', textAlign:'left',
    padding:'8px 13px', background:'none', border:'none', cursor:'pointer',
    transition:'.12s', borderBottom:'1px solid #19202d', fontFamily:"'Crimson Pro', serif",
  },
}

/* ── autocomplete dropdown ───────────────────────────────────────────── */
function AutocompleteInput({ value, onChange, onPick, placeholder, sortedNodes, style, inputStyle, autoFocus }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const inputRef = useRef(null)
  useEffect(() => { if (autoFocus) inputRef.current?.focus() }, [autoFocus])

  const matches = useMemo(() => {
    const q = value.trim().toLowerCase()
    if (!q) return []
    return sortedNodes.filter(n => n.name.toLowerCase().includes(q)).slice(0, 8)
  }, [value, sortedNodes])

  useEffect(() => {
    function outside(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('click', outside)
    return () => document.removeEventListener('click', outside)
  }, [])

  function pick(n) {
    onChange(n.name)
    setOpen(false)
    onPick(n)
  }

  return (
    <div ref={ref} style={{ position:'relative', ...style }}>
      <input
        ref={inputRef}
        style={inputStyle || S.input}
        value={value}
        placeholder={placeholder}
        onChange={e => { onChange(e.target.value); setOpen(true) }}
        onFocus={() => value && setOpen(true)}
        onKeyDown={e => {
          if (e.key === 'Enter' && matches.length) pick(matches[0])
          if (e.key === 'Escape') setOpen(false)
        }}
      />
      {open && matches.length > 0 && (
        <div style={{
          position:'absolute', top:'100%', left:0, right:0, marginTop:5,
          ...S.overlay, padding:0, zIndex:50, overflow:'hidden',
        }}>
          {matches.map(n => (
            <button key={n.id} style={S.acItem}
              onMouseEnter={e => e.currentTarget.style.background='#11151f'}
              onMouseLeave={e => e.currentTarget.style.background='none'}
              onClick={() => pick(n)}
            >
              <span style={{ width:8, height:8, borderRadius:'50%', flexShrink:0,
                background: CAT[n.category] || '#888', boxShadow:`0 0 6px ${CAT[n.category]||'#888'}` }}/>
              <span style={{ fontSize:16, color:'#aab2c0', flex:1 }}>{n.name}</span>
              <span style={{ fontFamily:'Cinzel, serif', fontSize:12, letterSpacing:'.1em',
                color:'#7a8396', textTransform:'uppercase' }}>
                {categoryConfig[n.category]?.label || n.category}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ── summoned search ─────────────────────────────────────────────────────
   Press "/" or click Search and a single bare line drops from the upper sky — dissolved
   chrome, summoned only when wanted, gone on Escape or pick. */
function SummonSearch({ open, onClose, sortedNodes, onPick }) {
  const [q, setQ] = useState('')
  useEffect(() => { if (open) setQ('') }, [open])
  useEffect(() => {
    if (!open) return
    function esc(e) { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', esc, true)
    return () => document.removeEventListener('keydown', esc, true)
  }, [open, onClose])

  if (!open) return null
  // above the detail panel, which covers the whole screen on phones (z-index 60)
  return (
    <div className="summon-search" style={{ position:'absolute', inset:0, zIndex:70, background:'rgba(4,6,12,.55)', backdropFilter:'blur(3px)' }}
      onMouseDown={onClose}>
      <div className="pop-in" onMouseDown={e => e.stopPropagation()}
        style={{ position:'absolute', top:'20vh', left:'50%', transform:'translateX(-50%)', width:'min(440px,84vw)' }}>
        <p style={{ fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.24em', color:'#8a94a6',
          textTransform:'uppercase', margin:'0 0 6px' }}>Name a figure</p>
        <AutocompleteInput
          value={q} onChange={setQ} onPick={n => { onPick(n.id); onClose() }}
          placeholder="Zeus, Medusa, Chaos…" sortedNodes={sortedNodes}
          inputStyle={S.bareInput} autoFocus
        />
        <p style={{ fontStyle:'italic', fontSize:14, color:'#7a8396', margin:'8px 2px 0' }}>
          Choose a figure or press Enter · Tap outside or Esc to dismiss
        </p>
      </div>
    </div>
  )
}

/* ── era axis ─────────────────────────────────────────────────────────────
   A generational depth scale set into the otherwise-empty lower-left corner:
   the cosmogony reads top-down, oldest to youngest, so the eye has a sense of
   how deep in time any star sits. Colours are the family accents of the wave
   that dominates each generation. */
const ERAS = [
  { r:'Ⅰ', label:'Primordials',        c: CAT.primordial },
  { r:'Ⅱ', label:'Titans',             c: CAT.titan },
  { r:'Ⅲ', label:'Olympians',          c: CAT.olympian },
  { r:'Ⅳ', label:'Sea & the Wild',     c: CAT.sea_deity },
  { r:'Ⅴ', label:'Heroes & Monsters',  c: CAT.monster },
]
function EraAxis() {
  return (
    <div className="era-axis" style={{ position:'absolute', left:20, bottom:18, zIndex:12, pointerEvents:'none',
      opacity:0.72 }}>
      <p style={{ fontFamily:'Cinzel, serif', fontSize:12, letterSpacing:'.22em', color:'#8a94a6',
        textTransform:'uppercase', margin:'0 0 9px 2px' }}>Depth of Ages</p>
      <div style={{ display:'flex' }}>
        {/* the axis line */}
        <div style={{ width:1, marginLeft:5, marginRight:12,
          background:'linear-gradient(#2a3242, #2a3242 92%, transparent)' }}/>
        <div style={{ display:'flex', flexDirection:'column', gap:9 }}>
          {ERAS.map(e => (
            <div key={e.r} style={{ display:'flex', alignItems:'center', gap:9, position:'relative' }}>
              <span style={{ position:'absolute', left:-18, width:7, height:7, borderRadius:'50%',
                background:e.c, boxShadow:`0 0 7px ${e.c}` }}/>
              <span style={{ fontFamily:'Cinzel, serif', fontSize:12.5, color:'#7c8698', width:19 }}>{e.r}</span>
              <span style={{ fontFamily:"'Crimson Pro', serif", fontStyle:'italic', fontSize:14.5,
                color:'#9aa3b4' }}>{e.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/* ── path panel ──────────────────────────────────────────────────────── */
function PathPanel({ sortedNodes, nodeById, adj, onClose, onFlyTo, onHighlight }) {
  const [fromQ, setFromQ] = useState('')
  const [toQ,   setToQ]   = useState('')
  const [from,  setFrom]  = useState(null)
  const [to,    setTo]    = useState(null)

  const path = useMemo(() => {
    if (!from || !to) return null
    return bfs(adj, from, to)
  }, [from, to, adj])

  useEffect(() => {
    onHighlight?.(path)
  }, [path, onHighlight])

  return (
    <div style={{
      position:'absolute', zIndex:24,          // placement: .path-panel in index.css
      ...S.overlay, padding:14,
      boxShadow:'0 18px 50px rgba(0,0,0,.5)', backdropFilter:'blur(10px)',
    }} className="pop-in path-panel">
      <div style={{ display:'flex', alignItems:'center', marginBottom:11 }}>
        <span style={{ fontFamily:'Cinzel, serif', fontSize:13.5, letterSpacing:'.16em', color:'#cdb88a', textTransform:'uppercase' }}>
          Trace a Path
        </span>
        <button onClick={onClose}
          style={{ marginLeft:'auto', background:'none', border:'none', color:'#8a94a6', cursor:'pointer', fontSize:17 }}>
          ✕
        </button>
      </div>

      <PathSlot label="From" value={fromQ} onChange={v => { setFromQ(v); setFrom(null) }}
        onPick={n => { setFromQ(n.name); setFrom(n.id) }} sortedNodes={sortedNodes}/>
      <div style={{ marginBottom:8 }}/>
      <PathSlot label="To"   value={toQ}   onChange={v => { setToQ(v);   setTo(null)  }}
        onPick={n => { setToQ(n.name);   setTo(n.id)   }} sortedNodes={sortedNodes}/>

      {from && to && (
        <div className="path-result" style={{ marginTop:8 }}>
          {!path ? (
            <p style={{ fontStyle:'italic', color:'#8a94a6', fontSize:15.5, margin:'8px 0 0' }}>
              No chain of relation links these two.
            </p>
          ) : (
            <>
              <div className="path-route" style={{ display:'flex', flexDirection:'column', gap:2, marginTop:8 }}>
                {path.map((id, i) => {
                  const n = nodeById[id]
                  if (!n) return null
                  const rel = i < path.length - 1 ? (() => {
                    /* a pair can share several links (Uranus is Cronus's father
                       and his enemy), and each one reads from this hop's side */
                    const labels = allLinks.flatMap(l => {
                      const [s, t] = linkEndpoints(l)
                      if (s === id && t === path[i+1]) return [relationLabel(l.type, true)]
                      if (t === id && s === path[i+1]) return [relationLabel(l.type, false)]
                      return []
                    })
                    return labels.length ? [...new Set(labels)].join(' · ') : 'linked'
                  })() : null
                  return (
                    <div key={id}>
                      <button onClick={() => onFlyTo(id)}
                        style={{
                          display:'flex', alignItems:'center', gap:9, background:'none',
                          border:'none', cursor:'pointer', padding:'5px 6px',
                          borderRadius:6, transition:'.12s', textAlign:'left', width:'100%',
                        }}
                        onMouseEnter={e => e.currentTarget.style.background='#12161f'}
                        onMouseLeave={e => e.currentTarget.style.background='none'}
                      >
                        <span style={{ width:9, height:9, borderRadius:'50%', flexShrink:0,
                          background: CAT[n.category]||'#888', boxShadow:`0 0 6px ${CAT[n.category]||'#888'}` }}/>
                        <span style={{ fontFamily:"'Crimson Pro', serif", fontSize:17, color:'#dbe1ec' }}>
                          {n.name}
                        </span>
                      </button>
                      {rel && (
                        <p style={{
                          fontStyle:'italic', fontSize:14, color:'#a2916a',
                          margin:0, marginLeft:18, paddingLeft:11,
                          borderLeft:'1px dotted #5a5440', lineHeight:1.4,
                        }}>{rel}</p>
                      )}
                    </div>
                  )
                })}
              </div>
              <p style={{ fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.1em', color:'#8a94a6', margin:'9px 0 0' }}>
                {path.length - 1} steps · {path.length} figures
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function PathSlot({ label, value, onChange, onPick, sortedNodes }) {
  return (
    <div>
      <span style={{ fontFamily:'Cinzel, serif', fontSize:12, letterSpacing:'.14em', color:'#8a94a6',
        textTransform:'uppercase', display:'block', marginBottom:4 }}>
        {label}
      </span>
      <AutocompleteInput
        value={value} onChange={onChange} onPick={onPick}
        placeholder="a figure…" sortedNodes={sortedNodes}
      />
    </div>
  )
}

/* ── legend popover ──────────────────────────────────────────────────── */
function LegendPanel({ onClose }) {
  return (
    <div style={{
      position:'absolute', right:20, bottom:52, zIndex:24, width:290,
      ...S.overlay, padding:'14px 16px',
      boxShadow:'0 18px 50px rgba(0,0,0,.5)',
    }} className="pop-in">
      <button onClick={onClose}
        style={{ position:'absolute', top:11, right:13, background:'none', border:'none',
          color:'#8a94a6', cursor:'pointer', fontSize:16 }}>✕</button>

      <LegHead>Entities — brightness is renown</LegHead>
      <div style={{ display:'grid', gridTemplateColumns:'1fr 1fr', gap:'5px 12px' }}>
        {categoryOrder.map(c => (
          <div key={c} style={{ display:'flex', alignItems:'center', gap:8, fontFamily:"'Crimson Pro', serif", fontSize:15, color:'#aab2c0' }}>
            <span style={{ width:9, height:9, borderRadius:'50%', flexShrink:0,
              background:'#ece6d6', boxShadow:`0 0 0 1.5px ${CAT[c]||'#888'}` }}/>
            {categoryConfig[c]?.label || c}
          </div>
        ))}
      </div>

      <LegHead style={{ marginTop:14 }}>Relations</LegHead>
      <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
        {linkTypeOrder.map(t => (
          <div key={t} style={{ display:'flex', alignItems:'center', gap:8, fontFamily:"'Crimson Pro', serif", fontSize:15, color:'#aab2c0' }}>
            <span style={{ width:18, height:2, borderRadius:2, flexShrink:0, background: LCOL[t]||'#888' }}/>
            {linkTypeConfig[t]?.label || t}
          </div>
        ))}
      </div>

      <p style={{
        fontStyle:'italic', fontSize:14, color:'#7a8396', margin:'12px 0 0', lineHeight:1.45,
        borderTop:'1px solid #19202d', paddingTop:9,
      }}>
        A figure's star shines brighter the more myths bind it to others.
      </p>
    </div>
  )
}

function LegHead({ children, style }) {
  return (
    <p style={{ fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.18em', color:'#8a94a6',
      textTransform:'uppercase', margin:'0 0 8px', ...style }}>
      {children}
    </p>
  )
}

/* ════════════════════════════════════════════════════════════════════════
   App
   ════════════════════════════════════════════════════════════════════════ */
export default function App() {
  const graphRef = useRef(null)

  const [selectedId,      setSelectedId]      = useState(null)
  const [legendOpen,      setLegendOpen]      = useState(false)
  const [pathOpen,        setPathOpen]        = useState(false)
  const [hintFaded,       setHintFaded]       = useState(false)
  const [storyOpen,       setStoryOpen]       = useState(false)
  const [storyTourId,     setStoryTourId]     = useState(null)
  const [storyBeat,       setStoryBeat]       = useState(0)
  const [storyFigId,      setStoryFigId]      = useState(null)
  const [zodiacOpen,      setZodiacOpen]      = useState(false)
  const [shortcutsOpen,   setShortcutsOpen]   = useState(false)
  const [searchOpen,      setSearchOpen]      = useState(false)

  const prevBeatFigRef = useRef(null)

  /* precompute for autocomplete + BFS */
  const { sortedNodes, nodeById, adj } = useMemo(() => {
    const a = buildAdjacency(allNodes, allLinks)
    const maxDeg = Math.max(...allNodes.map(n => a[n.id]?.size || 0))
    const enriched = allNodes.map(n => ({
      ...n, degree: a[n.id]?.size || 0,
      prom: Math.sqrt(a[n.id]?.size || 0) / Math.sqrt(maxDeg),
    }))
    return {
      sortedNodes: [...enriched].sort((a, b) => a.name.localeCompare(b.name)),
      nodeById:    Object.fromEntries(enriched.map(n => [n.id, n])),
      adj:         a,
    }
  }, [])

  /* fade hint on first interaction, or just after the sky settles — which is
     the ignition's ~13.4 s on a first arrival, and almost immediately on a
     later load, where the cosmogony is skipped and there is nothing to wait on */
  const fadeHint = useCallback(() => setHintFaded(true), [])
  useEffect(() => {
    const t = setTimeout(fadeHint, cosmogonySeen() ? 5000 : 14000)
    return () => clearTimeout(t)
  }, [fadeHint])

  function openSearch() {
    if (pathOpen) closePath()
    setLegendOpen(false)
    setShortcutsOpen(false)
    setSearchOpen(true)
    setHintFaded(true)
  }

  /* "/" summons the same search as the visible navigation button. */
  useEffect(() => {
    function onKey(e) {
      if (e.key === '/' && !searchOpen) {
        const t = e.target
        const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
        if (typing || pathOpen || storyOpen || zodiacOpen) return
        e.preventDefault()
        openSearch()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [searchOpen, pathOpen, storyOpen, zodiacOpen])

  /* Esc closes the detail panel — advertised in the Shortcuts overlay ("Esc —
     Close panel / overlay") but never actually wired up for it. Guarded so it
     defers to whichever full-screen overlay is on top, since GuidedSky and
     ZodiacSky already own Escape for themselves; without the guard,
     dismissing one of those would also blow away the selection underneath. */
  useEffect(() => {
    function onKey(e) {
      if (e.key !== 'Escape') return
      if (searchOpen || pathOpen || storyOpen || zodiacOpen || shortcutsOpen) return
      if (selectedId) closeDetail()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedId, searchOpen, pathOpen, storyOpen, zodiacOpen, shortcutsOpen])

  /* On phones the open panel covers the whole screen, so what it covers is made
     inert. Otherwise a screen reader swipes through 139 hidden stars and the
     nav, and arrow keys on the map's roving star silently change the figure
     being read. That is everything in <main> but the panel and the "/" search,
     which stands above it; the full-screen overlays live outside <main>.
     Focus goes into the panel on the way in and back to the star on the way
     out. On desktop the map stays visible, so opening a figure leaves focus
     where it was. Runs every render (a dozen children) so a covered child that
     remounts is re-covered; focus only moves on the transition. */
  const mainRef = useRef(null)
  const panelCovers = useMediaQuery(PANEL_COVERS_MQ) && !!selectedId
  const wasCovering = useRef(false)
  const returnFocus = useRef(null)
  useEffect(() => {
    const main = mainRef.current
    if (!main) return
    const covered = [...main.children].filter(el =>
      !el.classList.contains('detail-panel') && !el.classList.contains('summon-search'))
    if (panelCovers) {
      const active = document.activeElement
      const focusWasCovered = covered.some(el => el.contains(active))
      covered.forEach(el => el.toggleAttribute('inert', true))
      if (!wasCovering.current) {
        returnFocus.current = focusWasCovered ? active : null
        if (focusWasCovered || !active || active === document.body) {
          main.querySelector('.detail-panel .col-close')?.focus({ preventScroll: true })
        }
      }
    } else if (wasCovering.current) {
      covered.forEach(el => el.toggleAttribute('inert', false))
      const back = returnFocus.current
      returnFocus.current = null
      if (back?.isConnected && (!document.activeElement || document.activeElement === document.body)) {
        back.focus({ preventScroll: true })
      }
    }
    wasCovering.current = panelCovers
  })

  /* The three full-screen overlays are opaque and cover the map completely,
     so the sky is told to stop drawing under them. It keeps animating
     otherwise — both float layers re-rasterizing the whole graph every frame,
     the shimmer, the flares, the ambient comet — and the overlays' own
     `backdrop-filter` panels then have to re-blur that moving backdrop every
     frame on top of it. GuidedSky still flies the
     camera underneath (dormancy pauses animation, not the camera), so closing
     a tour still reveals the sky standing on the last figure. */
  useEffect(() => {
    graphRef.current?.setDormant(storyOpen || zodiacOpen)
  }, [storyOpen, zodiacOpen])

  /* path panel: when it opens, clear selection; when closed, restore */
  function openPath() {
    setPathOpen(true)
    setSelectedId(null)
    graphRef.current?.clearSelection()
    graphRef.current?.resetView()   // enter path mode at the opening overview
  }
  function closePath() {
    setPathOpen(false)
    graphRef.current?.clearPathHighlight()
  }

  /* detail panel close — shared by the panel's own ✕, the reset-view button,
     and Escape (below), so all three ways out of a figure agree */
  function closeDetail() {
    setSelectedId(null)
    graphRef.current?.clearSelection()
    graphRef.current?.resetView()
  }

  /* ── Guided Sky (cinematic story mode) ──────────────────────────── */
  function openStory() {
    if (pathOpen) closePath()
    prevBeatFigRef.current = null
    setStoryFigId(null)
    setStoryTourId(null)
    setStoryBeat(0)
    setStoryOpen(true)
  }
  /* opened from a figure's Stories list — lands on the chapter where it enters */
  function openTale(tourId, beat) {
    if (pathOpen) closePath()
    prevBeatFigRef.current = null
    setStoryFigId(null)
    setStoryTourId(tourId)
    setStoryBeat(beat || 0)
    setStoryOpen(true)
  }
  /* opened from ENTER THE STORY — the selected figure's own tale, told in the
     same reading column as the tours */
  function openFigureStory() {
    if (!selectedId) return
    if (pathOpen) closePath()
    prevBeatFigRef.current = null
    setStoryFigId(selectedId)
    setStoryTourId(null)
    setStoryBeat(0)
    setStoryOpen(true)
  }
  /* `returnTo` is the figure whose own tale just closed. The overlay flew the
     map through every chapter's figure underneath itself, so without this the
     reader would come back to the last chapter's star — and its panel —
     instead of the figure they opened the story from. */
  function closeStory(returnTo) {
    setStoryOpen(false)
    graphRef.current?.setTourLock(false)
    graphRef.current?.clearLitEdge()
    prevBeatFigRef.current = null
    if (returnTo) graphRef.current?.select(returnTo, true)
  }
  /* a figure named in a chapter: leave the tale and travel to it */
  function navigateFromStory(id) {
    closeStory()
    /* Wake the sky BEFORE the camera call: `setStoryOpen` only lands in the
       effect after this handler returns, and a dormant graph jumps its camera
       instead of flying it. Here the viewer asked to travel to a figure and is
       about to be looking at the map, so they get the flight. */
    graphRef.current?.setDormant(false)
    graphRef.current?.select(id, true)
  }
  function handleStoryBeat(fig) {
    graphRef.current?.select(fig, true, { tour: true })
    graphRef.current?.setTourLock(true)
    if (prevBeatFigRef.current && prevBeatFigRef.current !== fig) {
      graphRef.current?.litEdge(prevBeatFigRef.current, fig)
    } else {
      graphRef.current?.clearLitEdge()
    }
    prevBeatFigRef.current = fig
  }

  const handleNodeSelect = useCallback((id) => {
    setSelectedId(id)
    if (id) setHintFaded(true)
  }, [])

  /* header button style helper — dissolved text; brighten on hover */
  function hbtn(active) {
    return { ...S.hbtn, ...(active ? S.hbtnActive : {}) }
  }
  function navHover(active) {
    return {
      onMouseEnter: e => { e.currentTarget.style.color = '#cdb88a' },
      onMouseLeave: e => { e.currentTarget.style.color = active ? '#cdb88a' : '#8a94a6' },
    }
  }

  return (
    <div className="atlas-root" style={S.root}>

      {/* ── main (full-bleed sky; chrome floats over it) ───────────── */}
      <main ref={mainRef} className="atlas-main" style={{ position:'absolute', inset:0, overflow:'hidden' }}>
        {/* A plain wrapper, because `inert` (see panelCovers) only takes on HTML
            elements and SkyGraph renders its two svgs bare. Absolute with no
            z-index, so it makes no stacking context and the atlas's screen
            blends still reach the backdrop svg beneath them. */}
        <div className="atlas-sky" style={{ position:'absolute', inset:0 }}>
          <SkyGraph ref={graphRef} onSelect={handleNodeSelect}/>
        </div>

        {/* ── wordmark + invitation, floating on the void ──────────── */}
        <div className="atlas-brand" style={{ position:'absolute', top:20, left:22, zIndex:30, pointerEvents:'none' }}>
          <div className="atlas-brand-heading">
            <img className="atlas-brand-mark" src="/logo.svg" width="46" height="46" alt="" aria-hidden="true" />
            <div>
              <div style={{ fontFamily:'Cinzel, serif', fontWeight:500, fontSize:19, letterSpacing:'.34em',
                color:'#cdb88a', paddingLeft:'.34em' }}>THEOGONY</div>
              <div style={{ fontFamily:'Cinzel, serif', fontSize:12, letterSpacing:'.22em', color:'#8a94a6',
                textTransform:'uppercase', margin:'5px 0 0 .34em' }}>A Web of Becoming</div>
            </div>
          </div>
          {/* the invitation — the one line that says what to do */}
          <button
            onClick={openStory}
            style={{ pointerEvents:'auto', display:'block', margin:'11px 0 0 .1em', padding:0,
              background:'none', border:'none', cursor:'pointer', textAlign:'left',
              fontFamily:"'Crimson Pro', serif", fontStyle:'italic', fontSize:16.5, color:'#8891a3',
              transition:'color .2s' }}
            onMouseEnter={e => e.currentTarget.style.color = '#cdb88a'}
            onMouseLeave={e => e.currentTarget.style.color = '#8891a3'}
          >
            Trace any figure back to Chaos&nbsp;
            <span style={{ color:'#cdb88a' }}>→</span>
          </button>
        </div>

        {/* ── dissolved nav, floating top-right ────────────────────── */}
        <nav className="atlas-nav" aria-label="Explore the atlas">
          <button style={hbtn(searchOpen)} {...navHover(searchOpen)} onClick={openSearch}
            aria-keyshortcuts="/" aria-expanded={searchOpen}>
            Search
          </button>
          <button style={hbtn(pathOpen)} {...navHover(pathOpen)} onClick={() => pathOpen ? closePath() : openPath()}>
            Path
          </button>
          <button style={hbtn(legendOpen)} {...navHover(legendOpen)} onClick={() => setLegendOpen(v => !v)}>
            Legend
          </button>
          <button style={hbtn(storyOpen)} {...navHover(storyOpen)} onClick={openStory}>
            Story
          </button>
          <button style={hbtn(zodiacOpen)} {...navHover(zodiacOpen)} onClick={() => setZodiacOpen(true)}>
            Zodiac
          </button>
          <button style={hbtn(false)} {...navHover(false)}
            onClick={() => setShortcutsOpen(v => !v)} aria-label="Keyboard shortcuts">?</button>
        </nav>

        {/* path panel */}
        {pathOpen && (
          <PathPanel
            sortedNodes={sortedNodes}
            nodeById={nodeById}
            adj={adj}
            onClose={closePath}
            onFlyTo={id => graphRef.current?.flyTo(id, 2.2)}
            onHighlight={ids => ids ? graphRef.current?.highlightPath(ids) : graphRef.current?.clearPathHighlight()}
          />
        )}

        {/* legend */}
        {legendOpen && <LegendPanel onClose={() => setLegendOpen(false)}/>}

        {/* era axis — generational depth scale in the lower-left corner (hidden
            while the path panel occupies that side of the screen) */}
        {!pathOpen && <EraAxis/>}

        {/* detail panel */}
        <DetailPanel
          nodeId={selectedId}
          nodeById={nodeById}
          onClose={closeDetail}
          onNavigate={id => {
            graphRef.current?.select(id, true)
            setSelectedId(id)
          }}
          onOpenStory={openFigureStory}
          onOpenTale={openTale}
        />

        {/* hint */}
        <p className="atlas-hint" style={{
          position:'absolute', left:'50%', bottom:16, transform:'translateX(-50%)',
          zIndex:10, fontStyle:'italic', fontSize:15, color:'#7a8396',
          pointerEvents:'none', transition:'opacity .3s', opacity: hintFaded ? 0 : 1,
          whiteSpace:'nowrap', margin:0,
        }}>
          Click a star to explore · Drag to roam · Scroll to zoom · <span style={{ color:'#8a94a6' }}>/</span> to search
        </p>

        {/* reset view — dissolved to bare small caps like the rest of the chrome */}
        <button
          className="atlas-reset"
          onClick={closeDetail}
          style={{
            position:'absolute', right:24, bottom:18, zIndex:22,
            fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.18em', color:'#7a8396',
            background:'none', border:'none', padding:'6px 3px', cursor:'pointer',
            transition:'color .18s', textTransform:'uppercase',
          }}
          onMouseEnter={e => { e.currentTarget.style.color='#cdb88a' }}
          onMouseLeave={e => { e.currentTarget.style.color='#7a8396' }}
        >
          ⤢ Reset View
        </button>

        {/* summoned search line ("/") */}
        <SummonSearch
          open={searchOpen}
          onClose={() => setSearchOpen(false)}
          sortedNodes={sortedNodes}
          onPick={id => { graphRef.current?.select(id, true); setHintFaded(true) }}
        />
      </main>

      {/* keyboard shortcuts overlay */}
      {shortcutsOpen && (
        <div style={{
          position:'fixed', inset:0, zIndex:200, display:'grid', placeItems:'center',
          background:'rgba(4,6,12,.7)', backdropFilter:'blur(4px)',
        }} onClick={() => setShortcutsOpen(false)}>
          <div style={{
            background:'rgba(10,14,22,.95)', border:'1px solid #262e3c', borderRadius:14,
            padding:'28px 36px', maxWidth:360, width:'90%', boxShadow:'0 16px 48px rgba(0,0,0,.6)',
          }} onClick={e => e.stopPropagation()}>
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:20 }}>
              <span style={{ fontFamily:'Cinzel, serif', fontSize:15.5, letterSpacing:'.16em', color:'#cdb88a' }}>SHORTCUTS</span>
              <button onClick={() => setShortcutsOpen(false)} style={{
                background:'none', border:'none', color:'#8a94a6', fontSize:18, cursor:'pointer', padding:4,
              }}>✕</button>
            </div>
            {[
              ['Click node', 'Select & view details'],
              ['Drag node', 'Reposition a star'],
              ['Scroll / Pinch', 'Zoom in or out'],
              ['Click + drag canvas', 'Pan the view'],
              ['Esc', 'Close panel / overlay'],
              ['← →', 'Navigate tour or zodiac'],
              ['Space', 'Play / pause tour'],
            ].map(([key, desc]) => (
              <div key={key} style={{ display:'flex', justifyContent:'space-between', gap:16, padding:'7px 0', borderBottom:'1px solid #141820' }}>
                <span style={{ fontFamily:'Cinzel, serif', fontSize:12.5, letterSpacing:'.06em', color:'#ece6d6', whiteSpace:'nowrap' }}>{key}</span>
                <span style={{ fontSize:14.5, fontStyle:'italic', color:'#8a94a6', textAlign:'right' }}>{desc}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* The lazily-loaded full-screen overlays. A bare veil covers the chunk
          fetch on first open so nothing flashes through to the map, and the
          boundary catches a fetch that never lands. */}
      <OverlayBoundary onDismiss={() => { setStoryOpen(false); setZodiacOpen(false) }}>
      <Suspense fallback={<div style={{ position:'fixed', inset:0, zIndex:1000, background:'rgba(4,6,12,.85)' }}/>}>

      {/* guided sky — every story, tours and a figure's own tale alike */}
      {storyOpen && (
        <GuidedSky
          initialTourId={storyTourId}
          initialBeat={storyBeat}
          figureId={storyFigId}
          onClose={closeStory}
          onBeatChange={handleStoryBeat}
          onNavigate={navigateFromStory}
        />
      )}

      {/* zodiac sky — standalone cinematic zodiac view */}
      {zodiacOpen && <ZodiacSky onClose={() => setZodiacOpen(false)} />}

      </Suspense>
      </OverlayBoundary>
    </div>
  )
}
