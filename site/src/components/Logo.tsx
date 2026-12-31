type LogoProps = {
  size?: number
  wordmark?: boolean
  className?: string
}

export function Logo({ size = 72, wordmark = true, className }: LogoProps) {
  return (
    <div
      className={`flex items-center ${wordmark ? 'gap-3' : 'justify-center'} ${className ?? ''}`}
      style={{ height: `${size}px` }}
    >
      <img
        src="/images/preyone-logo-white-name.png"
        alt="Preyone"
        width={1200}
        height={372}
        className="shrink-0 object-contain"
        style={{ height: `${size}px`, width: 'auto' }}
        loading="eager"
        decoding="async"
      />
    </div>
  )
}