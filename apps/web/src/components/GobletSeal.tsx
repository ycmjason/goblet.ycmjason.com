/** The blind-embossed circular Goblet seal pressed into the receipt. */
export const GobletSeal = ({ size = 64 }: { readonly size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="mx-auto block">
    <defs>
      <radialGradient id="seal-emboss" cx=".4" cy=".35" r=".75">
        <stop offset="0" stopColor="#f7f2e7" />
        <stop offset="1" stopColor="#dcd2bd" />
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="30" fill="url(#seal-emboss)" stroke="rgba(31,25,20,.16)" />
    <circle cx="32" cy="32" r="25.5" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="1" />
    <circle
      cx="32"
      cy="32"
      r="25"
      fill="none"
      stroke="rgba(31,25,20,.12)"
      strokeWidth=".8"
      strokeDasharray="1.5 2.2"
    />
    <path
      d="M21 18 h22 q-1.4 12.5 -8.6 16 v6 h5 v3 h-15 v-3 h5 v-6 q-7.2 -3.5 -8.4 -16 z"
      fill="rgba(31,25,20,.12)"
      stroke="rgba(255,255,255,.85)"
      strokeWidth="1"
    />
    <path
      d="M24 16 q3 -5 5 -1 q2 -6 4 -1 q3 -5 6 1"
      fill="none"
      stroke="rgba(31,25,20,.22)"
      strokeWidth="1"
    />
  </svg>
);
