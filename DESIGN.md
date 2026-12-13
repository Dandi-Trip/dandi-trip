# Dandi Trip Design System

Dandi Trip is a Korean and English lodging booking demo for Busan. Every screen is bilingual through `useLanguage().text(ko, en)`, and Korean is the default.

## Screens

| Screen | Layout | Code |
| --- | --- | --- |
| Home | A 21:9 photo carousel (3:2 below 640px) with four slides. It autoplays every 5 seconds and supports drag, swipe, and a pause button, and it stays paused for reduced-motion users. A search bar overlaps the bottom edge, followed by region and stay-type sections. The page title is a visually hidden `h1`. | `src/features/stay-home.tsx`, `src/features/home-hero-carousel.tsx` |
| Busan stays | A short waterfront banner over a two-column layout. A filter panel with a calendar sits on the left and result rows on the right. Each row shows a photo gallery, details, the nightly price, and a strip of bookable dates. | `src/features/stay-explorer.tsx` |
| Stay detail | The title and rating sit above a section tab bar. The photo gallery and stay information table sit beside a sticky booking card with a calendar, guest count, the Book button, and the price table. | `src/features/stay-detail.tsx`, `src/features/stay-calendar.tsx` |
| Confirm and pay | A full-screen dialog modeled on mainstream booking checkouts. It shows trip details, the payment method (browser wallet or Solana Pay QR), and notes on the left, and a sticky summary card on the right. After payment starts, the left column becomes a four-step progress list and then a receipt. | `src/features/checkout/` |
| My bookings | A dialog listing bookings saved in this browser. It opens a receipt for confirmed bookings and resumes payment for pending ones with the same components as checkout. | `src/features/checkout/bookings.tsx` |
| Faucet | A dialog with a Solana Pay claim QR and a pasted wallet address option. Both dispense demo USDC and a small Devnet SOL balance. | `src/features/devnet-faucet.tsx` |

## Color and themes

The default `ocean` theme (하늘빛, Ice Blue) uses a blue primary `#174f9c` on cool white surfaces. The theme menu also offers `cobalt` (파도, Cobalt Blue) and `navy` (네이비, Deep Navy). Browser storage remembers the choice.

Add a theme in `src/features/stay-theme.tsx`. Override the CSS variables under `:root[data-theme="…"]` in `src/app/globals.css`, and add its swatch next to the existing ones.

| Variables | Use |
| --- | --- |
| `--primary`, `--primary-foreground` | Primary actions, selected states, progress marks |
| `--secondary`, `--secondary-foreground` | Selected filters, amenity chips, info notes |
| `--background`, `--foreground`, `--card` | Page, dialog, and card surfaces and base text |
| `--muted`, `--muted-foreground` | Supporting information |
| `--border`, `--ring` | Field borders and keyboard focus |
| `--brand-yellow` (`bg-highlight`) | The single main call to action on a screen, such as Book or Confirm and pay |
| `--brand-sky` | Header top rule and decorative accents |
| `--brand-ink` | The wordmark in the header |
| `--overlay` | Controls laid over photos |

In components, use semantic Tailwind utilities such as `bg-primary text-primary-foreground` or `bg-highlight`. Don't write hex colors. The only literal colors outside the theme blocks are white text on photo overlays and the theme swatches.

## Type

SUIT is the only typeface for Korean and English, served from `public/fonts/suit-ui.woff2`. Headings use weight 700. Prices and counters use tabular numbers.

## Shape and spacing

- **Square corners** are the default for cards, thumbnails, buttons, fields, panels, and dialogs. Sections are separated by thin borders, and the selected tab uses a filled surface.
- **Round shapes** are reserved for state markers: progress step marks, radio dots, the booking confirmation check, and the footer app banner (0.75rem).
- Page content uses the `.wrap` container (`min(100% - 3rem, 75rem)`).

## Motion

The booking flow uses short CSS animations: button press, step pulse, confirmation check, and confetti. All of them are defined in `globals.css` (`booking-*`). The `prefers-reduced-motion` rule turns off transitions, animations, and smooth scrolling.

## Breakpoints

| Width | What changes |
| --- | --- |
| 920px | Directory columns and the listing booking strip stack |
| 720–840px | The header tightens between tablet and desktop |
| 719px | Mobile layout: the header wraps, stay detail columns stack, and the hero narrows |
| 639px | Compact header and wordmark, and the hero switches to 3:2 |
| 500px | The header wallet button shows only its icon |
| 479px | Listing rows and thumbnails stack |
| 370px | The smallest phones |

Reuse one of these widths before adding a new breakpoint.

## Components and assets

- **UI primitives:** shadcn-style primitives live in `src/components/ui`. Dialogs and the theme menu use Radix, and icons use Lucide.
- **Accessibility:** keep form labels visible, preserve keyboard focus, and announce asynchronous payment updates with `aria-live`.
- **Stay images:** the WebP files in `public/stays/` are AI-generated illustrations of Busan and the three fictional sample stays. The hero carousel's slides 2–4 are room photos widened to 21:9 with Higgsfield outpainting and are currently served from the Higgsfield CDN. Move them into `public/stays/` before production use.
- **Footer banner:** the app banner artwork has Korean and English versions (`app-banner-ko.webp`, `app-banner-en.webp`).
