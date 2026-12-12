import { useId } from 'react';

/**
 * Genre-native house illustrations (carbon/cyan control-room palette).
 * Flat premium scenes used as photographic-style backgrounds on the landing
 * and catalogue pages: a luxury smart home at dusk, and a smart living room.
 */
export function HouseArt({ variant, className }: { variant: 'exterior' | 'interior'; className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const g = (name: string) => `${name}-${uid}`;

  if (variant === 'interior') {
    return (
      <svg className={className} viewBox="0 0 800 500" role="img" aria-label="Smart living room with automated curtains and ambient lighting" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id={g('wall')} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0b1723" />
            <stop offset="1" stopColor="#071018" />
          </linearGradient>
          <linearGradient id={g('dusk')} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0a2e3d" />
            <stop offset="0.7" stopColor="#14424f" />
            <stop offset="1" stopColor="#8a5a17" />
          </linearGradient>
          <radialGradient id={g('bulb')} cx="0.5" cy="0.5" r="0.5">
            <stop offset="0" stopColor="#ffd58a" stopOpacity="0.95" />
            <stop offset="0.45" stopColor="#ffb020" stopOpacity="0.55" />
            <stop offset="1" stopColor="#ffb020" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="800" height="500" fill={`url(#${g('wall')})`} />
        {/* window + dusk skyline */}
        <rect x="90" y="70" width="330" height="270" rx="10" fill={`url(#${g('dusk')})`} stroke="#22d3ee" strokeOpacity="0.35" strokeWidth="2" />
        <path d="M110 340 V250 h36 v90 M160 340 V210 h30 v130 M300 340 V240 h40 v100 M352 340 V280 h34 v60" fill="#04141c" opacity="0.85" />
        <path d="M250 70 V340 M90 205 H420" stroke="#22d3ee" strokeOpacity="0.25" strokeWidth="2" />
        {[130, 185, 225, 315, 370].map((x, i) => (
          <rect key={x} x={x} y={220 + (i % 3) * 26} width="10" height="12" fill="#ffb020" opacity="0.85" />
        ))}
        {/* curtain rail + panels */}
        <rect x="70" y="58" width="380" height="6" rx="3" fill="#1d3a4a" />
        <path d="M82 64 q14 130 4 276 h52 q-10 -140 2 -276 Z" fill="#12303f" />
        <path d="M394 64 q-14 130 -4 276 h-52 q10 -140 -2 -276 Z" fill="#12303f" />
        <path d="M104 80 V320 M118 80 V320 M368 80 V320 M382 80 V320" stroke="#22d3ee" strokeOpacity="0.14" strokeWidth="5" />
        {/* pendant lights */}
        {[500, 560, 620].map((x) => (
          <g key={x}>
            <line x1={x} y1="0" x2={x} y2="86" stroke="#2b4b5e" strokeWidth="3" />
            <circle cx={x} cy="104" r="42" fill={`url(#${g('bulb')})`} />
            <circle cx={x} cy="104" r="9" fill="#ffd58a" />
          </g>
        ))}
        {/* smart wall panel */}
        <g>
          <rect x="652" y="120" width="104" height="140" rx="12" fill="#0a111c" stroke="#22d3ee" strokeOpacity="0.55" strokeWidth="2" />
          <circle cx="704" cy="148" r="10" fill="none" stroke="#22d3ee" strokeWidth="2.5" />
          <path d="M704 138 v10 l7 5" stroke="#22d3ee" strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <rect x="668" y="174" width="72" height="8" rx="4" fill="#22d3ee" opacity="0.85" />
          <rect x="668" y="194" width="52" height="8" rx="4" fill="#2ee6a8" opacity="0.8" />
          <rect x="668" y="214" width="62" height="8" rx="4" fill="#ffb020" opacity="0.85" />
          <circle cx="674" cy="240" r="4" fill="#2ee6a8" />
          <rect x="684" y="237" width="44" height="6" rx="3" fill="#3d5a6b" />
        </g>
        {/* floor + rug */}
        <rect x="0" y="392" width="800" height="108" fill="#050b10" />
        <ellipse cx="400" cy="448" rx="300" ry="34" fill="none" stroke="#22d3ee" strokeOpacity="0.22" strokeWidth="2" />
        <ellipse cx="400" cy="448" rx="210" ry="22" fill="none" stroke="#22d3ee" strokeOpacity="0.12" strokeWidth="2" />
        {/* sofa */}
        <g>
          <rect x="170" y="318" width="380" height="88" rx="22" fill="#10222f" stroke="#22d3ee" strokeOpacity="0.18" strokeWidth="2" />
          <rect x="170" y="356" width="380" height="62" rx="20" fill="#0c1a26" />
          <path d="M268 318 V418 M458 318 V418" stroke="#1d3a4a" strokeWidth="4" />
          <rect x="196" y="352" width="46" height="34" rx="10" fill="#ffb020" opacity="0.9" transform="rotate(-8 219 369)" />
          <rect x="482" y="352" width="40" height="30" rx="10" fill="#22d3ee" opacity="0.55" transform="rotate(7 502 367)" />
          <path d="M210 418 v16 M510 418 v16" stroke="#1d3a4a" strokeWidth="6" strokeLinecap="round" />
        </g>
        {/* plant */}
        <g>
          <path d="M640 392 q-6 -52 -34 -72 M640 392 q2 -60 26 -86 M640 392 q-22 -44 -52 -52 M640 392 q22 -40 48 -46" stroke="#2ee6a8" strokeOpacity="0.7" strokeWidth="5" fill="none" strokeLinecap="round" />
          <path d="M612 392 h56 l-8 44 h-40 Z" fill="#16424f" />
        </g>
      </svg>
    );
  }

  return (
    <svg className={className} viewBox="0 0 800 500" role="img" aria-label="Luxury smart home glowing at dusk" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id={g('sky')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#040b14" />
          <stop offset="0.5" stopColor="#08222e" />
          <stop offset="0.8" stopColor="#0d3d4a" />
          <stop offset="1" stopColor="#4a3410" />
        </linearGradient>
        <linearGradient id={g('win')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffc65e" />
          <stop offset="1" stopColor="#ff9a2e" />
        </linearGradient>
        <linearGradient id={g('lawn')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#07231d" />
          <stop offset="1" stopColor="#030f0c" />
        </linearGradient>
        <radialGradient id={g('glow')} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#22d3ee" stopOpacity="0.5" />
          <stop offset="1" stopColor="#22d3ee" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="800" height="500" fill={`url(#${g('sky')})`} />
      {[[60, 48], [130, 90], [210, 36], [330, 64], [430, 30], [520, 80], [610, 44], [700, 96], [760, 40], [280, 110], [560, 120], [90, 150], [740, 160]].map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={i % 3 === 0 ? 2.2 : 1.4} fill="#dff6ff" opacity={0.35 + (i % 4) * 0.15} />
      ))}
      <circle cx="688" cy="78" r="34" fill="#bfefff" opacity="0.14" />
      <circle cx="688" cy="78" r="20" fill="#dff6ff" opacity="0.85" />
      {/* control network motif */}
      <g stroke="#22d3ee" strokeOpacity="0.4" strokeWidth="1.6">
        <path d="M400 118 L300 210 M400 118 L400 200 M400 118 L510 215" fill="none" strokeDasharray="3 5" />
      </g>
      <circle cx="400" cy="118" r="7" fill="#22d3ee" />
      <circle cx="400" cy="118" r="16" fill="none" stroke="#22d3ee" strokeOpacity="0.5" strokeWidth="2" />
      <path d="M382 96 a26 26 0 0 1 36 0 M374 86 a40 40 0 0 1 52 0" fill="none" stroke="#22d3ee" strokeOpacity="0.65" strokeWidth="2.5" strokeLinecap="round" />
      {/* lawn + pool */}
      <rect x="0" y="392" width="800" height="108" fill={`url(#${g('lawn')})`} />
      <rect x="566" y="418" width="200" height="52" rx="24" fill="#0b3d4a" stroke="#22d3ee" strokeOpacity="0.4" strokeWidth="2" />
      <path d="M590 444 h150 M610 458 h110 M630 432 h60" stroke="#67e8f9" strokeOpacity="0.5" strokeWidth="3" strokeLinecap="round" />
      {/* house upper block */}
      <rect x="232" y="152" width="224" height="66" fill="#0d1c29" stroke="#22d3ee" strokeOpacity="0.3" strokeWidth="2" />
      <rect x="216" y="140" width="256" height="14" rx="4" fill="#173344" />
      <rect x="252" y="168" width="58" height="38" fill={`url(#${g('win')})`} opacity="0.92" />
      <rect x="326" y="168" width="58" height="38" fill="#67e8f9" opacity="0.75" />
      <rect x="400" y="168" width="40" height="38" fill={`url(#${g('win')})`} opacity="0.6" />
      {/* main block */}
      <rect x="170" y="216" width="352" height="182" fill="#0b1826" stroke="#22d3ee" strokeOpacity="0.35" strokeWidth="2" />
      <rect x="152" y="202" width="388" height="16" rx="5" fill="#173344" />
      <rect x="190" y="240" width="120" height="104" fill={`url(#${g('win')})`} opacity="0.95" />
      <path d="M250 240 V344 M190 292 H310" stroke="#0b1826" strokeWidth="5" />
      <rect x="330" y="240" width="74" height="104" fill="#67e8f9" opacity="0.65" />
      <path d="M367 240 V344" stroke="#0b1826" strokeWidth="5" />
      {/* door + porch */}
      <rect x="424" y="258" width="58" height="140" rx="4" fill="#08131e" stroke="#22d3ee" strokeOpacity="0.4" strokeWidth="2" />
      <circle cx="470" cy="330" r="4" fill="#22d3ee" />
      <circle cx="453" cy="246" r="26" fill={`url(#${g('glow')})`} />
      <circle cx="453" cy="246" r="6" fill="#ffb020" />
      {/* garage */}
      <rect x="540" y="256" width="176" height="142" fill="#0d1c29" stroke="#22d3ee" strokeOpacity="0.3" strokeWidth="2" />
      <rect x="526" y="244" width="204" height="14" rx="4" fill="#173344" />
      <path d="M560 286 H696 M560 312 H696 M560 338 H696 M560 364 H696" stroke="#22d3ee" strokeOpacity="0.35" strokeWidth="3" />
      <rect x="556" y="268" width="34" height="22" fill={`url(#${g('win')})`} opacity="0.85" />
      {/* pathway lights */}
      {[352, 374, 398, 424].map((y, i) => (
        <g key={y}>
          <circle cx={428 - i * 6} cy={y} r="10" fill={`url(#${g('glow')})`} />
          <circle cx={428 - i * 6} cy={y} r="3.4" fill="#22d3ee" />
          <circle cx={512 - i * 6} cy={y} r="10" fill={`url(#${g('glow')})`} />
          <circle cx={512 - i * 6} cy={y} r="3.4" fill="#22d3ee" />
        </g>
      ))}
      <path d="M430 356 L424 500 H516 L510 356 Z" fill="#0a141f" opacity="0.85" />
      {/* hedges + tree */}
      <rect x="150" y="372" width="90" height="26" rx="13" fill="#0a2b21" />
      <rect x="520" y="372" width="70" height="26" rx="13" fill="#0a2b21" />
      <g>
        <path d="M96 398 q6 -70 -4 -104" stroke="#123043" strokeWidth="10" fill="none" strokeLinecap="round" />
        <circle cx="92" cy="268" r="46" fill="#0a2b21" />
        <circle cx="128" cy="290" r="34" fill="#0c3326" />
        <circle cx="62" cy="296" r="28" fill="#08231b" />
      </g>
    </svg>
  );
}
