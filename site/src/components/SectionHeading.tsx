type SectionHeadingProps = {
  label: string
  title: string
  desc?: string
  align?: 'center' | 'left'
}

export function SectionHeading({ label, title, desc, align = 'center' }: SectionHeadingProps) {
  const alignCls = align === 'center' ? 'text-center items-center' : 'text-left items-start'
  return (
    <div className={`flex flex-col gap-4 ${alignCls} mb-12 sm:mb-16`}>
      <span className="chip">{label}</span>
      <h2 className="text-gradient font-display text-4xl leading-[0.95] tracking-wide sm:text-5xl lg:text-6xl">
        {title}
      </h2>
      <div className={`h-px w-20 bg-gradient-to-r from-cyan-400/70 via-fuchsia-400/60 to-transparent ${align === 'center' ? '' : ''}`} />
      {desc && <p className={`max-w-2xl text-sm leading-relaxed text-slate-400 sm:text-[1.02rem] ${align === 'center' ? 'mx-auto' : ''}`}>{desc}</p>}
    </div>
  )
}