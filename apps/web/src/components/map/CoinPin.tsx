const RP = "M84.5 79 V57.5 H91 a6.7 6.7 0 0 1 0 13.4 H84.5 M91.5 70.9 L97.5 79 M104.5 65 V86.5 M104.5 71.8 a6.7 7 0 1 1 0 .1";

/**
 * What Petakeu is about, as one thing: a place on the map that holds money. A
 * pin with a coin in its head stands on a small pile of coins. Decoration only.
 */
export function CoinPin({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 230" className={className} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="cp-shadow">
          <stop offset="0" stopColor="#0a4650" stopOpacity=".5" />
          <stop offset=".55" stopColor="#0a4650" stopOpacity=".22" />
          <stop offset="1" stopColor="#0a4650" stopOpacity="0" />
        </radialGradient>
        {/* The pin: light from the upper left, its own green in the middle, a deep underside. */}
        <linearGradient id="cp-body" x1=".12" y1=".02" x2=".9" y2=".95">
          <stop offset="0" stopColor="#c9ffe6" />
          <stop offset=".28" stopColor="#3fd39b" />
          <stop offset=".62" stopColor="#0f9a72" />
          <stop offset="1" stopColor="#04503f" />
        </linearGradient>
        <radialGradient id="cp-bounce" cx=".78" cy=".72" r=".42">
          <stop offset="0" stopColor="#5cc3f0" stopOpacity=".75" />
          <stop offset="1" stopColor="#5cc3f0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="cp-gloss" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".95" />
          <stop offset="1" stopColor="#fff" stopOpacity=".08" />
        </linearGradient>
        <linearGradient id="cp-face" x1=".15" y1=".05" x2=".85" y2="1">
          <stop offset="0" stopColor="#fffbd0" />
          <stop offset=".45" stopColor="#ffd95a" />
          <stop offset="1" stopColor="#e79a1c" />
        </linearGradient>
        <linearGradient id="cp-rim" x1=".1" y1="0" x2=".9" y2="1">
          <stop offset="0" stopColor="#d98a14" />
          <stop offset="1" stopColor="#fff0a8" />
        </linearGradient>
        <linearGradient id="cp-edge" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#b96a0a" />
          <stop offset=".22" stopColor="#ffe48a" />
          <stop offset=".5" stopColor="#f0ad2c" />
          <stop offset="1" stopColor="#8d4c05" />
        </linearGradient>
      </defs>

      <ellipse className="pin-shade" cx="104" cy="209" rx="92" ry="19" fill="url(#cp-shadow)" />

      {/* Three coins, the lowest widest; each has an edge, a face and a ring pressed into it. */}
      {[{ y: 199, x: 100, r: 62 }, { y: 183, x: 105, r: 56 }, { y: 167, x: 97, r: 51 }].map(({ x, y, r }) => (
        <g key={y}>
          <path d={`M ${x - r} ${y - 9} v 11 a ${r} ${r * 0.3} 0 0 0 ${2 * r} 0 v -11 z`} fill="url(#cp-edge)" />
          <path d={`M ${x - r + 5} ${y + 4} a ${r} ${r * 0.3} 0 0 0 ${2 * r - 10} 0`} fill="none" stroke="#7a4204" strokeOpacity=".28" strokeWidth="2" />
          <ellipse cx={x} cy={y - 9} rx={r} ry={r * 0.3} fill="url(#cp-face)" />
          <ellipse cx={x} cy={y - 9} rx={r * 0.76} ry={r * 0.215} fill="none" stroke="url(#cp-rim)" strokeWidth="2.5" />
          <path d={`M ${x - r * 0.9} ${y - 13} a ${r} ${r * 0.3} 0 0 1 ${r * 0.95} -${r * 0.17}`} fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      ))}
      <ellipse cx="98" cy="158" rx="24" ry="6.5" fill="#7a4204" opacity=".38" />

      <g className="pin-body">
        <path d="M100 6 C62 6 34 34 34 71 C34 108 74 128 100 160 C126 128 166 108 166 71 C166 34 138 6 100 6 Z" fill="url(#cp-body)" />
        <path d="M100 6 C62 6 34 34 34 71 C34 108 74 128 100 160 C126 128 166 108 166 71 C166 34 138 6 100 6 Z" fill="url(#cp-bounce)" />
        {/* Its thickness shows below on the right, the light above on the left. */}
        <path d="M100 160 C126 128 166 108 166 71 C166 52 158.5 35 146 23 C155 36 158 50 157 64 C155 101 121 122 100 160 Z" fill="#033a2f" opacity=".42" />
        <path d="M43 78 C39 42 62 15 98 12" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="4.5" strokeLinecap="round" />
        <circle cx="100" cy="70" r="43" fill="#03463a" opacity=".5" />
        <circle cx="100" cy="68" r="41" fill="url(#cp-rim)" />
        <circle cx="100" cy="68" r="36" fill="url(#cp-face)" />
        <circle cx="100" cy="68" r="29.5" fill="none" stroke="#c97a10" strokeOpacity=".55" strokeWidth="2" />
        <circle cx="100" cy="69.2" r="29.5" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="1.4" />
        {/* Letters as shapes: as text, a search in the page would find an amount where there is none. */}
        <g fill="none" strokeWidth="5.6" strokeLinecap="round" strokeLinejoin="round">
          <path d={RP} stroke="#fff" strokeOpacity=".75" transform="translate(0 1.3)" />
          <path d={RP} stroke="#8a4d04" />
        </g>
        {/* One gloss over pin and coin, as if both were under the same glaze. */}
        <path d="M46 58 C50 32 73 17 100 17 C124 17 143 28 151 46 C131 39 112 40 93 47 C75 53 60 60 46 58 Z" fill="url(#cp-gloss)" opacity=".62" />
        <ellipse cx="66" cy="30" rx="11" ry="6" transform="rotate(-36 66 30)" fill="#fff" opacity=".92" />
      </g>
    </svg>
  );
}
