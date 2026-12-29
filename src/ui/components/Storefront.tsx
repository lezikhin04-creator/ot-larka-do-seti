import type { Store } from '@/domain/types';

interface StorefrontProps extends Pick<Store, 'name' | 'format'> {
  stocked: boolean;
}

function Tree({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <ellipse cy="2" rx="38" ry="6" stroke="none" fill="#cca77b" />
      <path d="M-6 0V-96H6V0Z" fill="#9e5e3b" />
      <path
        d="M0-53C-55-44-59-95-38-110Q-36-147-16-150Q5-196 30-144Q53-132 46-105C75-75 39-39 0-53Z"
        fill="#6fa65c"
      />
      <path
        d="M-41-76Q-52-93-32-109Q-30-141-13-144Q1-173 16-152Q-4-124-4-102Q-18-77-41-76"
        fill="#aecf6b"
        stroke="none"
      />
      <path d="M0-29V-119M0-68L24-92M0-84L-20-103" fill="none" />
    </g>
  );
}

/** Общая иллюстрация для обложки и игровой сцены. */
export function Storefront({ name, format, stocked }: StorefrontProps) {
  const stall = format === 'stall';
  const network = format === 'network';
  const accent = stall ? '#ef643c' : network ? '#4368a2' : '#25856b';
  return (
    <svg
      className="storefront"
      aria-hidden="true"
      viewBox="0 0 560 370"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g stroke="#252319" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="448" cy="65" r="43" fill="#ffca46" />
        <path
          d="M21 87Q20 67 42 65C47 32 92 37 98 67Q122 63 126 87Z M396 98Q398 84 415 84Q431 56 455 80Q479 76 482 98Z"
          fill="#fffdf4"
          strokeWidth="2"
        />
        <path d="M146 45q7-4 13 5q4-10 13-9M181 30q6-3 10 4q3-7 11-7" fill="none" />
        <g fill="#aacdc4" stroke="none">
          {[84, 123, 91, 142, 72, 106, 161, 103, 121, 88].map((height, i) => (
            <g key={i} transform={`translate(${i * 57} ${277 - height})`}>
              <rect width="53" height={height} />
              <path
                fill="#d6e8d8"
                d="M10 12h12v15H10zm22 0h12v15H32zM10 38h12v15H10zm22 0h12v15H32z"
              />
            </g>
          ))}
        </g>
        <path d="M0 257Q140 228 280 261T560 249V370H0" fill="#b9d476" stroke="none" />
        <path d="M0 288H560V370H0" fill="#f5d69c" stroke="none" />
        <path d="M0 296H560M27 353h73m41-16h37m179 19h61m-140-17h23m193-13h48" stroke="#d3ab73" />
        <Tree x={58} y={301} scale={0.9} />
        <Tree x={500} y={294} scale={1.12} />
        <ellipse fill="#d3ab73" stroke="none" cx="280" cy="316" rx="200" ry="16" />
        <g transform={stall ? 'translate(0 8)' : 'translate(-36 -23) scale(1.13)'}>
          <rect x="132" y="122" width="302" height="186" rx="6" fill="#df9048" />
          <rect x="120" y="129" width="303" height="179" rx="5" fill="#ffcc64" />
          <path d="M122 183H421V203L122 187" fill="#eba453" stroke="none" />
          <rect x="113" y="300" width="318" height="12" rx="4" fill="#905036" />
          <rect x="137" y="169" width={stall ? 208 : 183} height="91" rx="4" fill="#3c6359" />
          <path d="M146 209H311M146 238H311" stroke="#1f3d2b" strokeWidth="5" />
          {stocked &&
            [0, 1, 2, 3, 4].map((i) => (
              <g key={i} transform={`translate(${150 + 18 * i} 0)`} strokeWidth="2">
                <path
                  d="M0 207V193L3 190V185H10V190L13 194V207Z"
                  fill={i % 2 ? '#fff3ca' : '#66c9db'}
                />
                <rect y="218" width="13" height="18" rx="2" fill={i % 2 ? '#f5bb4b' : '#f4774d'} />
              </g>
            ))}
          {stall ? (
            <g>
              <rect x="358" y="199" width="48" height="66" rx="4" fill="#fff5d7" />
              <path d="M367 211H397M367 243H397M367 253H390" />
              <circle cx="382" cy="226" r="8" fill={accent} />
            </g>
          ) : (
            <g>
              <rect x="331" y="188" width="77" height="111" fill="#eaf6ec" />
              <rect x="338" y="197" width="63" height="94" fill="#94cedd" />
              <path d="M351 247v13m18-62v92M385 214l10-10m-16 29 16-16" strokeWidth="4" />
            </g>
          )}
          <path d="M239 258q1-29 35-30q34 1 37 30" fill="#fff8ea" />
          <circle cx="275" cy="212" r="23" fill="#ffbb88" />
          <path
            d="M252 213Q242 182 273 181Q301 181 298 211L287 196Q273 204 252 203Z"
            fill="#482d2a"
          />
          <path d="M265 211v3m18-3v3m-13 7q5 5 10 0" fill="none" />
          <path d="M257 233v23h34v-23m-33 10h33" fill={accent} />
          <rect x="128" y="254" width={stall ? 225 : 198} height="12" rx="4" fill="#fff0c0" />
          <path d="M156 255v-19h50l9 19Z" fill="#86ad9d" />
          <rect x="164" y="225" width="33" height="14" rx="3" fill="#f7f1ce" />
          <path d="M175 232h11" />
          <rect x="186" y="274" width="90" height="20" rx="4" fill="#fff8ed" />
          <text
            x="231"
            y="288"
            textAnchor="middle"
            fontWeight="900"
            fontSize="12"
            fill="#1f3d2b"
            stroke="none"
          >
            ОТКРЫТО
          </text>
          <g className="shop-sign">
            <path d="M178 121V94M365 121V94" strokeWidth="9" />
            <rect x="146" y="68" width="257" height="50" rx="11" fill="#263c30" />
            <rect x="142" y="64" width="257" height="50" rx="11" fill="#fff5ce" />
            <circle cx="154" cy="89" r="4" fill={accent} />
            <circle cx="387" cy="89" r="4" fill={accent} />
            <text
              x="271"
              y="96"
              textAnchor="middle"
              fontFamily="var(--font-display)"
              fontSize={name.length >= 19 ? 12 : name.length >= 15 ? 14 : 19}
              fontWeight="800"
              stroke="none"
              fill="#243729"
            >
              {name}
            </text>
          </g>
          {network && <path d="M373 64V26l52 13-52 15" fill={accent} />}
          {Array.from({ length: 9 }, (_, i) => (
            <path
              key={i}
              d={`M${118 + 34 * i} 123h34L${100 + 38 * (i + 1)} 164v6a19 16 0 0 1-38 0v-6Z`}
              fill={i % 2 ? '#fff8e5' : accent}
            />
          ))}
          <path d="M101 164h340" strokeWidth="2" />
        </g>
        <g transform="translate(75 277)">
          {stocked &&
            [0, 1, 2, 3, 4, 5].map((i) => (
              <circle
                key={i}
                cx={10 + (i % 3) * 23 + (i > 2 ? 6 : 0)}
                cy={i > 2 ? 8 : -1}
                r="12"
                fill={i % 2 ? '#ef643c' : '#afca45'}
              />
            ))}
          <path d="M-6 8H79L74 47H-2Z" fill="#bd7847" />
          <path d="M-4 20H77M-3 34H75" />
          <path d="M6 9V45M65 9V45" stroke="#f8c37d" strokeWidth="6" />
        </g>
        <path d="M465 324q34 5 28-20q-8-11-11 4q2 11-22 7" fill="#f59c42" />
        <path d="M440 325q-6-28 12-34q24-3 20 34Z" fill="#ffb34f" />
        <path d="M431 277l1-16 13 10h13l12-10v20q3 19-19 19q-23 0-20-23Z" fill="#ffb34f" />
        <path
          d="M441 282v2m19-2v2m-12 3 3 2 3-2M450 271v4m6-4v4m-12-4v4m6 41v8m10-8v8"
          fill="none"
          strokeWidth="2.5"
        />
      </g>
    </svg>
  );
}
