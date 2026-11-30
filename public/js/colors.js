// Utilità colore condivise tra editor e galleria pubblica.

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const isDark = (hex) => luminance(hex) < 0.4;

// Colore del testo: quello scelto, oppure automatico in base allo sfondo.
export const textColorFor = (bg, chosen) => chosen || (isDark(bg) ? '#f4f2ee' : '#1d1c1a');

// Colore leggibile sopra un pulsante con sfondo `accent`.
export const onAccent = (accent) => (luminance(accent) > 0.5 ? '#1d1c1a' : '#ffffff');
