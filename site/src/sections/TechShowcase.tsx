import { AnimatePresence, motion } from 'framer-motion'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Reveal } from '../components/Reveal'
import { SectionHeading } from '../components/SectionHeading'
import { TiltCard } from '../components/TiltCard'
import { PRODUCTS, PRODUCT_FILTERS, TECH_MARQUEE } from '../lib/data'
import type { Product, ProductCategory } from '../lib/data'

function ProductCard({ product }: { product: Product }) {
  const Icon = product.icon
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.94, y: 24 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 12 }}
      transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
      className="h-full"
    >
      <TiltCard className="h-full">
        <article className="mesh-card glass group relative flex h-full flex-col overflow-hidden rounded-3xl transition-all duration-300 hover:border-cyan-400/25 hover:shadow-[0_20px_70px_rgba(0,212,255,0.12)]">
          {product.image ? (
            <div className="relative h-56 overflow-hidden border-b border-white/8 sm:h-64">
              <motion.img
                src={product.image}
                alt={product.name}
                loading="lazy"
                className="h-full w-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0a0d17] via-[#0a0d17]/20 to-transparent" />
              <div className="absolute inset-0 bg-[linear-gradient(120deg,rgba(0,212,255,0.18),transparent_45%,rgba(255,0,255,0.14))] opacity-70 mix-blend-screen" />
              <motion.div
                aria-hidden
                className="absolute -left-10 top-0 h-full w-24 bg-white/10 blur-2xl"
                animate={{ x: ['-20%', '220%'] }}
                transition={{ duration: 3.8, repeat: Infinity, repeatDelay: 2.2, ease: 'easeInOut' }}
              />
              <div className="absolute left-4 top-4 flex items-center gap-2">
                <span className="rounded-full border border-white/15 bg-black/35 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-slate-100 backdrop-blur-md">
                  {product.category}
                </span>
                {product.badge && (
                  <span className="chip rounded-full bg-cyan-400/15 text-cyan-100">
                    {product.badge}
                  </span>
                )}
              </div>
              <div className="absolute bottom-4 right-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-cyan-400/30 bg-black/35 text-cyan-200 backdrop-blur-md">
                <Icon size={22} />
              </div>
            </div>
          ) : (
            <div className="relative mb-5 flex items-center justify-between gap-3 px-6 pt-6" style={{ transform: 'translateZ(42px)' }}>
              <div className="animate-float flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 text-cyan-300 shadow-[0_0_28px_rgba(0,212,255,0.25)]">
                <Icon size={24} />
              </div>
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                {product.category}
              </span>
              {product.badge && (
                <span className="chip rounded-xl bg-cyan-400/10 text-cyan-200">{product.badge}</span>
              )}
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
                    <motion.div
                      className="spec-fill"
                      initial={{ width: 0 }}
                      whileInView={{ width: `${spec.pct}%` }}
                      viewport={{ once: true, margin: '-40px' }}
                      transition={{ duration: 0.9, ease: 'easeOut', delay: 0.15 }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-between gap-3 border-t border-white/8 pt-5">
              <div className="flex items-baseline gap-1.5">
                <span className="font-display text-3xl leading-none tracking-wide text-white">{product.price}</span>
                <span className="text-[11px] text-slate-500">{product.priceNote}</span>
              </div>
              <Link to="/#contact" className="btn-ghost px-5 py-2.5 text-xs uppercase tracking-wide">
                Get a Quote
              </Link>
            </div>
          </div>
        </article>
      </TiltCard>
    </motion.div>
  )
}

export function TechShowcase() {
  const [active, setActive] = useState<'All' | ProductCategory>('All')
  const filtered = active === 'All' ? PRODUCTS : PRODUCTS.filter((p) => p.category === active)

  return (
    <section id="hardware" className="relative py-24">
      <div className="container-site">
        <SectionHeading
          label="Latest Tech & Hardware"
          title="The Showcase"
          desc="High-end gaming laptops, flagships, mobile devices and networking gear ? with warranty, configuration and local support."
        />

        {/* Marquee strip */}
        <Reveal>
          <div className="relative mb-12 overflow-hidden rounded-2xl border border-white/8 bg-panel/50 py-4 [mask-image:linear-gradient(90deg,transparent,black_12%,black_88%,transparent)]">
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

        {/* Real hardware spotlight */}
        <Reveal delay={0.05}>
          <div className="mb-12 grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
            <div className="group relative min-h-[280px] overflow-hidden rounded-3xl border border-white/10 bg-panel sm:min-h-[360px]">
              <motion.img
                src="/images/hardware-gaming-rig.jpg"
                alt="High-performance gaming rig"
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]"
                loading="lazy"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/35 to-transparent" />
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(0,212,255,0.28),transparent_35%),radial-gradient(circle_at_80%_30%,rgba(255,0,255,0.22),transparent_35%)]" />
              <motion.div
                className="absolute inset-y-0 left-[-20%] w-1/3 bg-gradient-to-r from-transparent via-white/10 to-transparent skew-x-[-20deg]"
                animate={{ x: ['0%', '420%'] }}
                transition={{ duration: 4.5, repeat: Infinity, repeatDelay: 2.5, ease: 'easeInOut' }}
              />
              <div className="relative flex h-full flex-col justify-end p-7 sm:p-9">
                <span className="chip mb-4 w-fit">Next-Gen Performance</span>
                <h3 className="font-display text-4xl leading-none tracking-wide text-white sm:text-5xl">
                  Gaming Rigs.
                  <br />
                  <span className="text-gradient-cyan">Built to Dominate.</span>
                </h3>
                <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-300 sm:text-base">
                  Real hardware, real performance — sourced, configured, and supported locally by Preyone.
                </p>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              {[
                { src: '/images/hardware-gaming-laptop.jpg', label: 'Gaming Laptops', note: 'RTX power, high refresh displays' },
                { src: '/images/hardware-phone.jpg', label: 'Flagship Phones', note: 'Premium devices for work and life' },
              ].map((card, i) => (
                <motion.div
                  key={card.label}
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={{ delay: i * 0.1, duration: 0.5 }}
                  className="group relative min-h-[170px] overflow-hidden rounded-3xl border border-white/10 bg-panel"
                >
                  <img src={card.src} alt={card.label} loading="lazy" className="absolute inset-0 h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.05]" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                  <div className="relative flex h-full flex-col justify-end p-5">
                    <p className="font-display text-2xl tracking-wide text-white">{card.label}</p>
                    <p className="text-xs text-slate-300">{card.note}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </Reveal>

        {/* Ruijie premium spotlight */}
        <Reveal delay={0.06}>
          <div className="mb-10 overflow-hidden rounded-3xl border border-cyan-400/15 bg-[linear-gradient(135deg,rgba(0,212,255,0.10),rgba(10,13,23,0.92)_35%,rgba(106,13,173,0.18))] p-6 sm:p-8">
            <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
              <div>
                <span className="chip mb-4 w-fit">Official Ruijie / Reyee Solutions</span>
                <h3 className="font-display text-4xl leading-none tracking-wide text-white sm:text-5xl">
                  Ruijie Networking.
                  <br />
                  <span className="text-gradient-cyan">Built for Always-On Performance.</span>
                </h3>
                <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
                  Power your home or business with Ruijie access points, gateways, routers, and outdoor Wi-Fi solutions ? professionally supplied and supported by Preyone.
                </p>
                <div className="mt-6 flex flex-wrap gap-2.5">
                  {['RAP6262(G)', 'RAP6262', 'Gateways & Routers', 'RG-RAP62-OD (OD62)'].map((item) => (
                    <span key={item} className="rounded-full border border-white/12 bg-white/5 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-200">
                      {item}
                    </span>
                  ))}
                </div>
              </div>
              <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-black/25">
                <img src="/images/hardware-switches.jpg" alt="Ruijie networking infrastructure" className="h-56 w-full object-cover opacity-90 sm:h-72" loading="lazy" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10" />
                <div className="absolute bottom-4 left-4 right-4 flex items-center justify-between gap-3">
                  <p className="text-xs font-bold uppercase tracking-[0.18em] text-cyan-200">Enterprise Wi-Fi ? Secure Routing ? Outdoor Coverage</p>
                </div>
              </div>
            </div>
          </div>
        </Reveal>

        {/* Filter tabs */}
        <Reveal delay={0.08}>
          <div className="mb-10 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setActive('All')}
              className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
                active === 'All'
                  ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white shadow-[0_8px_28px_rgba(34,211,238,0.28)]'
                  : 'border border-white/12 bg-white/4 text-slate-400 hover:border-cyan-400/40 hover:text-cyan-300'
              }`}
            >
              All
            </button>
            {PRODUCT_FILTERS.map((filter) => (
              <Link
                key={filter}
                to={`/hardware/${filter.toLowerCase().replace(/\s+/g, '-')}`}
                className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition-all duration-200 ${
                  active === filter
                    ? 'bg-gradient-to-r from-cyan-500 to-fuchsia-500 text-white shadow-[0_8px_28px_rgba(34,211,238,0.28)]'
                    : 'border border-white/12 bg-white/4 text-slate-400 hover:border-cyan-400/40 hover:text-cyan-300'
                }`}
              >
                {filter}
              </Link>
            ))}
          </div>
        </Reveal>

        <motion.div layout className="grid gap-7 sm:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence mode="popLayout">
            {filtered.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </AnimatePresence>
        </motion.div>
      </div>
    </section>
  )
}