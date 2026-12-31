import { AnimatePresence, motion } from 'framer-motion'
import { useMemo } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'
import { TiltCard } from '../components/TiltCard'
import { usePageMeta } from '../hooks/usePageMeta'
import { PRODUCTS, PRODUCT_FILTERS, TECH_MARQUEE } from '../lib/data'
import type { Product, ProductCategory } from '../lib/data'

const CATEGORY_SLUGS: Record<string, ProductCategory | 'all'> = {
  all: 'all',
  starlink: 'Starlink',
  ruijie: 'Ruijie',
  laptops: 'Laptops',
  'gaming-rigs': 'Gaming Rigs',
  gpus: 'GPUs',
  flagships: 'Flagships',
  mobile: 'Mobile',
  networking: 'Networking',
  surveillance: 'Surveillance',
}

const CATEGORY_LABELS: Record<string, string> = {
  all: 'All Hardware',
  starlink: 'Starlink',
  ruijie: 'Ruijie Networking',
  laptops: 'Gaming Laptops',
  'gaming-rigs': 'Gaming Rigs',
  gpus: 'NVIDIA GPUs',
  flagships: 'Flagships',
  mobile: 'Mobile Phones',
  networking: 'Networking',
  surveillance: 'CCTV & Surveillance',
}

function toSlug(cat: string) {
  return cat.toLowerCase().replace(/\s+/g, '-')
}

function ProductCard({ product }: { product: Product }) {
  const Icon = product.icon
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.96, y: 18 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: 10 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="h-full"
    >
      <TiltCard className="h-full">
        <article className="mesh-card glass group relative flex h-full flex-col overflow-hidden rounded-3xl transition-all duration-300 hover:border-cyan-400/25 hover:shadow-[0_20px_70px_rgba(0,212,255,0.12)]">
          {product.image ? (
            <div className="relative h-56 overflow-hidden border-b border-white/8 sm:h-64">
              <img src={product.image} alt={product.name} loading="lazy" className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0a0d17] via-[#0a0d17]/20 to-transparent" />
              <div className="absolute left-4 top-4 flex items-center gap-2">
                <span className="rounded-full border border-white/15 bg-black/35 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-slate-100 backdrop-blur-md">{product.category}</span>
                {product.badge && <span className="chip rounded-full bg-cyan-400/15 text-cyan-100">{product.badge}</span>}
              </div>
              <div className="absolute bottom-4 right-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/30 bg-black/35 text-cyan-200 backdrop-blur-md"><Icon size={22} /></div>
            </div>
          ) : (
            <div className="px-6 pt-6">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 text-cyan-300"><Icon size={24} /></div>
            </div>
          )}
          <div className="flex flex-1 flex-col p-6">
            <h3 className="font-display text-[28px] leading-none tracking-wide text-white">{product.name}</h3>
            <p className="mt-2 min-h-10 text-sm leading-relaxed text-slate-400">{product.tagline}</p>
            <div className="mt-5 flex flex-1 flex-col gap-3.5">
              {product.specs.map((spec) => (
                <div key={spec.label}>
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold uppercase tracking-wider text-slate-300">{spec.label}</span>
                    <span className="text-fuchsia-300">{spec.value}</span>
                  </div>
                  <div className="spec-track">
                    <motion.div className="spec-fill" initial={{ width: 0 }} whileInView={{ width: `${spec.pct}%` }} viewport={{ once: true, margin: '-40px' }} transition={{ duration: 0.9, ease: 'easeOut', delay: 0.15 }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-6 flex items-center justify-between gap-3 border-t border-white/8 pt-5">
              <div className="flex items-baseline gap-1.5">
                <span className="font-display text-3xl leading-none tracking-wide text-white">{product.price}</span>
                {product.priceNote && <span className="text-[11px] text-slate-500">{product.priceNote}</span>}
              </div>
              <Link to="/#contact" className="btn-ghost px-5 py-2.5 text-xs uppercase tracking-wide">Get a Quote</Link>
            </div>
          </div>
        </article>
      </TiltCard>
    </motion.div>
  )
}

export function HardwarePage() {
  const { category = 'all' } = useParams()
  const active = CATEGORY_SLUGS[category] ?? 'all'
  const title = CATEGORY_LABELS[category] ?? 'Hardware'

  usePageMeta(
    `${title} — Preyone Hardware | Zimbabwe`,
    'Shop high-end hardware from Preyone: Starlink, Ruijie networking, gaming laptops, gaming rigs, NVIDIA GPUs, phones, and CCTV surveillance.',
  )

  const filtered = useMemo(() => {
    if (active === 'all') return PRODUCTS
    return PRODUCTS.filter((p) => p.category === active)
  }, [active])

  return (
    <>
      <section className="relative pt-44 pb-8">
        <div className="container-site">
          <SectionHeading
            label="Preyone Hardware"
            title={active === 'all' ? 'High-End Tech & Hardware' : title}
            desc="Starlink kits, Ruijie networking, gaming laptops, custom rigs, NVIDIA GPUs, flagship phones, and CCTV security ? sourced and supported by Preyone in Zimbabwe."
          />
          <Reveal>
            <div className="relative mb-10 overflow-hidden rounded-2xl border border-white/8 bg-panel/50 py-4 [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
              <div className="animate-marquee flex w-max gap-10">
                {[0, 1].map((copy) => (
                  <div key={copy} aria-hidden={copy === 1} className="flex items-center gap-10">
                    {TECH_MARQUEE.map((t) => (
                      <span key={`${copy}-${t}`} className="flex items-center gap-10 whitespace-nowrap text-xs font-bold uppercase tracking-[0.22em] text-slate-500">
                        {t}
                        <span className="h-1.5 w-1.5 rounded-full bg-gradient-to-r from-cyan-400 to-fuchsia-500" />
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </Reveal>

          <div className="mb-10 flex flex-wrap items-center justify-center gap-2.5">
            <Link to="/hardware" className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-all duration-200 ${active === 'all' ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white shadow-[0_8px_28px_rgba(34,211,238,0.28)]' : 'border border-white/12 bg-white/4 text-slate-400 hover:border-cyan-400/40 hover:text-cyan-300'}`}>All</Link>
            {PRODUCT_FILTERS.map((filter) => (
              <Link key={filter} to={`/hardware/${toSlug(filter)}`} className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-all duration-200 ${active === filter ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white shadow-[0_8px_28px_rgba(34,211,238,0.28)]' : 'border border-white/12 bg-white/4 text-slate-400 hover:border-cyan-400/40 hover:text-cyan-300'}`}>
                {CATEGORY_LABELS[toSlug(filter)] ?? filter}
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="relative pb-24">
        <div className="container-site">
          <motion.div layout className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
            <AnimatePresence mode="popLayout">
              {filtered.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </AnimatePresence>
          </motion.div>
          {filtered.length === 0 && (
            <div className="glass rounded-3xl p-10 text-center text-slate-400">No products in this category yet.</div>
          )}
        </div>
      </section>
    </>
  )
}
