# UI/UX Design System - Petakeu Dashboard

> Halaman peta dan bingkai aplikasi (latar, navigasi, bilah atas, menu) memakai bahan dari `living-surface.css`: lihat [DESIGN.md, bagian 10](DESIGN.md#10-surfaces-of-the-map-page-and-the-frame). Halaman lain masih mengikuti uraian di bawah ini.

## Design Philosophy

Desain Petakeu mengadopsi aesthetic **Donezo Executive Dashboard** dengan best practices dari admin panel terkemuka:

1. **Donezo UI Architecture** - Off-white canvas background (`#f3f4f6`), rounded card containers (`rounded-[24px] bg-white border border-slate-100 shadow-xs`), dan forest green accents (`#044e3a` / `#10b981`).
2. **Vercel Dashboard** - Clean, minimalist, dengan fokus pada data spasial & finansial.
3. **Linear** - Modern, smooth transitions, dan micro-animations.
4. **Stripe Dashboard** - Professional, data-dense tapi tetap readable.

## Color Palette

### Primary Colors (Forest & Emerald Green)
- `forest-dark`: `#044e3a` - High-priority KPI cards, Time/Telemetry widgets, and active promo banners
- `emerald-accent`: `#10b981` - Primary highlights, success badges, and interactive focus states
- `emerald-light`: `#e6f4f1` / `#ecfdf5` - Subtle container backgrounds & active navigation pills
- `emerald-border`: `#a7f3d0` / `#059669` - Active borders & map choropleth outlines

### Canvas & Surfaces
- `canvas-bg`: `#f3f4f6` - Soft ambient canvas background
- `shell-bg`: `#fcfdfe` - Main rounded inner layout shell (`rounded-[32px]`)
- `card-bg`: `#ffffff` - Crisp white card containers (`rounded-[24px]`)

### Semantic Colors

**Success (Emerald/Green)**
- For positive metrics, growth (+5.2% YoY), verified status, and quantile 4 values
- `success-500`: `#10b981` / `#044e3a`

**Warning (Amber)**
- For DefisitWatch IRF warnings, cautionary alerts, and quantile 3 values
- `warning-500`: `#f59e0b`

**Danger (Rose/Red)**
- For high-risk IRF deficits (Merah), critical system errors, and decline indicators
- `danger-500`: `#f43f5e` / `#e11d48`

### Neutral Palette
- `slate-50` to `slate-900` for text, subheadings, subtle borders (`border-slate-100`), and dark badges.

## Typography

### Font Family
```css
font-family: "Plus Jakarta Sans Variable", system-ui, sans-serif;   /* headings: Outfit, figures: JetBrains Mono */
```

### Font Sizes
- Heading 1: `text-3xl` (30px) - Page titles
- Heading 2: `text-2xl` (24px) - Section titles  
- Heading 3: `text-xl` (20px) - Card titles
- Body: `text-base` (16px) - Regular text
- Small: `text-sm` (14px) - Labels, hints
- Extra Small: `text-xs` (12px) - Captions, metadata

### Font Weights
- Regular: `font-normal` (400)
- Medium: `font-medium` (500) - Labels, nav items
- Semibold: `font-semibold` (600) - Subheadings
- Bold: `font-bold` (700) - Numbers, CTAs

## Spacing System

Using Tailwind's 4px base spacing:
- `gap-2` (8px) - Tight spacing
- `gap-4` (16px) - Default spacing
- `gap-6` (24px) - Section spacing
- `gap-8` (32px) - Large gaps

## Border Radius

- `rounded-lg` (12px) - Cards, buttons
- `rounded-xl` (16px) - Large cards
- `rounded-2xl` (24px) - Hero sections

## Shadows

- `shadow-sm` - Subtle elevation
- `shadow-md` - Cards
- `shadow-lg` - Dropdowns, modals
- `shadow-xl` - Popovers
- `shadow-2xl` - Maximum elevation

## Components

### Cards

KPI tiles and content containers are built from `Card` (`components/ui/card.tsx`).

### Currency (`Rupiah`)

`components/ui/Rupiah.tsx`. Always use it to render money.

```tsx
<Rupiah value={16_840_000_000} />          // "Rp 16,8 M", full value in title
<Rupiah value={value} compact={false} />   // full "Rp 16.840.000.000"
<Rupiah value={null} />                    // "—"
<Rupiah value={value} publicMode />        // "Data terbatas"
```

Renders `tabular-nums`; right-align it in table cells.

### Toasts (`useToast`)

`useToast()` (`ToastProvider` in the app shell) raises toasts for mutation results.
Success/info toasts use `role="status"`; errors use `role="alert"`. Prefer it over
inline ad-hoc messages for admin mutations.

### URL filters (`useUrlFilters`)

`lib/url-filters.ts`. Typed, URL-backed page filters with defaults omitted from the
URL, `parse` clamping, `replace` navigation, and preservation of unrelated params
(`period`, `region`, `public`, `scenario`). Concurrent patches in one tick compose.
Use `pickGlobalParams` (`lib/global-params.ts`) when navigating between pages so
page-local filters do not leak.

```tsx
const [filters, setFilters] = useUrlFilters({ tab: { default: "unggah" } });
```

### Test helper (`renderWithProviders`)

`src/test/render.tsx`. Wraps the UI in `QueryClientProvider` (retry off),
`MemoryRouter` and `ToastProvider`.

```tsx
const { queryClient } = renderWithProviders(<Page />, { initialEntries: ["/uploads?tab=riwayat"] });
```

### Tabs (`Tabs`)

Purpose: Content organization with multiple views

Features:
- Smooth active state transitions
- Pill-style design with backdrop blur
- Keyboard accessible
- Focus indicators

Usage:
```tsx
<Tabs defaultValue="overview">
  <TabsList>
    <TabsTrigger value="overview">Overview</TabsTrigger>
    <TabsTrigger value="fiscal">Fiscal</TabsTrigger>
  </TabsList>
  <TabsContent value="overview">
    {/* Content */}
  </TabsContent>
</Tabs>
```

### Sidebar Navigation

Features:
- Collapsible with smooth animations
- Active state highlighting
- Icon-based navigation
- Tooltips when collapsed
- CSS transitions and animations

## Animation Guidelines

### Transitions
- **Fast** (150ms): Hover states, color changes
- **Base** (200ms): Default transitions
- **Slow** (300ms): Complex animations, layouts

### Easing
Use `cubic-bezier(0.4, 0, 0.2, 1)` for smooth, natural motion

### Motion Principles
1. **Purposeful**: Every animation should serve UX
2. **Consistent**: Same elements animate the same way
3. **Performant**: Use transform/opacity, avoid layout shifts
4. **Subtle**: Don't distract from content

## Accessibility

### Focus States
All interactive elements have visible focus rings:
```css
focus:outline-none focus:ring-2 focus:ring-[#10b981] focus:ring-offset-2
```

### Color Contrast
- Text on white: Minimum gray-700 (WCAG AA)
- Interactive elements: High contrast states
- Error states: Red with sufficient contrast

### Keyboard Navigation
- All controls accessible via keyboard
- Logical tab order
- Escape to close modals/dropdowns

## Responsive Design

### Breakpoints
- `sm`: 640px - Small tablets
- `md`: 768px - Tablets
- `lg`: 1024px - Laptops
- `xl`: 1280px - Desktops
- `2xl`: 1536px - Large screens

### Mobile-First Approach
Start with mobile layout, enhance for larger screens:

```tsx
<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
```

## Data Visualization

### Chart Colors
Use semantic colors for data:
- Positive/Growth: Green (`#22c55e`)
- Negative/Decline: Red (`#ef4444`)
- Neutral: Blue (`#3b82f6`)
- Comparative: Purple/Orange

### Map Colors
Choropleth gradients:
- Low values: Light blue (`#dbeafe`)
- Medium values: Blue (`#60a5fa`)
- High values: Dark blue (`#1e40af`)

## Best Practices

### DO ✅
- Use consistent spacing (4px grid)
- Provide visual feedback for interactions
- Group related information
- Use whitespace effectively
- Test on multiple screen sizes
- Ensure color contrast meets WCAG standards

### DON'T ❌
- Mix different button styles on same page
- Use too many colors (stick to palette)
- Forget loading states
- Ignore error states
- Create inaccessible focus states
- Use animations longer than 500ms

## Performance

### Optimizations
1. **Lazy load** components not immediately visible
2. **Debounce** search and filter inputs
3. **Virtualize** large lists (>100 items)
4. **Memoize** expensive computations
5. **Code split** routes

### Bundle Size
- Keep component bundles < 100KB
- Use dynamic imports for heavy libraries
- Tree-shake unused code

## Future Enhancements

### Planned
1. **Dark Mode** - System preference detection
2. **Theme Customization** - User-defined colors
3. **Advanced Animations** - Micro-interactions
4. **Component Library** - Storybook integration
5. **Design Tokens** - CSS variables for theming

### Under Consideration
- 3D visualizations for geo data
- Real-time updates with WebSocket
- Offline mode with service workers
- PDF/Excel export with custom branding

---

**Last Updated**: 21 Oktober 2025  
**Design System Version**: 1.0.0
