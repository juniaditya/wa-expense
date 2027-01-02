import type { Metadata } from 'next'
import Link from 'next/link'
import { Fragment } from 'react'
import './panduan.css'

export const metadata: Metadata = {
  title: 'Panduan WA Expense',
  description: 'Catat pengeluaran lewat chat WhatsApp. Lihat caranya di sini.',
}

/** me = pesan pengguna, bot = balasan. Balasan diringkas dari jawaban bot yang sebenarnya; *teks* berarti tebal. */
type Line = { me: string } | { bot: string }
type Topic = { id: string; nav: string; title: string; text: string; chat: Line[]; more?: string[] }

const START: Topic[] = [
  {
    id: 'daftar', nav: 'Daftar', title: 'Daftar', text: 'Kirim DAFTAR dan namamu ke nomor bot.',
    chat: [{ me: 'DAFTAR Rina' }, { bot: '✅ *Akun siap, Rina!*\n\nCoba sekarang, tulis:\n*kopi 18k*\n\n📌 Ketik *MENU* untuk melihat semua pilihannya.' }],
    more: ['MENU', 'PANDUAN'],
  },
  {
    id: 'catat', nav: 'Catat', title: 'Tulis pengeluaranmu', text: 'Langsung tersimpan. Boleh beberapa sekaligus, dan kategorinya diisi otomatis.',
    chat: [{ me: 'kopi 18k, bensin 50k' }, { bot: '✅ *Tercatat*\n\n1. *Kopi* · *Rp18.000*\n   Kopi & Kafe · hari ini\n\n2. *Bensin* · *Rp50.000*\n   Bensin & BBM · hari ini\n\n*Total Rp68.000*' }],
    more: ['makan siang 25k qris', 'parkir 5k kemarin', 'foto struk', 'voice note'],
  },
  {
    id: 'perbaiki', nav: 'Perbaiki', title: 'Salah? Betulkan saja', text: 'Foto struk dan voice note diperlihatkan dulu. Balas YA untuk menyimpannya.',
    chat: [{ me: 'yang pertama 20k' }, { bot: '✅ *Diperbaiki*\n\n✏️ *Kopi* · hari ini\n   Rp18.000 → *Rp20.000*' }],
    more: ['UNDO', 'buang nomor 2'],
  },
]

const TOPICS: Topic[] = [
  {
    id: 'tanya', nav: 'Tanya', title: 'Tanya pengeluaranmu', text: 'Tulis seperti bertanya ke teman.',
    chat: [{ me: 'pengeluaran bulan ini' }, { bot: '📊 *Pengeluaran Desember 2026*\n\n*Rp753.000*\n6 transaksi' }],
    more: ['berapa kali beli kopi bulan ini', 'bandingkan makan Oktober dan November', 'pengeluaran Juli sampai Desember'],
  },
  {
    id: 'analisis', nav: 'Analisis', title: 'Lihat polanya', text: 'Setelah mencatat, bot menawarkan analisis yang cocok. Balas angkanya.',
    chat: [{ me: 'bakmi 95k' }, { bot: '✅ *Tercatat*\n\n*Bakmi* · *Rp95.000*\n\n*Mau lihat?* Balas angkanya.\n1️⃣ Analisis makanan bulan ini\n2️⃣ Makanan termahal bulan ini\n3️⃣ Kenapa makanan naik 18%' }, { me: '1' }, { bot: '📊 *Makanan bulan ini*\n\n*Rp1.240.000* · 31x\n🔺 Naik 18% dari 1–25 Nov\n\n*Kopi & Kafe* · Rp520.000\n▓▓▓▓░░░░░░ 42%' }],
    more: ['kenapa bulan ini boros', 'cara hemat paling terasa', 'perkiraan akhir bulan', 'matikan saran'],
  },
  {
    id: 'ubah', nav: 'Ubah', title: 'Ubah atau hapus', text: 'Sebut barangnya dan apa yang benar. Catatan lama baru berubah setelah kamu balas YA.',
    chat: [{ me: 'bensin kemarin harusnya 48k' }, { bot: '📝 *Cek dulu, belum disimpan*\n\n✏️ *Bensin* · kemarin\n   Rp50.000 → *Rp48.000*' }, { me: 'YA' }],
    more: ['hapus makan kemarin', 'semua grab bulan ini jadi Transportasi'],
  },
  {
    id: 'pendapatan', nav: 'Gaji', title: 'Catat gajimu', text: 'Tulis yang masuk rekening. Sisa uangmu muncul di Analitik.',
    chat: [{ me: 'gaji 200rb yen' }, { bot: '✅ *Pendapatan tercatat*\n\n💴 Gaji · *¥200.000*\n   hari ini · masuk rekening' }, { me: 'sisa gaji' }, { bot: '💴 *Desember 2026*\n\n*Sisa ¥76.000*\n▓▓▓▓▓▓░░░░ 62% terpakai' }],
    more: ['foto slip gaji', 'gaji kotor 260rb yen bersih 200rb', 'tambah potongan', 'hapus gaji november'],
  },
  {
    id: 'budget', nav: 'Budget', title: 'Pasang budget', text: 'Lalu tanya sebelum belanja.',
    chat: [{ me: 'budget makan 1jt tiap bulan' }, { bot: '📝 *Cek dulu, belum disimpan*\n\n🎯 Budget *Makanan & Minuman* · *Rp1.000.000*\n   Desember 2026 · 🔁 tiap bulan' }, { me: 'YA' }],
    more: ['hari ini boleh jajan berapa', 'sisa budget makan', 'kalau beli sepatu 500rb masih aman?'],
  },
  {
    id: 'tagihan', nav: 'Tagihan', title: 'Tagihan rutin', text: 'Diingatkan sehari sebelumnya. Balas SUDAH kalau sudah dibayar.',
    chat: [{ me: 'ingatkan kos 1,5jt tiap tanggal 1' }, { bot: '📝 *Cek dulu, belum disimpan*\n\n🔔 *Kos* · *Rp1.500.000*\n   tiap tanggal 1' }, { me: 'YA' }],
    more: ['daftar tagihan', 'hapus tagihan rutin kos', 'nyalakan rekap mingguan'],
  },
  {
    id: 'website', nav: 'Website', title: 'Lihat grafiknya', text: 'Kirim DASHBOARD. Pertama kali, kamu dapat link untuk membuat password.',
    chat: [{ me: 'DASHBOARD' }, { bot: '🌐 *Dashboard WA Expense*\n\nAkun web belum aktif. Buat password dulu lewat link ini.\n\nLink aktivasi berlaku *15 menit*.' }],
    more: ['RESET PASSWORD'],
  },
]

