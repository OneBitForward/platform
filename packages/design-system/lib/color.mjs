// Colour maths for OKLCH tokens: conversion to sRGB, WCAG 2 contrast and alpha
// compositing. Used by the build (contrast table in the agent guide) and tests.

/** Convert OKLCH (l 0..1, c, h in degrees) to linear-light sRGB components. */
export function oklchToLinearSrgb([l, c, h]) {
  const hue = (Number.isFinite(h) ? h : 0) * Math.PI / 180;
  const a = c * Math.cos(hue);
  const b = c * Math.sin(hue);
  const l1 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m1 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s1 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l1 - 3.3077115913 * m1 + 0.2309699292 * s1,
    -1.2684380046 * l1 + 2.6097574011 * m1 - 0.3413193965 * s1,
    -0.0041960863 * l1 - 0.7034186147 * m1 + 1.707614701 * s1,
  ];
}

const toGamma = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const toLinear = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const clamp = v => Math.min(1, Math.max(0, v));

/** True when the colour fits in sRGB, within a small tolerance for rounding. */
export function inSrgbGamut(components, tolerance = 0.002) {
  return oklchToLinearSrgb(components).every(v => v >= -tolerance && v <= 1 + tolerance);
}

/** Gamma-encoded sRGB (0..1), clipped to the gamut as browsers render it. */
export function oklchToSrgb(components) {
  return oklchToLinearSrgb(components).map(v => clamp(toGamma(clamp(v))));
}

/** Relative luminance of a gamma-encoded sRGB triple, as defined by WCAG 2. */
export function luminance(rgb) {
  const [r, g, b] = rgb.map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two gamma-encoded sRGB triples. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Composite a colour with alpha over an opaque backdrop in gamma-encoded sRGB,
 * which is how browsers paint translucent fills.
 */
export function composite(rgb, alpha, backdrop) {
  return rgb.map((v, i) => v * alpha + backdrop[i] * (1 - alpha));
}

/** Format a ratio for people: two decimals, rounded down so 4.499 never reads 4.50. */
export const formatRatio = ratio => (Math.floor(ratio * 100) / 100).toFixed(2);
