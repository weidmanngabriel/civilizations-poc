// Recording-only interval diagnostics; no authoritative world state.
export const RENDER_LAYERS = {
  map: "Karten-Cache (Terrain, statische Gebäude/Rohstoffe)",
  buildings: "Gebäude-Sprites",
  people: "Bewohner",
  wildlife: "Tiere, Fischschwärme und Pfeile",
  vegetation: "Busch-Overlay",
  resources: "Rohstoff- und Waren-Overlays",
  status: "Statusanzeigen und Personalflaggen",
  hud: "HTML-HUD",
  phaser: "Alle Phaser-Ebenen",
} as const;
export type RenderLayer = keyof typeof RENDER_LAYERS;
type ObjectLayer = Exclude<RenderLayer, "hud" | "phaser">;
type RenderObject = {
  visible: boolean;
  setVisible(value: boolean): unknown;
  once(event: string, callback: () => void): unknown;
};
const roots = new Map<ObjectLayer, Set<RenderObject>>();
const disabled = new Set<RenderLayer>();
let restore: RenderObject[] = [];
let started: number | undefined;
let intervalStart = 0;
let lastFrame: number | undefined;
let totals: Record<string, number> = {};
let frameTotals: Record<string, number> = {};
let cacheReasons: Record<string, number> = {};
let changes: { atMs: number; layer: RenderLayer; enabled: boolean }[] = [];
let frames: { atMs: number; durationMs: number; observedMs: Record<string, number> }[] = [];
let drawCalls: number | null = null;
let programChanges: number | null = null;
let undoHooks: (() => void)[] = [];
let readRenderer: (() => Record<string, unknown>) | undefined;
let readContext: (() => unknown) | undefined;

export const isRenderLayerEnabled = (layer: RenderLayer): boolean => !disabled.has(layer);
export function setRenderLayerEnabled(layer: RenderLayer, enabled: boolean, at = performance.now()): void {
  if (enabled === isRenderLayerEnabled(layer)) return;
  if (enabled) disabled.delete(layer);
  else disabled.add(layer);
  if (started !== undefined) changes.push({ atMs: at - started, layer, enabled });
}

export function trackRenderObject<T extends RenderObject>(layer: ObjectLayer, object: T): T {
  const set = roots.get(layer) ?? new Set<RenderObject>();
  roots.set(layer, set);
  set.add(object);
  object.once("destroy", () => { set.delete(object); });
  return object;
}

// Hide only for the render phase. Never overwrite an entity's own visibility
// decisions or stop its presentation updates.
export function beforeDiagnosticRender(allRoots: () => Iterable<unknown>): void {
  if (!disabled.size) return;
  const hide = (value: unknown) => {
    const object = value as Partial<RenderObject> | null;
    if (!object?.visible || typeof object.setVisible !== "function") return;
    object.setVisible(false);
    restore.push(object as RenderObject);
  };
  if (disabled.has("phaser")) {
    for (const object of allRoots()) hide(object);
  } else {
    for (const [layer, objects] of roots)
      if (disabled.has(layer)) for (const object of objects) hide(object);
  }
}
export function afterDiagnosticRender(): void {
  for (const object of restore) object.setVisible(true);
  restore = [];
}

export function layerObjectCounts(): Record<string, { roots: number; objects: number; visibilityFlagOn: number }> {
  const result: Record<string, { roots: number; objects: number; visibilityFlagOn: number }> = {};
  for (const [layer, objects] of roots) {
    const counts = { roots: objects.size, objects: 0, visibilityFlagOn: 0 };
    const visit = (value: unknown, parentVisible: boolean): void => {
      const object = value as { visible?: boolean; list?: unknown[] };
      const visible = parentVisible && object.visible !== false;
      counts.objects++;
      if (visible) counts.visibilityFlagOn++;
      if (Array.isArray(object.list)) for (const child of object.list) visit(child, visible);
    };
    for (const object of objects) visit(object, true);
    result[layer] = counts;
  }
  return result;
}

