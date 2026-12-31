import { motion } from 'framer-motion'
import { ArrowRight, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import { Link } from 'react-router-dom'
import { CountUp } from '../components/CountUp'
import { HERO_STATS } from '../lib/data'

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.08 } },
}

const item = {
  hidden: { opacity: 0, y: 26 },
  show: { opacity: 1, y: 0, transition: { duration: 0.65, ease: [0.22, 1, 0.36, 1] as const } },
}

export function Hero() {
  return (
    <section className="relative overflow-hidden pt-36 pb-20 sm:pt-44 lg:pb-28">
      <div className="container-site grid items-center gap-14 lg:grid-cols-[1.1fr_0.9fr]">
        <motion.div variants={container} initial="hidden" animate="show" className="flex flex-col items-start gap-6">
          <motion.span variants={item} className="chip">
            <Sparkles size={13} />
            Starlink &amp; Technology Solutions — Zimbabwe
          </motion.span>

          <motion.h1
            variants={item}
            className="font-display text-[clamp(46px,6.8vw,92px)] leading-[0.9] tracking-wide text-white"
          >
            Connect. Build.
            <br />
            <span className="text-gradient">Scale with Preyone.</span>
          </motion.h1>

          <motion.p variants={item} className="max-w-xl text-[15px] leading-relaxed text-slate-300/90 sm:text-lg">
            From Starlink satellite internet and high-performance gaming rigs to flagship devices,
            enterprise networks, and custom software — Preyone delivers the tech that moves you forward.
          </motion.p>

          <motion.div variants={item} className="flex flex-wrap items-center gap-4">
            <Link to="/#starlink" className="btn-primary px-7 py-3.5 text-sm uppercase tracking-wide">
              Get Starlink
              <ArrowRight size={16} />
            </Link>
            <Link to="/hardware" className="btn-ghost px-7 py-3.5 text-sm uppercase tracking-wide">
              Explore Hardware
            </Link>
          </motion.div>

          <motion.div variants={item} className="mt-4 grid w-full max-w-xl grid-cols-2 gap-px overflow-hidden rounded-2xl border border-white/10 bg-white/10 sm:grid-cols-4">
            {HERO_STATS.map((stat) => (
              <div key={stat.label} className="flex flex-col gap-1 bg-panel/90 px-4 py-4">
                <span className="font-display text-2xl text-white sm:text-3xl">
                  <CountUp value={stat.value} suffix={stat.suffix} />
                </span>
                <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{stat.label}</span>
              </div>
            ))}
          </motion.div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.9, delay: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="relative mx-auto w-full max-w-xl lg:max-w-none"
        >
          <div className="absolute -inset-4 rounded-[2.2rem] bg-gradient-to-r from-cyan-500/15 via-fuchsia-500/10 to-indigo-500/15 blur-2xl" />
          <div className="glass glow-brand relative overflow-hidden rounded-[2rem] border border-white/12 p-3 sm:p-4">
            <div className="relative overflow-hidden rounded-[1.4rem] border border-white/10 bg-ink/70">
              <motion.img
                src="/images/hardware-gaming-rig.jpg"
                alt="High-performance gaming rig"
                className="h-[320px] w-full object-cover sm:h-[420px]"
                initial={{ scale: 1.04 }}
                animate={{ scale: 1 }}
                transition={{ duration: 1.4, ease: 'easeOut' }}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/10" />
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_80%_15%,rgba(0,212,255,0.35),transparent_28%),radial-gradient(circle_at_20%_80%,rgba(255,0,255,0.25),transparent_30%)]" />
              <motion.div
                className="absolute inset-y-0 left-[-30%] w-1/3 bg-gradient-to-r from-transparent via-white/12 to-transparent skew-x-[-18deg]"
                animate={{ x: ['0%', '420%'] }}
                transition={{ duration: 5, repeat: Infinity, repeatDelay: 2.2, ease: 'easeInOut' }}
              />

              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.6, duration: 0.5 }}
                className="absolute left-4 top-4 rounded-2xl border border-cyan-400/25 bg-black/35 px-4 py-3 backdrop-blur-md"
              >
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-cyan-200">Preyone Tech</p>
                <p className="mt-1 font-display text-2xl leading-none tracking-wide text-white">Next-Level Hardware</p>
              </motion.div>

              <motion.div
                animate={{ y: [0, -8, 0] }}
                transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute right-4 top-4 flex items-center gap-2 rounded-full border border-fuchsia-400/30 bg-black/35 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-fuchsia-100 backdrop-blur-md"
              >
                <Zap size={12} className="text-fuchsia-300" />
                Gaming / Business / Mobile
              </motion.div>

              <div className="absolute inset-x-4 bottom-4 grid grid-cols-3 gap-3">
                {[
                  { src: '/images/hardware-gaming-laptop.jpg', label: 'Gaming Laptops' },
                  { src: '/images/hardware-phone.jpg', label: 'Flagship Phones' },
                  { src: '/images/hardware-network.jpg', label: 'Network Gear' },
                ].map((item, i) => (
                  <motion.div
                    key={item.label}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.55 + i * 0.1, duration: 0.45 }}
                    className="group overflow-hidden rounded-xl border border-white/15 bg-black/35 backdrop-blur-md"
                  >
                    <div className="relative h-20 overflow-hidden sm:h-24">
                      <img src={item.src} alt={item.label} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110" loading="lazy" />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 to-transparent" />
                    </div>
                    <p className="px-2 py-2 text-center text-[9px] font-bold uppercase tracking-wider text-slate-200 sm:text-[10px]">{item.label}</p>
                  </motion.div>
                ))}
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <div className="flex items-center gap-3">
                <img src="/images/preyonelogomainzw.png" alt="Preyone" className="h-10 w-auto" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-white">Preyone Enterprises</p>
                  <p className="text-[11px] text-slate-400">Authorised Starlink reseller &amp; technology partner</p>
                </div>
              </div>
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-200 sm:inline-flex">
                <ShieldCheck size={11} />
                Trusted Local Support
              </span>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  )
}