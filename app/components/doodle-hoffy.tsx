import { useId, type Ref } from "react";

/**
 * Hoffy as drawn in the promos: crayon a little off the ink line, cut out of
 * white paper so the ink also shows on a dark picture. In layers, so the arms
 * and the face can move without the crayon being drawn again every frame.
 */

const INK = "#2a2238";
const PAPER = "#fff";
const WAFFLE = "M255,147C269,149 272,151 278,157C284,164 288,171 290,184C291,197 288,217 288,234C287,251 288,276 287,288C285,301 281,304 276,310C271,315 268,319 255,322C243,324 220,324 202,324C183,324 158,325 145,323C131,321 126,319 121,313C115,308 114,303 112,290C111,277 112,251 112,233C113,215 112,195 114,183C116,171 119,167 125,162C130,156 133,153 146,151C158,149 180,150 198,149C216,148 242,146 255,147Z";
const LINES = "M170,168Q172,239 168,312M230,168Q232,242 232,312M124,208Q200,206 276,210M124,270Q197,266 276,268";
const SYRUP = "M108,186C106,179 107,166 112,158C117,150 125,144 140,140C155,136 180,134 200,134C220,134 247,136 262,140C277,144 285,152 290,160C295,168 293,179 292,188C291,197 287,214 284,214C281,214 280,196 276,190C272,184 267,179 262,178C257,177 250,181 246,186C242,191 239,206 236,206C233,206 234,189 226,184C218,179 201,178 190,178C179,178 167,179 160,182C153,185 149,189 146,196C143,203 143,220 140,226C137,232 131,234 128,230C125,226 127,207 124,200C121,193 110,193 108,186Z";
const BUTTER = "M217,117C220,118 220,118 222,120C224,121 226,123 227,125C227,127 225,130 225,133C225,135 225,137 224,138C224,140 226,142 224,144C223,146 221,147 217,148C213,148 206,147 200,147C195,146 188,146 185,146C181,145 180,146 178,145C177,144 178,140 178,138C177,135 178,132 178,130C177,127 177,125 177,123C176,122 176,121 176,120C178,119 179,117 183,116C187,115 195,114 201,114C207,114 213,116 217,117Z";

/** The part of the drawing that touches things: everything, with the arm out. Even on both sides, so it can turn around. */
export const REACH = { left: 55, top: 100, width: 290, height: 292 } as const;
/** Where the reaching arm starts, how big its hand is, and how far it stretches (in the drawing's units). */
export const SHOULDER = { x: 286, y: 248 } as const;
export const HAND = 11;
/** The mouth of the popcorn bucket. */
export const BUCKET = { x: 104, y: 270 } as const;

const VIEW = `${REACH.left} ${REACH.top} ${REACH.width} ${REACH.height}`;
const KERNEL = "M-12 5C-19 1 -16 -9 -8 -8C-8 -17 5 -18 7 -10C15 -12 20 -3 14 3C17 11 7 16 2 10C-2 17 -13 14 -12 5Z";
const PILE = [[74, 272, 0], [92, 266, 70], [112, 267, 200], [132, 272, 130], [83, 256, 260], [103, 251, 20], [122, 257, 310]] as const;

