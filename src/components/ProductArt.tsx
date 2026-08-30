/**
 * Product line art.
 *
 * Drawn as inline SVG rather than shipped as images: there are no photographs
 * of these products because the shop is fictional, and a stock photo of
 * someone else's coffee would be a small lie in a project whose entire pitch
 * is that it does not pretend. Line art in the site's own two colours is
 * honest and weighs nothing.
 *
 * Everything uses `currentColor`, so the art follows the theme.
 */

const common = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Bag() {
  return (
    <>
      <path {...common} d="M38 42h44l-5 54H43z" />
      <path {...common} d="M38 42l6-12h32l6 12" />
      <path {...common} d="M46 30v-6h28v6" />
      <circle {...common} cx={60} cy={66} r={9} />
      <path {...common} d="M60 57v18" />
    </>
  );
}

function Papers() {
  return (
    <>
      <path {...common} d="M32 36h56L60 96z" />
      <path {...common} d="M38 44h44" />
      <path {...common} d="M44 54h32" />
      <path {...common} d="M50 64h20" />
    </>
  );
}

function Mug() {
  return (
    <>
      <path {...common} d="M34 40h44v38a10 10 0 01-10 10H44a10 10 0 01-10-10z" />
      <path {...common} d="M78 50h8a10 10 0 010 20h-8" />
      <path {...common} d="M46 28c0 6-4 6-4 12" />
      <path {...common} d="M60 26c0 6-4 6-4 12" />
    </>
  );
}

function Scale() {
  return (
    <>
      <rect {...common} x={26} y={44} width={68} height={40} rx={4} />
      <rect {...common} x={38} y={56} width={26} height={16} rx={2} />
      <circle {...common} cx={80} cy={64} r={6} />
      <path {...common} d="M34 44V36h52v8" />
    </>
  );
}

function Grinder() {
  return (
    <>
      <path {...common} d="M42 28h36l-8 24H50z" />
      <rect {...common} x={46} y={52} width={28} height={30} rx={3} />
      <path {...common} d="M38 82h44v10H38z" />
      <circle {...common} cx={60} cy={66} r={5} />
    </>
  );
}

function Card() {
  return (
    <>
      <rect {...common} x={26} y={42} width={68} height={42} rx={4} />
      <path {...common} d="M60 42v42" />
      <path {...common} d="M26 58h68" />
      <path {...common} d="M60 42c-8-10-18-4-12 4 4 5 12 4 12 4s8 1 12-4c6-8-4-14-12-4z" />
    </>
  );
}

function Press() {
  return (
    <>
      <path {...common} d="M40 40h40v48a8 8 0 01-8 8H48a8 8 0 01-8-8z" />
      <path {...common} d="M36 34h48" />
      <path {...common} d="M60 34V22" />
      <circle {...common} cx={60} cy={18} r={4} />
      <path {...common} d="M44 60h32" />
      <path {...common} d="M80 48h8a8 8 0 010 16h-8" />
    </>
  );
}

function Kettle() {
  return (
    <>
      <path {...common} d="M40 52h34v30a8 8 0 01-8 8H48a8 8 0 01-8-8z" />
      <path {...common} d="M74 58c8-14 12-20 12-26" />
      <path {...common} d="M44 52c0-8 6-12 13-12s13 4 13 12" />
      <path {...common} d="M52 40v-6h12v6" />
    </>
  );
}

function Machine() {
  return (
    <>
      <rect {...common} x={28} y={30} width={64} height={56} rx={4} />
      <path {...common} d="M28 62h64" />
      <circle {...common} cx={44} cy={46} r={6} />
      <path {...common} d="M64 42h16" />
      <path {...common} d="M52 70h16v10H52z" />
      <path {...common} d="M60 62v8" />
    </>
  );
}

function Canister() {
  return (
    <>
      <rect {...common} x={40} y={40} width={40} height={50} rx={4} />
      <path {...common} d="M36 40h48" />
      <path {...common} d="M46 32h28v8H46z" />
      <path {...common} d="M50 62h20" />
    </>
  );
}

/**
 * Which drawing a product gets.
 *
 * Keyed by id where a product has its own, then by keyword, then by category.
 * The keyword tier exists so adding a product to the catalog does not silently
 * render the wrong picture — a new "Cold Brew Bags" gets the bag, not whatever
 * the first entry in this file happens to be.
 */
const BY_KEYWORD: [RegExp, () => React.ReactElement][] = [
  // Order matters, and this line is why: "espresso" contains "press", so a
  // /press/ rule placed first drew a cafetière for the espresso machine.
  // Machines are matched before presses, and \bpress uses a word boundary.
  [/machine|espresso/, Machine],
  [/\bpress/, Press],
  [/kettle/, Kettle],
  [/canister|storage/, Canister],
  [/tumbler|dabara|carafe|mug/, Mug],
  [/paper|filter|cold brew|chicory/, Papers],
  [/scale|descal|tablet|sachet/, Scale],
  [/grinder/, Grinder],
  [/gift|card/, Card],
  [/bean|coffee|decaf|malabar|blend/, Bag],
];

const ART: Record<string, () => React.ReactElement> = {
  sku_beans_ethiopia_250: Bag,
  sku_beans_coorg_500: Bag,
  sku_filter_papers_100: Papers,
  sku_mug_stoneware: Mug,
  sku_scale_basic: Scale,
  sku_grinder_pro: Grinder,
  sku_gift_card_5000: Card,
};

export function ProductArt({
  productId,
  title,
  size = 120,
}: {
  productId: string;
  /** Used to pick a drawing when the id has no explicit entry. */
  title?: string;
  size?: number;
}) {
  const haystack = `${productId} ${title ?? ""}`.toLowerCase();
  const Draw =
    ART[productId] ?? BY_KEYWORD.find(([re]) => re.test(haystack))?.[1] ?? Bag;
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      role="img"
      aria-hidden="true"
      style={{ color: "var(--color-ink)", opacity: 0.82 }}
    >
      <Draw />
    </svg>
  );
}
