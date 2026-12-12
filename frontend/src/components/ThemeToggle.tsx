import { useTheme } from "../lib/theme";

const SUN = (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />
  </svg>
);
const MOON = (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z" />
  </svg>
);

/**
 * Light / dark. The header shows the icon button; on phones it moves into the wallet menu
 * (`menu`), like test funds. The icon shows the theme a click switches to.
 */
export function ThemeToggle({ menu = false }: { menu?: boolean }) {
  const [theme, toggle] = useTheme();
  const dark = theme === "dark";
  if (menu) {
    return (
      <button
        type="button"
        className="btn btn-quiet theme-menu-item"
        onClick={toggle}
      >
        {dark ? "Light theme" : "Dark theme"}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="icon-btn icon-btn--round theme-toggle"
      aria-label="Dark theme"
      aria-pressed={dark}
      title={dark ? "Switch to light" : "Switch to dark"}
      onClick={toggle}
    >
      {dark ? SUN : MOON}
    </button>
  );
}
