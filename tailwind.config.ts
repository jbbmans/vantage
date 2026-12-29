import type { Config } from 'tailwindcss';

const token = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

export default {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: token('--canvas'),
        surface: token('--surface'),
        'surface-2': token('--surface-2'),
        'surface-3': token('--surface-3'),
        line: token('--line'),
        'line-strong': token('--line-strong'),
        // The edge of a field and of a switch that is off: 3:1 on whatever a form stands on, in every palette.
        control: token('--control'),
        ink: token('--ink'),
        'ink-2': token('--ink-2'),
        'ink-3': token('--ink-3'),
        accent: token('--accent'),
        'accent-ink': token('--accent-ink'),
        'accent-soft': token('--accent-soft'),
        good: token('--good'),
        warn: token('--warn'),
        bad: token('--bad'),
        info: token('--info'),
        rail: token('--rail'),
        'rail-ink': token('--rail-ink'),
        'rail-active': token('--rail-active'),
        // The palette's deepest shade: tooltips, icon tiles, specimen blocks.
        deep: token('--deep'),
        'deep-2': token('--deep-2'),
        'accent-2': token('--accent-2'),
        // The bar over the page you are on in the phone's tab bar, its focus outline and the tutorial cap: the palette's accent.
        marker: token('--marker'),
        // The one global action (Log activity): the palette's accent, and in the dark default the light theme's blue.
        signal: token('--signal'),
        'signal-ink': token('--signal-ink'),
        // The ground of the top bar and the phone's tab bar: the page's own canvas (ADR-0064).
        frame: token('--frame'),
        'brand-teal': token('--brand-teal'),
      },
      fontFamily: {
        sans: ['Figtree', 'Inter', 'ui-sans-serif', 'system-ui', '-apple-system', '"Segoe UI"', 'Roboto', '"Helvetica Neue"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        // A book serif already on the machine: Iowan on a Mac, Charter on Linux, Sitka or Cambria on Windows, Georgia last.
        serif: ['"Iowan Old Style"', 'Charter', '"Bitstream Charter"', '"Sitka Text"', 'Cambria', 'Georgia', '"Times New Roman"', 'serif'],
      },
      // Body text is 14px (ADR-0066): read at arm's length on a desk monitor and on a phone, a step up from the 13px the
      // application began with. Each smaller step is a pixel under the one above; a caption never goes below 12px, so
      // the smallest step is the size of xs, set apart by its spacing. In rem, a pixel being 1/16 of one, so that Text size:
      // Large, which raises the root (ADR-0078), makes the letters larger and not only the space around them.
      fontSize: {
        '2xs': ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.01em' }],
        xs: ['0.75rem', { lineHeight: '1.0625rem' }],
        sm: ['0.8125rem', { lineHeight: '1.1875rem' }],
        base: ['0.875rem', { lineHeight: '1.3125rem' }],
        md: ['0.9375rem', { lineHeight: '1.4375rem' }],
        lg: ['1.0625rem', { lineHeight: '1.5625rem' }],
        xl: ['1.25rem', { lineHeight: '1.625rem', letterSpacing: '-0.015em' }],
        '2xl': ['1.5625rem', { lineHeight: '1.9375rem', letterSpacing: '-0.022em' }],
        '3xl': ['2.125rem', { lineHeight: '2.375rem', letterSpacing: '-0.028em' }],
        '4xl': ['2.6875rem', { lineHeight: '2.875rem', letterSpacing: '-0.033em' }],
      },
      // Soft, as on a page in a notebook: a card is 10px, a control 6px, a chip 4px. Pills (full) stay for dots and avatars.
      borderRadius: { DEFAULT: '6px', none: '0px', sm: '4px', md: '6px', lg: '8px', xl: '10px', '2xl': '12px', '3xl': '14px', full: '9999px' },
      boxShadow: {
        // Depth is tinted with the ink and defined per theme in index.css.
        hairline: 'var(--shadow-hairline)',
        card: 'var(--shadow-card)',
        lift: 'var(--shadow-lift)',
        pop: 'var(--shadow-pop)',
        modal: 'var(--shadow-modal)',
        highlight: 'var(--highlight)',
      },
      keyframes: {
        'fade-up': { from: { opacity: '0', transform: 'translateY(4px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'scale-in': { from: { opacity: '0', transform: 'scale(.97)' }, to: { opacity: '1', transform: 'scale(1)' } },
        'modal-in': { from: { opacity: '0', transform: 'translate(-50%, -50%) scale(.97)' }, to: { opacity: '1', transform: 'translate(-50%, -50%) scale(1)' } },
        // Horizontally centred but vertically anchored, like the command palette.
        'popover-in': { from: { opacity: '0', transform: 'translateX(-50%) scale(.98)' }, to: { opacity: '1', transform: 'translateX(-50%) scale(1)' } },
        'slide-in-right': { from: { opacity: '0', transform: 'translateX(16px)' }, to: { opacity: '1', transform: 'translateX(0)' } },
        'slide-in-left': { from: { opacity: '0', transform: 'translateX(-16px)' }, to: { opacity: '1', transform: 'translateX(0)' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(100%)' }, to: { opacity: '1', transform: 'translateY(0)' } },
      },
      animation: {
        'fade-up': 'fade-up .18s cubic-bezier(.2,0,0,1) both',
        'fade-in': 'fade-in .14s ease-out both',
        'scale-in': 'scale-in .14s cubic-bezier(.2,0,0,1) both',
        'modal-in': 'modal-in .16s cubic-bezier(.2,0,0,1) both',
        'popover-in': 'popover-in .14s cubic-bezier(.2,0,0,1) both',
        'slide-in-right': 'slide-in-right .2s cubic-bezier(.2,0,0,1) both',
        'slide-in-left': 'slide-in-left .2s cubic-bezier(.2,0,0,1) both',
        'slide-up': 'slide-up .22s cubic-bezier(.2,0,0,1) both',
      },
    },
  },
  plugins: [],
} satisfies Config;
