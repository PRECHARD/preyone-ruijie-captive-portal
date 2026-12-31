import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { Background } from './components/Background'
import { Footer } from './components/Footer'
import { Nav } from './components/Nav'
import { WhatsAppFab } from './components/WhatsAppFab'
import { AboutPage } from './pages/AboutPage'
import { BusinessAppsPage } from './pages/BusinessAppsPage'
import { HomePage } from './pages/HomePage'
import { PartnersPage } from './pages/PartnersPage'
import { PaymentPage } from './pages/PaymentPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { PricingPage } from './pages/PricingPage'
import { ProductPage } from './pages/ProductPage'
import { ServicesPage } from './pages/ServicesPage'
import { HardwarePage } from './pages/HardwarePage'
import { I18nProvider } from './lib/i18n'

function ScrollManager() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    if (hash) {
      const el = document.querySelector(hash)
      if (el) {
        requestAnimationFrame(() => {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' })
        })
        return
      }
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior })
  }, [pathname, hash])

  return null
}

function useBootLoader() {
  const location = useLocation()

  useEffect(() => {
    let cancelled = false
    const loader = document.getElementById('boot-loader')
    if (loader) loader.classList.remove('is-hidden')

    const waitForImages = async () => {
      await new Promise((r) => setTimeout(r, 60))
      const images = Array.from(document.images)
      await Promise.all(
        images.map(async (img) => {
          if (img.complete && img.naturalWidth > 0) return
          if (typeof img.decode === 'function') {
            try {
              await img.decode()
              return
            } catch {
              // fall through
            }
          }
          await new Promise<void>((resolve) => {
            img.addEventListener('load', () => resolve(), { once: true })
            img.addEventListener('error', () => resolve(), { once: true })
          })
        }),
      )
    }

    const run = async () => {
      try {
        if (document.fonts?.ready) {
          await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))])
        }
        await Promise.race([waitForImages(), new Promise((r) => setTimeout(r, 8000))])
      } finally {
        if (!cancelled) document.getElementById('boot-loader')?.classList.add('is-hidden')
      }
    }

    void run()
    return () => {
      cancelled = true
    }
  }, [location.pathname])
}

export default function App() {
  const location = useLocation()
  useBootLoader()

  return (
    <I18nProvider>
      <div className="relative min-h-dvh">
      <Background />
      <ScrollManager />
      <Nav />

      <main>
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.32, ease: 'easeOut' }}
          >
            <Routes location={location}>
              <Route path="/" element={<HomePage />} />
              <Route path="/about" element={<AboutPage />} />
              <Route path="/services" element={<ServicesPage />} />
              <Route path="/business-apps" element={<BusinessAppsPage />} />
              <Route path="/business-apps/:slug" element={<ProductPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/partners" element={<PartnersPage />} />
              <Route path="/hardware" element={<HardwarePage />} />
              <Route path="/hardware/:category" element={<HardwarePage />} />
              <Route path="/portfolio" element={<PortfolioPage />} />
              <Route path="/payment" element={<PaymentPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </motion.div>
        </AnimatePresence>
      </main>

      <Footer />
      <WhatsAppFab />
      </div>
    </I18nProvider>
  )
}