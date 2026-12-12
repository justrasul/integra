import { getTranslations } from 'next-intl/server';
import { isolate } from '@/modules/i18n';
import { type CoBrand, coBrandForDisplay, coBrandLogoUrl, type LogoVariant } from '@/platform/cobrand';

// "Powered by <parent brand logo>": the quiet co-brand lockup (docs/OWNER_DECISIONS.md, 2026-12-12).
// Renders nothing unless a co-brand pack is configured (TEMA_COBRAND_DIR) and loaded. The brand
// name is the logo's alt text; without a logo for the surface the lockup falls back to the text
// "Powered by <name>". Width and height are set from the file's intrinsic size, so the header never
// shifts.

export type CoBrandTone = 'dark' | 'light';
export type CoBrandSize = 'md' | 'sm';
/** Hide the lockup below a breakpoint where the surface has no room for it. */
export type CoBrandShowFrom = 'always' | 'xl';

const DISPLAY: Record<CoBrandShowFrom, string> = { always: 'flex', xl: 'hidden xl:flex' };

const LOGO_HEIGHT: Record<CoBrandSize, number> = { md: 22, sm: 18 };
const LOGO_MAX_WIDTH: Record<CoBrandSize, number> = { md: 140, sm: 112 };

/** Logo box in CSS pixels: the size's height, narrowed for unusually wide logos. */
export function logoBox(
  intrinsic: { width: number; height: number },
  size: CoBrandSize,
): { width: number; height: number } {
  const ratio = intrinsic.width / intrinsic.height;
  const height = LOGO_HEIGHT[size];
  const width = Math.round(height * ratio);
  if (width <= LOGO_MAX_WIDTH[size]) return { width, height };
  return { width: LOGO_MAX_WIDTH[size], height: Math.max(1, Math.round(LOGO_MAX_WIDTH[size] / ratio)) };
}

export function CoBrandLockupView({
  brand,
  tone,
  size = 'md',
  showFrom = 'always',
  poweredBy,
  poweredByName,
  className = '',
}: {
  brand: CoBrand;
  tone: CoBrandTone;
  size?: CoBrandSize;
  showFrom?: CoBrandShowFrom;
  /** "Powered by", shown before the logo. */
  poweredBy: string;
  /** "Powered by <name>", the text form when the surface has no logo. */
  poweredByName: string;
  className?: string;
}) {
  const variant: LogoVariant = tone === 'dark' ? 'on-dark' : 'on-light';
  const logo = brand.logos[variant];
  const textTone = tone === 'dark' ? 'text-on-ink-muted' : 'text-muted';
  return (
    <p
      data-testid="cobrand-lockup"
      className={`${DISPLAY[showFrom]} items-center gap-1.5 text-xs leading-4 whitespace-nowrap ${textTone} ${className}`}
    >
      {logo ? (
        <>
          <span>{poweredBy}</span>
          {/* biome-ignore lint/performance/noImgElement: a small static logo; images are unoptimised (next.config.ts) */}
          <img
            src={coBrandLogoUrl(variant, logo)}
            alt={brand.name}
            {...logoBox(logo, size)}
            decoding="async"
            className="block max-w-none"
          />
        </>
      ) : (
        <span>{poweredByName}</span>
      )}
    </p>
  );
}

/** The lockup for a surface, or nothing when no co-brand is configured. */
export async function CoBrandLockup({
  tone,
  size,
  showFrom,
  className,
}: {
  tone: CoBrandTone;
  size?: CoBrandSize;
  showFrom?: CoBrandShowFrom;
  className?: string;
}) {
  const brand = coBrandForDisplay();
  if (!brand) return null;
  const t = await getTranslations('common.coBrand');
  return (
    <CoBrandLockupView
      brand={brand}
      tone={tone}
      size={size}
      showFrom={showFrom}
      poweredBy={t('poweredBy')}
      poweredByName={t('poweredByName', { name: isolate(brand.name) })}
      className={className}
    />
  );
}