const FAQ: Array<[string, string]> = [
  ['Lupa semua perintahnya?', 'Kirim *MENU*. Semua pilihan dan contohnya muncul di chat.'],
  ['Lupa password website?', 'Kirim *RESET PASSWORD* dari nomor yang terdaftar.'],
  ['Nama sudah dipakai saat daftar?', 'Tambah angka, misalnya *DAFTAR Rina2*. Nama ini hanya untuk akunmu.'],
  ['Punya dua nomor WhatsApp?', 'Kirim *KODE TAUTKAN* dari nomor lama. Lalu dari nomor baru, kirim *TAUTKAN* dan kodenya.'],
  ['Pakai yen?', 'Tulis *ramen 1500 yen*, atau *ganti mata uang yen* supaya jadi mata uang utama.'],
  ['Mau diingatkan saat gajian?', 'Buka *Pengaturan*, lalu nyalakan *Gaji tetap*. Gajimu baru dicatat setelah kamu ketuk.'],
  ['Mau diingatkan lewat aplikasi?', 'Buka *Pengaturan* di aplikasi atau website, lalu nyalakan *Notifikasi di perangkat ini*. Jenisnya bisa dipilih satu per satu.'],
  ['Pesan otomatis terlalu banyak?', 'Kirim *matikan semua notifikasi*. Bisa juga diatur di halaman Pengaturan.'],
]

function Bold({ text }: { text: string }) {
  return text.split(/(\*[^*\n]+\*)/g).map((part, i) =>
    part.startsWith('*') && part.endsWith('*') && part.length > 2 ? <strong key={i}>{part.slice(1, -1)}</strong> : <Fragment key={i}>{part}</Fragment>)
}

function Section({ topic, step }: { topic: Topic; step?: number }) {
  return (
    <section className="guide-topic" id={topic.id} aria-labelledby={`${topic.id}-judul`}>
      <div className="guide-copy">
        <h2 id={`${topic.id}-judul`}>{step ? <span className="guide-step">{step}</span> : null}{topic.title}</h2>
        <p>{topic.text}</p>
        {topic.more ? (
          <div className="guide-more">
            <span>Bisa juga</span>
            <ul>{topic.more.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        ) : null}
      </div>
      <div className="guide-chat" role="group" aria-label={`Contoh chat: ${topic.title}`}>
        {topic.chat.map((line, i) => 'me' in line
          ? <div className="chat-bubble mine" key={i}><span className="guide-sr">Kamu: </span>{line.me}</div>
          : <div className="chat-bubble bot" key={i}><span className="guide-sr">Bot: </span><Bold text={line.bot} /></div>)}
      </div>
    </section>
  )
}

export default function GuidePage() {
  return (
    <div className="guide">
      <header className="guide-top">
        <span className="guide-brand"><span aria-hidden="true">Rp</span>WA Expense</span>
        <Link className="btn btn-secondary" href="/login">Masuk</Link>
      </header>
      <main>
        <div className="guide-hero">
          <h1>Catat pengeluaran semudah kirim chat</h1>
          <p>Tulis di WhatsApp. Bot yang merapikan, menghitung, dan mengingatkan.</p>
          <nav aria-label="Isi panduan">
            {[...START, ...TOPICS].map((topic) => <a key={topic.id} href={`#${topic.id}`}>{topic.nav}</a>)}
          </nav>
        </div>
        {START.map((topic, i) => <Section key={topic.id} topic={topic} step={i + 1} />)}
        <h2 className="guide-divider">Setelah terbiasa</h2>
        {TOPICS.map((topic) => <Section key={topic.id} topic={topic} />)}
        <section className="guide-faq" aria-labelledby="tanya-jawab">
          <h2 id="tanya-jawab">Kalau bingung</h2>
          {FAQ.map(([question, answer]) => <details key={question}><summary>{question}</summary><p><Bold text={answer} /></p></details>)}
        </section>
      </main>
    </div>
  )
}
