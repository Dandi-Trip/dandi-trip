# Dandi Trip Design System

Dandi Trip is a Korean and English lodging reservation demo for a Busan hackathon. The home page centers a search form over a Busan waterfront photo and links to Busan neighborhoods and property categories. The directory uses a short waterfront banner and a responsive two-column layout. Desktop shows a left filter panel with a calendar, with searchable results on the right. Each result uses a rule-separated row with a small photo gallery, details, price and a strip of bookable dates. Detail pages group the title and rating above a section navigation bar, with photos and a lodging information table beside the booking calendar. On smaller screens, compact filters and the results stack vertically.

## Color and themes

The default `ocean` theme pairs a deep teal primary with warm white surfaces. The theme menu also offers `sunset` and `forest`. Browser storage remembers the choice.

Add a theme in `src/features/stay-theme.tsx` and override CSS variables in `src/app/globals.css` under `:root[data-theme="…"]`. Start with these pairs.

| Variables | Use |
| --- | --- |
| `--primary`, `--primary-foreground` | Primary actions and brand mark |
| `--secondary`, `--secondary-foreground` | Selected filters, amenities, and secondary actions |
| `--background`, `--foreground` | Page and modal surfaces and base text |
| `--muted`, `--muted-foreground` | Supporting information |
| `--border`, `--ring` | Field borders and keyboard focus |

Use semantic Tailwind utilities such as `bg-primary text-primary-foreground` in components. The directory banner keeps its title on a solid theme surface and fades into the Busan waterfront photograph.

## Components and assets

Reusable shadcn-style primitives live in `src/components/ui`. Dialogs and theme menus use Radix. Icons use Lucide. Use square corners for cards, thumbnails, buttons, fields, panels and dialogs. Separate sections with thin borders and use a filled surface for the selected tab. Keep form labels visible, preserve keyboard focus, and make asynchronous payment updates available to assistive technology.

The WebP assets in `public/stays/` are AI-generated illustrations of Busan and fictional lodgings. The image brief calls for a dusk panorama of Gwangalli and Gwangan Bridge, an apartment overlooking the bridge, a Yeongdo harbor hillside home, and a Haeundae loft overlooking the coast. Supporting photos depict different rooms and viewpoints at the three sample properties.

The two language variants of the footer artwork are static WebP images. The brief is a teal Dandi Trip app banner with two phone mockups showing a coastal lodging catalog. The phone artwork was generated with ImageGen and the bilingual lettering was added during export.
