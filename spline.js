// @ts-check
/**
 * @typedef {{ x: number, y: number }} SplinePoint
 * @typedef {{ minY: number, maxY: number }} SplineBounds
 * @typedef {{ bounds?: SplineBounds | null }} MonotoneSplineOptions
 * @typedef {{ natural?: boolean }} AreaPathOptions
 * @typedef {{ baselineY?: number, durationMs?: number, natural?: boolean }} AnimateSplineOptions
 */
/**
 * @param {any} root
 * @param {() => Record<string, any>} factory
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.VentureSpline = api;
    if (!root.Spline) root.Spline = api;
  }
  if (typeof window !== "undefined") {
    window.VentureSpline = api;
    if (!window.Spline) window.Spline = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : /** @type {any} */ (this), function () {
  "use strict";

  /** @type {WeakMap<Element, number>} */
  const activeAnimations = new WeakMap();

  /**
   * True G2 curvature-continuous quintic smoothstep:
   * f(t) = 6t^5 - 15t^4 + 10t^3
   * Satisfies f(0)=0, f(1)=1, f'(0)=f'(1)=0, f''(0)=f''(1)=0 (zero mechanical jerk).
   * @param {number} t
   * @returns {number}
   */
  function quinticSmoothstep(t) {
    const x = Math.min(1, Math.max(0, Number(t) || 0));
    return x * x * x * (x * (6 * x - 15) + 10);
  }

  /**
   * Solves natural C2 cubic spline second derivatives M_i (with M_0 = M_{n-1} = 0)
   * using the O(n) Thomas tridiagonal algorithm.
   * @param {number[]} xs
   * @param {number[]} ys
   * @returns {number[]}
   */
  function solveNaturalCubicSecondDerivatives(xs, ys) {
    const n = xs.length;
    /** @type {number[]} */
    const M = new Array(n).fill(0);
    if (n <= 2) return M;

    /** @type {number[]} */
    const h = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
    }

    const m = n - 2; // interior unknowns M_1 .. M_{n-2}
    /** @type {number[]} */
    const a = new Array(m).fill(0);
    /** @type {number[]} */
    const b = new Array(m).fill(0);
    /** @type {number[]} */
    const c = new Array(m).fill(0);
    /** @type {number[]} */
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
   * @param {SplinePoint[] | null | undefined} points
   * @returns {string}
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
   * Converts a sequence of {x, y} points into a Fritsch-Carlson monotone C1 cubic Hermite
   * spline SVG path. Curves strictly respect adjacent endpoint min/max bounds (zero overshoot).
   * @param {SplinePoint[] | null | undefined} points
   * @param {MonotoneSplineOptions | null=} opts
   * @returns {string}
   */
  function monotoneCubicSplineToSvgPath(points, opts = null) {
    if (!points || points.length === 0) return "";
    const bounds = opts && typeof opts === "object" ? opts.bounds : null;
    const hasBounds = Boolean(
      bounds && Number.isFinite(Number(bounds.minY)) && Number.isFinite(Number(bounds.maxY))
    );
    const bMinY = hasBounds && bounds ? Math.min(Number(bounds.minY), Number(bounds.maxY)) : -Infinity;
    const bMaxY = hasBounds && bounds ? Math.max(Number(bounds.minY), Number(bounds.maxY)) : Infinity;
    /** @param {number} y @returns {number} */
    const clampY = (y) => (hasBounds ? Math.max(bMinY, Math.min(bMaxY, y)) : y);

    if (points.length === 1) {
      const x0 = Number.isFinite(Number(points[0].x)) ? Number(points[0].x) : 0;
      const y0 = clampY(Number.isFinite(Number(points[0].y)) ? Number(points[0].y) : 0);
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)}`;
    }
    if (points.length === 2) {
      const x0 = Number.isFinite(Number(points[0].x)) ? Number(points[0].x) : 0;
      const y0 = clampY(Number.isFinite(Number(points[0].y)) ? Number(points[0].y) : 0);
      const x1 = Number.isFinite(Number(points[1].x)) ? Number(points[1].x) : 0;
      const y1 = clampY(Number.isFinite(Number(points[1].y)) ? Number(points[1].y) : 0);
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    }

    const n = points.length;
    const xs = points.map((p) => (Number.isFinite(Number(p.x)) ? Number(p.x) : 0));
    const ys = points.map((p) => clampY(Number.isFinite(Number(p.y)) ? Number(p.y) : 0));

    const h = new Array(n - 1);
    const deltas = new Array(n - 1);
    for (let i = 0; i < n - 1; i++) {
      h[i] = Math.max(1e-6, xs[i + 1] - xs[i]);
      deltas[i] = (ys[i + 1] - ys[i]) / h[i];
    }

    const m = new Array(n).fill(0);
    m[0] = deltas[0];
    m[n - 1] = deltas[n - 2];
    for (let k = 1; k < n - 1; k++) {
      if (deltas[k - 1] * deltas[k] <= 0) {
        m[k] = 0;
      } else {
        m[k] = 0.5 * (deltas[k - 1] + deltas[k]);
      }
    }

    // Fritsch-Carlson monotonicity slope clamping: alpha^2 + beta^2 <= 9
    for (let k = 0; k < n - 1; k++) {
      const dk = deltas[k];
      if (Math.abs(dk) <= 1e-12) {
        m[k] = 0;
        m[k + 1] = 0;
      } else {
        const alpha = m[k] / dk;
        const beta = m[k + 1] / dk;
        const sq = alpha * alpha + beta * beta;
        if (sq > 9) {
          const tau = 3 / Math.hypot(alpha, beta);
          m[k] = tau * alpha * dk;
          m[k + 1] = tau * beta * dk;
        }
      }
    }

    let d = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const hi = h[i];
      const segMinY = Math.min(ys[i], ys[i + 1]);
      const segMaxY = Math.max(ys[i], ys[i + 1]);
      const cx1 = xs[i] + hi / 3;
      const cy1 = clampY(Math.max(segMinY, Math.min(segMaxY, ys[i] + (hi / 3) * m[i])));
      const cx2 = xs[i + 1] - hi / 3;
      const cy2 = clampY(Math.max(segMinY, Math.min(segMaxY, ys[i + 1] - (hi / 3) * m[i + 1])));
      d += ` C ${cx1.toFixed(2)} ${cy1.toFixed(2)}, ${cx2.toFixed(2)} ${cy2.toFixed(2)}, ${xs[i + 1].toFixed(2)} ${ys[i + 1].toFixed(2)}`;
    }
    return d;
  }

  /**
   * Builds a closed area SVG path under the spline down to baselineY.
   * @param {SplinePoint[] | null | undefined} points
   * @param {number} baselineY
   * @param {AreaPathOptions=} options
   * @returns {string}
   */
  function buildAreaPath(points, baselineY, options = {}) {
    if (!points || points.length < 2) return "";
    const line = options && options.natural
      ? naturalCubicSplineToSvgPath(points)
      : monotoneCubicSplineToSvgPath(points);
    const first = points[0];
    const last = points[points.length - 1];
    return `${line} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`;
  }

  /**
   * Maps a 1D numeric series to normalized SVG coordinate points inside [padX..width-padX, padY..height-padY].
   * @param {Array<number | string> | null | undefined} values
   * @param {number} width
   * @param {number} height
   * @param {number=} padX
   * @param {number=} padY
   * @param {number | null=} fixedMin
   * @param {number | null=} fixedMax
   * @returns {SplinePoint[]}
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

  /**
   * @param {SplinePoint[] | null | undefined} points
   * @param {number} targetCount
   * @returns {SplinePoint[]}
   */
  function resamplePoints(points, targetCount) {
    if (!points || points.length === 0 || targetCount <= 0) return [];
    if (points.length === targetCount) return points.map((p) => ({ x: p.x, y: p.y }));
    if (points.length === 1) return Array.from({ length: targetCount }, () => ({ x: points[0].x, y: points[0].y }));

    /** @type {SplinePoint[]} */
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
   * @param {Element | null} pathEl
   * @param {Element | null} areaEl
   * @param {SplinePoint[] | null | undefined} fromPoints
   * @param {SplinePoint[] | null | undefined} toPoints
   * @param {AnimateSplineOptions=} options
   * @returns {void}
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
    const splineFn = options.natural ? naturalCubicSplineToSvgPath : monotoneCubicSplineToSvgPath;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || !fromPoints || fromPoints.length === 0 || typeof requestAnimationFrame !== "function") {
      pathEl.setAttribute("d", splineFn(toPoints));
      if (areaEl) areaEl.setAttribute("d", buildAreaPath(toPoints, baselineY, options));
      return;
    }

    const count = Math.max(fromPoints.length, toPoints.length);
    const startPts = resamplePoints(fromPoints, count);
    const endPts = resamplePoints(toPoints, count);
    const startTime = performance.now();

    /** @param {number} now */
    function frame(now) {
      if (!pathEl) return;
      const rawT = Math.min(1, (now - startTime) / durationMs);
      const k = quinticSmoothstep(rawT);
      const interp = startPts.map((sp, i) => ({
        x: sp.x + (endPts[i].x - sp.x) * k,
        y: sp.y + (endPts[i].y - sp.y) * k
      }));

      pathEl.setAttribute("d", splineFn(interp));
      if (areaEl) areaEl.setAttribute("d", buildAreaPath(interp, baselineY, options));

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
    monotoneCubicSplineToSvgPath,
    naturalCubicSplineToSvgPath,
    buildAreaPath,
    mapSeriesToPoints,
    animateSplinePath
  };
});