/** One popped kernel, around 0,0. */
export function Kernel({ turn = 0 }: { turn?: number }) {
  return (
    <g transform={`rotate(${turn})`}>
      <path d={KERNEL} fill="#fff4cf" stroke={INK} strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M-5 -1Q-1 -6 4 -3M0 5Q5 6 7 1" fill="none" stroke="#eab54a" strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

const limb = (d: string) => (
  <>
    <path d={d} fill="none" stroke={PAPER} strokeWidth="19" strokeLinecap="round" />
    <path d={d} fill="none" stroke={INK} strokeWidth="8" strokeLinecap="round" />
  </>
);

export interface DoodleParts {
  arm: Ref<SVGGElement>;
  legs: Ref<SVGGElement>;
  eyes: Ref<SVGGElement>;
  bucket: Ref<SVGGElement>;
  pile: Ref<SVGGElement>;
}

/** `ouch`: he has just hit a corner. Without `parts` he stands still, arm up. */
export function DoodleHoffy({ parts, ouch = false }: { parts?: DoodleParts; ouch?: boolean }) {
  const crayon = `${useId().replace(/[^a-zA-Z0-9]/g, "")}-crayon`;
  return (
    <>
      <svg viewBox={VIEW} aria-hidden="true">
        <g ref={parts?.legs} className="doodle-legs">
          {limb("M168 318Q165 341 162 368")}
          {limb("M232 318Q234 341 238 368")}
          <g fill={INK} stroke={PAPER} strokeWidth="11" paintOrder="stroke">
            <ellipse cx="154" cy="374" rx="20" ry="11" /><ellipse cx="246" cy="374" rx="20" ry="11" />
          </g>
        </g>
        {/* Two lines and a hand; the loop bends them (film-loading.tsx). */}
        <g ref={parts?.arm}>
          {limb("M286 248Q330 215 322 160")}
          <circle cx="322" cy="156" r={HAND} fill={INK} stroke={PAPER} strokeWidth="11" paintOrder="stroke" />
        </g>
      </svg>
      <svg viewBox={VIEW} aria-hidden="true">
        <defs>
          <filter id={crayon} x="-5%" y="-5%" width="110%" height="110%">
            <feTurbulence type="fractalNoise" baseFrequency="0.75" numOctaves="2" seed="5" result="n" />
            <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.6 2.35" result="m" />
            <feComposite in="SourceGraphic" in2="m" operator="in" />
          </filter>
        </defs>
        <g fill={PAPER} stroke={PAPER} strokeWidth="19" strokeLinejoin="round">
          <path d={WAFFLE} /><path d={SYRUP} /><path d={BUTTER} transform="rotate(-7 200 130)" />
        </g>
        <path d={WAFFLE} fill="#f2a541" transform="translate(4 5)" filter={`url(#${crayon})`} />
        <path d={WAFFLE} fill="none" stroke={INK} strokeWidth="7" strokeLinejoin="round" />
        <path d={LINES} fill="none" stroke="#cf7d22" strokeWidth="7" strokeLinecap="round" opacity=".75" />
        <path d={SYRUP} fill="#7f5af0" transform="translate(5 3)" filter={`url(#${crayon})`} />
        <path d={SYRUP} fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" />
        <g transform="rotate(-7 200 130)">
          <path d={BUTTER} fill="#ffe27a" transform="translate(6 5)" filter={`url(#${crayon})`} />
          <path d={BUTTER} fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" />
        </g>
      </svg>
      <svg viewBox={VIEW} aria-hidden="true">
        <g fill="#ff8fa3" opacity=".7"><ellipse cx="150" cy="272" rx="14" ry="8" /><ellipse cx="250" cy="272" rx="14" ry="8" /></g>
        <g style={{ display: ouch ? "none" : undefined }}>
          <g ref={parts?.eyes}>
            <ellipse cx="166" cy="246" rx="10" ry="11.5" fill={INK} /><circle cx="169" cy="242" r="3.2" fill="#fff" />
            <ellipse cx="234" cy="246" rx="10" ry="11.5" fill={INK} /><circle cx="237" cy="242" r="3.2" fill="#fff" />
          </g>
          <path d="M180 274Q200 308 220 274Z" fill={INK} /><path d="M191 287Q200 295 209 287" fill="#ff6f8f" />
        </g>
        <g style={{ display: ouch ? undefined : "none" }}>
          <path d="M155 237L174 246L155 255M245 237L226 246L245 255" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <ellipse cx="200" cy="284" rx="13" ry="15" fill={INK} /><ellipse cx="200" cy="291" rx="7" ry="5" fill="#ff6f8f" />
        </g>
        <g ref={parts?.bucket}>
          <g ref={parts?.pile}>
            {PILE.map(([x, y, turn]) => <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}><Kernel turn={turn} /></g>)}
          </g>
          <path d="M61 276Q104 270 147 277L136 353Q104 357 73 352Z" fill="#fff" stroke={PAPER} strokeWidth="16" strokeLinejoin="round" />
          <path d="M64 279L80 278L87 351L75 351ZM97 277L113 277L111 353L98 353ZM130 278L144 279L134 351L123 352Z" fill="#e5484d" />
          <path d="M61 276Q104 270 147 277L136 353Q104 357 73 352Z" fill="none" stroke={INK} strokeWidth="6" strokeLinejoin="round" />
          {limb("M118 250Q166 272 146 312")}
          <circle cx="143" cy="315" r={HAND} fill={INK} stroke={PAPER} strokeWidth="8" paintOrder="stroke" />
        </g>
      </svg>
    </>
  );
}
