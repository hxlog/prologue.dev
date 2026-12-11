/**
 * The single hand-edited source of the site's colour palette.
 *
 * Two consumers read this module and neither may keep its own copy:
 *   - scripts/build-theme-css.mjs renders it into src/app/theme.generated.css,
 *     which src/app/globals.css imports; Tailwind's @theme inline block maps
 *     --color-* semantic names onto these custom properties.
 *   - src/lib/og/render.js reads the same values for the share cards, so a
 *     colour edit reaches the site and the Open Graph PNGs together.
 *
 * Keys are CSS custom-property names WITHOUT the leading "--", so the generated
 * stylesheet is a mechanical dump and there is no camel/kebab conversion to get
 * wrong. Dark mode overrides the same names; --nav-height and color-scheme stay
 * in globals.css because they are layout/behaviour, not palette.
 *
 * Values and measured contrast ratios are documented in CLAUDE.md ("Design
 * system") — keep that section in step when this file changes.
 */
export const light = {
  "background": "#f7f8fc",
  "foreground": "#2f3446",
  "surface": "#ffffff",
  "surface-2": "#f1f3fa",
  "surface-3": "#e5e8f3",
  "muted": "#5d6579",
  "faint": "#646c7e",
  "border": "rgba(47, 52, 70, 0.08)",
  "border-strong": "rgba(47, 52, 70, 0.16)",
  "shadow-tint": "rgba(47, 52, 70, 0.1)",
  "accent": "#5a5fb8",
  "accent-strong": "#5c61c0",
  "accent-soft": "rgba(201, 205, 245, 0.2)",
  "accent-pastel": "#c9cdf5",
  "on-accent": "#ffffff",
  "secondary": "#b85680",
  "secondary-strong": "#ab4a71",
  "secondary-soft": "rgba(247, 212, 230, 0.22)",
  "secondary-pastel": "#f7d4e6",
  "sky": "#b4e0ec",
  "sky-soft": "#e6f4fb",
  "glow-sky": "84 208 238",
  "glow-lav": "170 160 252",
  "glow-pink": "252 156 200",
  "glow-ring-a": "0.6",
  "glow-hairline-a": "0.16",
  "glow-glow-a": "0.24",
  "glow-glow-2-a": "0.12",
  "glow-shadow":
    "0 18px 38px -20px rgb(170 160 252 / 0.4),\n    0 2px 12px -6px rgb(84 208 238 / 0.25),\n    inset 0 0 0 1px rgb(170 160 252 / 0.16)",
  "chip-wash-a": "0.06",
  "chip-ring-a": "0.9",
  "chip-hairline-a": "0.12",
  "card-lift": "3%",
};

export const dark = {
  "background": "#14161d",
  "foreground": "#eef0f7",
  "surface": "#1c1f28",
  "surface-2": "#242832",
  "surface-3": "#2f3441",
  "muted": "#b3b8c6",
  "faint": "#979db0",
  "border": "rgba(238, 240, 247, 0.09)",
  "border-strong": "rgba(238, 240, 247, 0.14)",
  "shadow-tint": "rgba(0, 0, 0, 0.5)",
  "accent": "#ccd0f8",
  "accent-strong": "#dbdefb",
  "accent-soft": "rgba(204, 208, 248, 0.18)",
  "accent-pastel": "#c9cdf5",
  "on-accent": "#1b1d26",
  "secondary": "#f4cede",
  "secondary-strong": "#fae4ef",
  "secondary-soft": "rgba(244, 206, 222, 0.16)",
  "secondary-pastel": "#f7d4e6",
  "sky": "#b4e0ec",
  "sky-soft": "#e6f4fb",
  "glow-sky": "52 210 225",
  "glow-lav": "140 138 245",
  "glow-pink": "240 118 168",
  "glow-ring-a": "0.35",
  "glow-hairline-a": "0.08",
  "glow-glow-a": "0.07",
  "glow-glow-2-a": "0.033",
  "glow-shadow":
    "0 18px 38px -20px rgb(140 138 245 / 0.32),\n    0 2px 12px -6px rgb(52 210 225 / 0.22),\n    inset 0 0 0 1px rgb(140 138 245 / 0.08)",
  "chip-wash-a": "0.055",
  "chip-ring-a": "0.58",
  "chip-hairline-a": "0.14",
  "card-lift": "2%",
};

export default { light, dark };
