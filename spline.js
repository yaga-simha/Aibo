(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.VentureSpline = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const activeAnimations = new WeakMap();

  /**
   * True G2 curvature-continuous quintic smoothstep:
   * f(t) = 6t^5 - 15t^4 + 10t^3
   * Satisfies f(0)=0, f(1)=1, f'(0)=f'(1)=0, f''(0)=f''(1)=0 (zero mechanical jerk).
   */
  function quinticSmoothstep(t) {
    const x = Math.min(1, Math.max(0, Number(t) || 0));
    return x * x * x * (x * (6 * x - 15) + 10);
  }

  /**
   * Solves natural C2 cubic spline second derivatives M_i (with M_0 = M_{n-1} = 0)
   * using the O(n) Thomas tridiagonal algorithm.
   */
  function solveNaturalCubicSecondDerivatives(xs, ys) {
    const n = xs.length;
    const M = new Array(n).fill(0);
    if (n <= 2) return M;

    const h = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
    }

    const m = n - 2; // interior unknowns M_1 .. M_{n-2}
    const a = new Array(m).fill(0);
    const b = new Array(m).fill(0);
    const c = new Array(m).fill(0);
    const d = new Array(m).fill(0);

    for (let i = 0; i < m; i++) {
      const idx = i + 1;
      a[i] = h[idx - 1];
      b[i] = 2 * (h[idx - 1] + h[idx]);
      c[i] = h[idx];
      d[i] = 6 * ((ys[idx + 1] - ys[idx]) / h[idx] - (ys[idx] - ys[idx - 1]) / h[idx - 1]);
    }

    // Forward sweep
    for (let i = 1; i < m; i++) {
      const w = a[i] / b[i - 1];
      b[i] -= w * c[i - 1];
      d[i] -= w * d[i - 1];
    }

    // Back substitution
    const interior = new Array(m).fill(0);
    interior[m - 1] = d[m - 1] / b[m - 1];
    for (let i = m - 2; i >= 0; i--) {
      interior[i] = (d[i] - c[i] * interior[i + 1]) / b[i];
    }

    for (let i = 0; i < m; i++) {
      M[i + 1] = Number.isFinite(interior[i]) ? interior[i] : 0;
    }
    return M;
  }

  /**
   * Converts a sequence of {x, y} points into an exact C2 natural cubic spline SVG path
   * using exact cubic polynomial -> cubic Bezier control point conversion.
   */
  function naturalCubicSplineToSvgPath(points) {
    if (!points || points.length === 0) return "";
    if (points.length === 1) {
      return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
    }
    if (points.length === 2) {
      return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`;
    }

    const xs = points.map((p) => Number(p.x));
    const ys = points.map((p) => Number(p.y));
    const M = solveNaturalCubicSecondDerivatives(xs, ys);

    let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
    for (let i = 0; i < points.length - 1; i++) {
      const h = Math.max(1e-6, xs[i + 1] - xs[i]);
      // Exact derivative at segment endpoints from cubic spline formula
      const dy0 = (ys[i + 1] - ys[i]) / h - (h * (2 * M[i] + M[i + 1])) / 6;
      const dy1 = (ys[i + 1] - ys[i]) / h + (h * (M[i] + 2 * M[i + 1])) / 6;

      // Convert Hermite endpoints (y0, dy0, y1, dy1) on [x0, x1] to cubic Bezier control points
      const cx1 = xs[i] + h / 3;
      const cy1 = ys[i] + (h / 3) * dy0;
      const cx2 = xs[i + 1] - h / 3;
      const cy2 = ys[i + 1] - (h / 3) * dy1;

      d += ` C ${cx1.toFixed(2)} ${cy1.toFixed(2)}, ${cx2.toFixed(2)} ${cy2.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`;
    }
    return d;
  }

  /**
   * Builds a closed area SVG path under the C2 spline down to baselineY.
   */
  function buildAreaPath(points, baselineY) {
    if (!points || points.length < 2) return "";
    const line = naturalCubicSplineToSvgPath(points);
    const first = points[0];
    const last = points[points.length - 1];
    return `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
  }

  /**
   * Maps a 1D numeric series to normalized SVG coordinate points inside [padX..width-padX, padY..height-padY].
   */
  function mapSeriesToPoints(values, width, height, padX = 4, padY = 5, fixedMin = null, fixedMax = null) {
    const clean = (values || []).map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
    if (clean.length === 0) return [];
    const minV = fixedMin !== null ? fixedMin : Math.min(...clean);
    const maxV = fixedMax !== null ? fixedMax : Math.max(...clean);
    const span = Math.max(1e-6, maxV - minV);
    const plotW = Math.max(1, width - padX * 2);
    const plotH = Math.max(1, height - padY * 2);

    return clean.map((v, idx) => {
      const ratioX = clean.length === 1 ? 0.5 : idx / (clean.length - 1);
      const ratioY = (v - minV) / span;
      return {
        x: padX + ratioX * plotW,
        y: padY + plotH - ratioY * plotH
      };
    });
  }

  function resamplePoints(points, targetCount) {
    if (!points || points.length === 0 || targetCount <= 0) return [];
    if (points.length === targetCount) return points.map((p) => ({ x: p.x, y: p.y }));
    if (points.length === 1) return Array.from({ length: targetCount }, () => ({ x: points[0].x, y: points[0].y }));

    const out = [];
    for (let i = 0; i < targetCount; i++) {
      const pos = (i / (targetCount - 1)) * (points.length - 1);
      const lo = Math.floor(pos);
      const hi = Math.min(points.length - 1, Math.ceil(pos));
      const frac = pos - lo;
      out.push({
        x: points[lo].x + (points[hi].x - points[lo].x) * frac,
        y: points[lo].y + (points[hi].y - points[lo].y) * frac
      });
    }
    return out;
  }

  /**
   * Smoothly morphs an SVG C2 spline path (and optional area path) from old points to new points
   * along the G2 quintic smoothstep curve.
   */
  function animateSplinePath(pathEl, areaEl, fromPoints, toPoints, options = {}) {
    if (!pathEl || !toPoints || toPoints.length === 0) return;

    const prevId = activeAnimations.get(pathEl);
    if (prevId && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(prevId);
      activeAnimations.delete(pathEl);
    }

    const baselineY = options.baselineY ?? 0;
    const durationMs = options.durationMs ?? 480;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || !fromPoints || fromPoints.length === 0 || typeof requestAnimationFrame !== "function") {
      pathEl.setAttribute("d", naturalCubicSplineToSvgPath(toPoints));
      if (areaEl) areaEl.setAttribute("d", buildAreaPath(toPoints, baselineY));
      return;
    }

    const count = Math.max(fromPoints.length, toPoints.length);
    const startPts = resamplePoints(fromPoints, count);
    const endPts = resamplePoints(toPoints, count);
    const startTime = performance.now();

    function frame(now) {
      const rawT = Math.min(1, (now - startTime) / durationMs);
      const k = quinticSmoothstep(rawT);
      const interp = startPts.map((sp, i) => ({
        x: sp.x + (endPts[i].x - sp.x) * k,
        y: sp.y + (endPts[i].y - sp.y) * k
      }));

      pathEl.setAttribute("d", naturalCubicSplineToSvgPath(interp));
      if (areaEl) areaEl.setAttribute("d", buildAreaPath(interp, baselineY));

      if (rawT < 1) {
        const id = requestAnimationFrame(frame);
        activeAnimations.set(pathEl, id);
      } else {
        activeAnimations.delete(pathEl);
      }
    }

    const id = requestAnimationFrame(frame);
    activeAnimations.set(pathEl, id);
  }

  return {
    quinticSmoothstep,
    naturalCubicSplineToSvgPath,
    buildAreaPath,
    mapSeriesToPoints,
    animateSplinePath
  };
});
