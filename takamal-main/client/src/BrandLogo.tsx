export const brandName = "Takamul SVP Booking & Support BD";
export const facebookUrl = "https://www.facebook.com/share/1JWsm8rVU9/";

export function BrandLogo({ variant = "light", layout = "stacked", className }: {
  variant?: "light" | "dark";
  layout?: "stacked" | "compact" | "icon";
  className?: string;
}) {
  const stacked = layout === "stacked";
  const navy = "#0c2b47";
  const green = "#006043";
  const gold = "#dbb13e";
  return (
    <svg role="img" aria-label={brandName} className={className}
      viewBox={stacked ? "0 0 430 343" : layout === "icon" ? "0 0 224 240" : "0 0 558 136"}>
      <g transform={stacked ? "translate(103 0)" : layout === "icon" ? undefined : "scale(.56)"}>
        <path fill="white" d="M0 33Q68 18 109 0Q162 22 218 34L215 130Q194 211 109 240Q-7 203 0 33Z"/>
        <path fill={navy} d="M109 3Q151 22 188 30L181 38Q146 28 109 13Q62 33 13 43Q6 186 109 227V237Q-3 199 4 36Q65 24 109 3Z"/>
        <path fill={green} d="M109 22L174 46L153 70A66 66 0 0 0 109 49V218Q18 181 21 51Q69 40 109 22Z"/>
        <g stroke={green} strokeWidth="5" fill="none">
          <path d="M109 49Q139 58 147 84M109 80Q140 80 151 72M109 175Q136 169 145 129M127 144L156 153M157 114H171"/>
        </g>
        <path fill={navy} d="M109 178Q177 174 176 104L197 70L201 78L191 89L196 103L212 107V130L197 133L190 148L200 159L188 177L172 171L159 182L163 196L144 204L135 192L122 195L119 202H109Z"/>
        <path fill={gold} d="M109 227Q151 212 173 180L182 184Q155 222 109 237ZM205 64L214 53L211 101L204 98Z"/>
        <g transform="rotate(-21 82 92)" stroke="white" strokeWidth="3" fill={navy}>
          <rect x="58" y="61" width="47" height="61" rx="5" transform="rotate(-9 80 90)"/>
          <rect x="58" y="65" width="52" height="62" rx="4"/>
          <g stroke="#e9cd75" strokeWidth="1.5" fill="none">
            <circle cx="84" cy="90" r="12"/><ellipse cx="84" cy="90" rx="6" ry="12"/>
            <path d="M72 90H96M84 78V102M74 83Q84 88 94 83M74 97Q84 92 94 97M73 109H95M77 114H91"/>
          </g>
        </g>
        <path fill={gold} stroke="white" strokeWidth="5" d="M50 125L74 107L101 133L204 18L223 33L102 180Z"/>
        <path fill="#f1cd60" d="M58 124L74 112L101 138L204 22L210 27L101 155Z"/>
      </g>
      {layout !== "icon" && (
        <g transform={stacked ? "translate(0 240)" : "translate(126 15)"}
          textAnchor="middle" fontFamily="Arial, sans-serif" fontWeight="900"
          fill={variant === "dark" ? "white" : navy}>
          <text x="215" y="57" fontSize="61" textLength="418" lengthAdjust="spacingAndGlyphs">Takamul SVP</text>
          <text x="215" y="93" fontSize="31" textLength="364" lengthAdjust="spacingAndGlyphs">Booking &amp; Support BD</text>
        </g>
      )}
    </svg>
  );
}