export function configureDiagnosticRenderer(metadata: () => Record<string, unknown>, context: () => unknown): void {
  readRenderer = metadata;
  readContext = context;
}

function hookContext(): void {
  const gl = readContext?.() as Record<string, unknown> | undefined;
  if (!gl) return;
  let previousProgram: unknown;
  const hook = (name: string, count: (args: unknown[]) => void): boolean => {
    const original = gl[name];
    if (typeof original !== "function") return false;
    const own = Object.prototype.hasOwnProperty.call(gl, name);
    const wrapped = function(this: unknown, ...args: unknown[]) {
      const result = Reflect.apply(original, this, args);
      count(args);
      return result;
    };
    try {
      gl[name] = wrapped;
      if (gl[name] !== wrapped) return false;
      undoHooks.push(() => {
        if (gl[name] !== wrapped) return;
        if (own) gl[name] = original;
        else delete gl[name];
      });
      return true;
    } catch { return false; }
  };
  const draws = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"];
  const available = draws.filter(name => typeof gl[name] === "function");
  const hooks = available.map(name => hook(name, () => { if (drawCalls !== null) drawCalls++; }));
  drawCalls = available.length && hooks.every(Boolean) ? 0 : null;
  if (hook("useProgram", args => {
    if (programChanges !== null && args[0] !== previousProgram) programChanges++;
    previousProgram = args[0];
  })) programChanges = 0;
}

export function startDiagnostics(at = performance.now()): void {
  stopDiagnostics();
  started = intervalStart = at;
  lastFrame = undefined;
  totals = {};
  frameTotals = {};
  cacheReasons = {};
  changes = [];
  frames = [];
  hookContext();
}
export function stopDiagnostics(): void {
  started = undefined;
  for (const undo of undoHooks) { try { undo(); } catch { /* unsupported context */ } }
  undoHooks = [];
  drawCalls = programChanges = null;
}

export function recordDiagnostic(name: string, ms: number): void {
  if (started === undefined || !Number.isFinite(ms) || ms < 0) return;
  totals[name] = (totals[name] ?? 0) + ms;
  frameTotals[name] = (frameTotals[name] ?? 0) + ms;
}
export function measureDiagnostic<T>(name: string, run: () => T): T {
  if (started === undefined) return run();
  const begin = performance.now();
  try { return run(); }
  finally { recordDiagnostic(name, performance.now() - begin); }
}
export function recordCacheInvalidation(reasons: string[]): void {
  if (started === undefined) return;
  for (const reason of reasons) cacheReasons[reason] = (cacheReasons[reason] ?? 0) + 1;
}
export function recordDiagnosticFrame(timestamp: number): void {
  if (started === undefined) return;
  if (lastFrame !== undefined && timestamp >= lastFrame)
    frames.push({ atMs: timestamp - started, durationMs: timestamp - lastFrame, observedMs: frameTotals });
  lastFrame = timestamp;
  frameTotals = {};
}

export function captureDiagnosticInterval(at = performance.now()) {
  const interval = {
    fromMs: intervalStart - (started ?? intervalStart),
    toMs: at - (started ?? at),
    durationMs: Math.max(0, at - intervalStart),
    frames,
    slowFrames: frames.filter(frame => frame.durationMs > 1000 / 30),
    observedMs: totals,
    cacheInvalidations: cacheReasons,
    drawCalls,
    shaderProgramChanges: programChanges,
    disabledLayers: [...disabled],
    layerChanges: changes,
    layerObjects: layerObjectCounts(),
    renderer: readRenderer?.() ?? null,
    documentVisibility: typeof document === "undefined" ? null : document.visibilityState,
  };
  intervalStart = at;
  frames = [];
  totals = {};
  cacheReasons = {};
  changes = [];
  if (drawCalls !== null) drawCalls = 0;
  if (programChanges !== null) programChanges = 0;
  return interval;
}
export type DiagnosticInterval = ReturnType<typeof captureDiagnosticInterval>;
