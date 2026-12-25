import {
  BriefcaseBusiness, Bus, CircleHelp, Clapperboard, FileText, Gift, GraduationCap, HeartPulse, House,
  Landmark, Plane, Repeat, Send, ShoppingBag, Sparkles, Tag, Utensils, Zap, type LucideIcon,
} from 'lucide-react'

export const NO_CATEGORY = 'Perlu kategori'

/** Nama kategori utama, sama dengan sql/18_category_taxonomy_v1102_actual_tree.sql. */
const ICONS: Record<string, LucideIcon> = {
  'Makanan & Minuman': Utensils,
  'Belanja & Kebutuhan': ShoppingBag,
  Transportasi: Bus,
  'Tagihan & Utilitas': Zap,
  'Tempat Tinggal & Rumah': House,
  'Hiburan & Rekreasi': Clapperboard,
  Kesehatan: HeartPulse,
  'Perawatan Diri': Sparkles,
  Langganan: Repeat,
  'Sosial, Hadiah & Keluarga': Gift,
  Pendidikan: GraduationCap,
  Perjalanan: Plane,
  'Keuangan & Cicilan': Landmark,
  'Kerja & Usaha': BriefcaseBusiness,
  'Administrasi & Dokumen': FileText,
  'Transfer ke Orang': Send,
  Lainnya: Tag,
}

export const MAIN_CATEGORIES = Object.keys(ICONS)

export function CategoryIcon({ name, size = 20 }: { name: string; size?: number }) {
  const Icon = ICONS[name] || (name === NO_CATEGORY ? CircleHelp : Tag)
  return <Icon size={size} aria-hidden="true" />
}

export function shortCategory(name: string) {
  return name.split(/,| & /)[0]
}
