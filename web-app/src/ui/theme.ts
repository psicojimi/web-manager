export const THEMES: { id: string; name: string }[] = [
  { id: "stage", name: "Stage" },
  { id: "graphite", name: "Graphite" },
  { id: "slate", name: "Slate" },
  { id: "midnight", name: "Midnight" },
  { id: "valve", name: "Valve" },
  { id: "oxblood", name: "Oxblood" },
  { id: "haze", name: "Haze" },
  { id: "daylight", name: "Daylight" },
  { id: "tweed", name: "Tweed" },
  { id: "contrast", name: "Contrast" },
  { id: "latte", name: "Catppuccin Latte" },
  { id: "frappe", name: "Catppuccin Frappé" },
  { id: "macchiato", name: "Catppuccin Macchiato" },
  { id: "mocha", name: "Catppuccin Mocha" },
];

const KEY = "os-web-theme";

export function currentTheme(): string {
  const saved = localStorage.getItem(KEY);
  return THEMES.some((t) => t.id === saved) ? saved! : "stage";
}

export function applyTheme(id: string) {
  document.documentElement.setAttribute("data-theme", id);
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
}

export function saveTheme(id: string) {
  localStorage.setItem(KEY, id);
  applyTheme(id);
}
