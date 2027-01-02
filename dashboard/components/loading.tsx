import type { ReactNode } from 'react'

/** Lingkaran berputar kecil untuk tombol dan menu. */
export function Ring() {
  return <span className="ring" aria-hidden="true" />
}

function Screen({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return <div className={className} role="status"><span className="fx-sr">Memuat {label}…</span>{children}</div>
}

const Bone = ({ w, h, r }: { w?: number | string; h: number; r?: number }) => <i className="bone" style={{ width: w ?? '100%', height: h, borderRadius: r }} />
const times = (count: number, render: (index: number) => ReactNode) => Array.from({ length: count }, (_, index) => render(index))

const rows = (count: number) => times(count, (index) => (
  <div className="bone-row" key={index}><Bone w={40} h={40} r={14} /><div><Bone w={`${62 - (index % 3) * 12}%`} h={13} /><Bone w="34%" h={10} /></div><Bone w={64} h={13} /></div>
))

export function AnalyticsLoading() {
  return (
    <Screen label="analitik" className="fx">
      <div className="fx-bar"><div className="fx-bar-row"><Bone h={44} r={22} /><Bone w={56} h={44} r={22} /></div></div>
      <div className="bone-strip">{times(5, (index) => <div key={index}><Bone w={48} h={48} r={16} /><Bone w={40} h={9} /></div>)}</div>
      <div className="fx-grid">
        <div className="fx-card"><Bone w="58%" h={30} /><div className="bone-gap" /><Bone w="38%" h={12} /><div className="bone-bars">{[44, 70, 32, 88, 56, 76, 40].map((height, index) => <i className="bone" key={index} style={{ height: `${height}%` }} />)}</div></div>
        <div className="fx-card">{rows(5)}</div>
      </div>
    </Screen>
  )
}

export function BudgetsLoading() {
  return (
    <Screen label="budget" className="fx">
      <div className="fx-bar"><div className="fx-bar-row"><Bone w={56} h={44} r={22} /><Bone h={44} r={22} /><Bone w={56} h={44} r={22} /></div></div>
      <div className="fx-grid">
        <div className="fx-card bone-gauge"><svg viewBox="0 0 230 124" aria-hidden="true"><path d="M15 115A100 100 0 0 1 215 115" /></svg><Bone w="46%" h={26} /><Bone w="30%" h={11} /></div>
        <div className="fx-card">{rows(5)}</div>
      </div>
    </Screen>
  )
}

export function ChatLoading() {
  return (
    <Screen label="chat" className="chat-app">
      <header className="chat-header"><Bone w={42} h={42} r={21} /><div className="bone-stack"><Bone w={130} h={13} /><Bone w={190} h={10} /></div></header>
      <div className="chat-scroll bone-chat">{[[46, 44], [72, 96], [38, 44], [66, 78], [52, 44]].map(([width, height], index) => <i className={`bone ${index % 2 ? '' : 'mine'}`} key={index} style={{ width: `${width}%`, height }} />)}</div>
      <div className="chat-composer"><Bone h={44} r={13} /><Bone w={44} h={44} r={22} /></div>
    </Screen>
  )
}

export function SettingsLoading() {
  return (
    <Screen label="pengaturan">
      <header className="page-header"><div className="bone-stack"><Bone w={190} h={30} /><Bone w={250} h={12} /></div></header>
      <div className="settings-grid">{times(4, (index) => <div className="card panel bone-stack" key={index}><Bone w="42%" h={17} /><Bone w="76%" h={11} /><Bone h={46} r={12} /><Bone w={120} h={44} r={12} /></div>)}</div>
    </Screen>
  )
}
