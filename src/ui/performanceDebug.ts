import { measureDiagnostic } from "../debug/performanceDiagnostics";
import type { World } from "../simulation/model";
import {
  PERFORMANCE_DETAIL_FEATURES,
  performanceProfiler,
  type FeatureMetric,
  type PathReasonMetric,
  type PerformanceFeature,
  type PerformanceHistoryPoint,
  type PathReason,
} from "../debug/performanceProfiler";

const format = (value: number, digits = 1): string =>
  Number.isFinite(value) ? value.toFixed(digits).replace(".", ",") : "0";
const svgNumber = (value: number): string =>
  Number.isFinite(value) ? value.toFixed(2) : "0";
const TABLE_SCROLL_IDLE_MS = 700;

const FEATURE_LABELS: Record<PerformanceFeature, string> = {
  hunger: "Hunger / Nahrung",
  sleep: "Schlaf / Schlafplatz",
  movement: "Bewegung",
  movementArrival: "Bewegung: Ankunft/Reroute",
  transport: "Logistik / Transport",
  construction: "Baustellen",
  farm: "Farm / Felder",
  production: "Produktion",
  planningResourceCleanup: "Planung · Ressourcen-Cleanup",
  planningIdlePools: "Planung · wartende Berufe",
  planningDecisions: "Planung · Personenentscheidungen",
  resourceBlockingSync: "Sim · Ressourcen-Blocking",
  resourceOutputMigration: "Sim · Ressourcen-Output auf Boden",
  tickSnapshots: "Sim · Tick-Snapshots",
  resourceDepletion: "Sim · Ressourcen-Depletion",
  foodArrivals: "Sim · Nahrungs-Ankünfte",
  foodArrivalTargetLookup: "↳ Nahrung · Zielprüfung",
  foodArrivalConsumption: "↳ Nahrung · Essen + Rückkehr",
  xpResolution: "Sim · XP-Auswertung",
  technologyUnlocks: "Sim · Tech-Unlocks",
  workAreaSync: "Sim · Arbeitsbereiche synchronisieren",
  wildlife: "Sim · Wildlife-Bewegung",
  wildlifeBlockedSteps: "↳ Wildlife · blockierte Schritte",
  wildlifeReplans: "↳ Wildlife · Replans nach Blockade",
  wildlifePastureSearch: "↳ Wildlife · lokale Weidezielsuche",
  hunting: "Sim · Jagd / Tierprüfungen",
  livestockCaptureProximity: "Sim · Scout-Nutztier-Näheprüfung",
  renderWorld: "renderWorld",
  renderMapSignature: "↳ Render · Map-Signatur",
  renderMapDraw: "↳ Render · Map zeichnen",
  renderMapCache: "↳ Render · Map-Cache aktualisieren",
  renderBushSignature: "↳ Render · Busch-Signatur",
  renderBushDraw: "↳ Render · Büsche zeichnen",
  renderInventorySignature: "↳ Render · Inventar-Signatur",
  renderInventoryDraw: "↳ Render · Inventar zeichnen",
  renderPeople: "↳ Render · Personen",
  renderModalSync: "↳ Render · Auswahlmodus",
  overlayHunger: "Hunger-Overlay",
  overlayHungerStatus: "↳ Hunger-Overlay · Status",
  overlayHungerPosition: "↳ Hunger-Overlay · Position",
  overlayHungerVisual: "↳ Hunger-Overlay · Phaser-Updates",
  overlayBush: "Busch-Overlay",
  overlayWildlife: "Tier-Overlay",
};

const PATH_REASON_LABELS: Record<PathReason, string> = {
  hunger: "Hunger / Nahrung",
  sleep: "Schlaf / Schlafplatz",
  woodcutter: "Holzfäller",
  builder: "Bauarbeiter",
  logistics: "Träger / Versorgung",
  merchant: "Händler",
  farm: "Farm",
  family: "Familie / Wohnen",
  reroute: "Neuberechnung",
  other: "Sonstige",
};

const sparkline = (
  points: PerformanceHistoryPoint[],
  pick: (point: PerformanceHistoryPoint) => number,
): string => {
  const values = points.map(pick).map((value) => Number.isFinite(value) ? value : 0);
  const max = Math.max(1, ...values);
  const width = 180;
  const height = 46;
  const polyline = values
    .map((value, index) => {
      const x = values.length <= 1 ? 0 : (index / (values.length - 1)) * width;
      const y = height - (value / max) * height;
      return `${svgNumber(x)},${svgNumber(y)}`;
    })
    .join(" ");
  return `<svg class="perf-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${polyline}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" /></svg>`;
};

const metric = (label: string, value: string, detail: string): string =>
  `<div class="perf-metric"><small>${label}</small><strong>${value}</strong><span>${detail}</span></div>`;

const featureRow = (feature: FeatureMetric): string => {
  const perTick = feature.msPerTick > 0 ? format(feature.msPerTick, 4) : "–";
  return `<tr><td>${FEATURE_LABELS[feature.key]}</td><td>${format(feature.msPerSecond, 2)}</td><td>${perTick}</td><td>${format(feature.average, 3)}</td><td>${format(feature.p95, 3)}</td><td>${format(feature.callsPerSecond, 1)}</td><td>${feature.objectsPerSecond > 0 ? format(feature.objectsPerSecond, 0) : "–"}</td></tr>`;
};

const pathReasonRow = (reason: PathReasonMetric): string =>
  `<tr><td>${PATH_REASON_LABELS[reason.reason]}</td><td>${format(reason.msPerSecond, 2)}</td><td>${format(reason.callsPerSecond, 1)}</td><td>${format(reason.average, 3)}</td><td>${format(reason.p95, 3)}</td></tr>`;

type ScrollPosition = { left: number; top: number };

const tableScrollPositions = (container: HTMLElement): ScrollPosition[] =>
  Array.from(container.querySelectorAll<HTMLElement>(".perf-table-wrap")).map((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
  }));

const restoreTableScrollPositions = (
  container: HTMLElement,
  positions: ScrollPosition[],
): void => {
  const tables = container.querySelectorAll<HTMLElement>(".perf-table-wrap");
  positions.forEach((position, index) => {
    const table = tables[index];
    if (!table) return;
    table.scrollLeft = position.left;
    table.scrollTop = position.top;
  });
};

export function renderPerformanceDebug(container: HTMLElement, world: World): void {
  const scrollPositions = tableScrollPositions(container);
  const snapshot = performanceProfiler.snapshot();
  const activeBuildings = world.buildings.filter((building) => !building.retired);
  const fields = activeBuildings.filter((building) => building.kind === "field").length;
  const forests = world.naturalResources.filter((resource) => resource.kind === "forest" && !resource.depleted).length;
  const moving = world.people.filter((person) => person.path.length > 0).length;
  const trips = world.people.filter((person) => person.trip).length;
  const animals = world.animals ?? [];
  const livestock = animals.filter((animal) => animal.kind === "cow" || animal.kind === "sheep");
  const ownedLivestock = livestock.filter((animal) => animal.owner === "player").length;
  const animalGroups = world.animalGroups?.length ?? 0;
  const featuresByCost = [...snapshot.features].sort((a, b) => b.msPerSecond - a.msPerSecond);
  const visiblePathReasons = snapshot.pathReasons
    .filter((reason) => reason.count > 0)
    .sort((a, b) => b.msPerSecond - a.msPerSecond);

  const consumers = [
    ...snapshot.features
      .filter((feature) => !PERFORMANCE_DETAIL_FEATURES.has(feature.key))
      .map((feature) => ({
        label: FEATURE_LABELS[feature.key],
        ms: feature.msPerSecond,
      })),
    { label: "Sim Sonstiges", ms: snapshot.simulationOtherMsPerSecond },
  ].filter((consumer) => consumer.ms > 0.001).sort((a, b) => b.ms - a.ms);
  const measuredTotal = consumers.reduce((sum, consumer) => sum + consumer.ms, 0);
  const consumerSummary = consumers.slice(0, 5).map((consumer) => {
    const share = measuredTotal > 0 ? (consumer.ms / measuredTotal) * 100 : 0;
    return `<span><strong>${format(share, 0)} %</strong> ${consumer.label}</span>`;
  }).join("");

  container.innerHTML = `
    <div class="perf-grid">
      ${metric("FPS · 1 s", format(snapshot.fps1s, 0), `10 s Ø ${format(snapshot.fps10s, 1)}`)}
      ${metric("Frame", `${format(snapshot.frame.average, 2)} ms`, `p95 ${format(snapshot.frame.p95, 2)} · max ${format(snapshot.frame.max, 2)}`)}
      ${metric("Sim-Ticks/s", format(snapshot.ticksPerSecond, 0), `${snapshot.simulationRunning ? `${format(snapshot.simulationSpeed, 1)}×` : "pausiert"} · Rückstand ${format(snapshot.simulationBacklogMs, 1)} ms`)}
      ${metric("Sim-Tick", `${format(snapshot.tick.average, 3)} ms`, `p95 ${format(snapshot.tick.p95, 3)} · max ${format(snapshot.tick.max, 3)}`)}
      ${metric("Pathfinding", `${format(snapshot.path.total / 10, 2)} ms/s`, `${format(snapshot.pathCallsPerSecond, 1)} Suchen/s · p95 ${format(snapshot.path.p95, 3)} ms`)}
      ${metric("renderWorld", `${format(snapshot.render.average, 2)} ms`, `${format(snapshot.renderCallsPerSecond, 1)} Aufrufe/s · p95 ${format(snapshot.render.p95, 2)}`)}
      ${metric("Phaser-Step", `${format(snapshot.frameAttribution.phaserStep.average, 2)} ms`, `p95 ${format(snapshot.frameAttribution.phaserStep.p95, 2)} · max ${format(snapshot.frameAttribution.phaserStep.max, 2)}`)}
      ${metric("Phaser-Render", `${format(snapshot.frameAttribution.phaserRender.average, 2)} ms`, `p95 ${format(snapshot.frameAttribution.phaserRender.p95, 2)} · max ${format(snapshot.frameAttribution.phaserRender.max, 2)}`)}
      ${metric("Zwischen Frames", `${format(snapshot.frameAttribution.phaserInterFrameGap.average, 2)} ms`, `Browser/VSync · p95 ${format(snapshot.frameAttribution.phaserInterFrameGap.p95, 2)}`)}
      ${metric("RAF-Verzögerung", `${format(snapshot.frameAttribution.rafCallbackDelay.average, 2)} ms`, `p95 ${format(snapshot.frameAttribution.rafCallbackDelay.p95, 2)} · max ${format(snapshot.frameAttribution.rafCallbackDelay.max, 2)}`)}
    </div>
    <div class="perf-warning-row">
      <span>Frames &gt; 16,7 ms: <strong>${snapshot.slowFrames16}</strong> / 10 s</span>
      <span>Frames &gt; 33 ms: <strong>${snapshot.slowFrames33}</strong> / 10 s</span>
      <span>Sim erfasst: <strong>${format(snapshot.simulationAccountedMsPerSecond, 2)} ms/s</strong></span>
      <span>Sim Sonstiges: <strong>${format(snapshot.simulationOtherMsPerSecond, 2)} ms/s</strong></span>
    </div>
    <div class="perf-world">
      <span>Tiles <strong>${world.tiles.length}</strong></span>
      <span>Personen <strong>${world.people.length}</strong></span>
      <span>Gebäude <strong>${activeBuildings.length}</strong></span>
      <span>Felder <strong>${fields}</strong></span>
      <span>Wälder <strong>${forests}</strong></span>
      <span>laufend <strong>${moving}</strong></span>
      <span>Trips <strong>${trips}</strong></span>
      <span>Tiere <strong>${animals.length}</strong></span>
      <span>Herden <strong>${animalGroups}</strong></span>
      <span>Nutztiere <strong>${livestock.length}</strong></span>
      <span>Eigene Nutztiere <strong>${ownedLivestock}</strong></span>
    </div>
    <div class="perf-charts">
      <div><small>FPS · 30 s</small>${sparkline(snapshot.history, (point) => point.fps)}</div>
      <div><small>Framezeit · 30 s</small>${sparkline(snapshot.history, (point) => point.frameMs)}</div>
      <div><small>Sim-Tick · 30 s</small>${sparkline(snapshot.history, (point) => point.tickMs)}</div>
      <div><small>Pathfinding-Zeit/s · 30 s</small>${sparkline(snapshot.history, (point) => point.pathMs)}</div>
    </div>
    <div class="perf-section">
      <div class="perf-section-title"><strong>Top-Verbraucher</strong><small>Anteil an der gemessenen App-Zeit · Detailzeilen mit ↳ sind bereits im Eltern-Feature enthalten</small></div>
      <div class="perf-consumers">${consumerSummary || "<span>Noch keine Samples</span>"}</div>
    </div>
    <div class="perf-section">
      <div class="perf-section-title"><strong>Features · 10-s-Fenster</strong><small>ms/Tick normalisiert Simulationsarbeit über 0,5× bis 3× · ↳-Zeilen zerlegen ein Eltern-Feature und werden nicht doppelt summiert</small></div>
      <div class="perf-table-wrap"><table class="perf-table"><thead><tr><th>Feature</th><th>ms/s</th><th>ms/Tick</th><th>Ø ms</th><th>p95</th><th>Aufr./s</th><th>Obj./s</th></tr></thead><tbody>${featuresByCost.map(featureRow).join("")}</tbody></table></div>
    </div>
    <div class="perf-section">
      <div class="perf-section-title"><strong>Pathfinding nach Auslöser</strong><small>Nur Attribution; die Zeit nicht zusätzlich zu den Feature-Kosten addieren</small></div>
      <div class="perf-table-wrap"><table class="perf-table"><thead><tr><th>Auslöser</th><th>ms/s</th><th>Suchen/s</th><th>Ø ms</th><th>p95</th></tr></thead><tbody>${visiblePathReasons.length ? visiblePathReasons.map(pathReasonRow).join("") : "<tr><td colspan=\"5\">Noch keine Pfadsuchen</td></tr>"}</tbody></table></div>
    </div>`;
  restoreTableScrollPositions(container, scrollPositions);
}

export function installPerformanceDebugPanel(world: World): void {
  const panel = document.querySelector<HTMLElement>("#debug-panel");
  const header = panel?.querySelector<HTMLElement>(".debug-header");
  const cheatControls = panel?.querySelector<HTMLElement>(".debug-cheat-controls");
  if (!panel || !header || !cheatControls) return;

  header.querySelector("strong")!.textContent = "Debug / Performance";
  const container = document.createElement("section");
  container.id = "performance-debug";
  cheatControls.insertAdjacentElement("afterend", container);

  const people = document.querySelector<HTMLElement>("#people");
  if (people) {
    const heading = document.createElement("div");
    heading.className = "debug-subheading";
    heading.textContent = "Personen und Transportaufträge";
    people.insertAdjacentElement("beforebegin", heading);
  }

  let tablePointerActive = false;
  let tableRefreshBlockedUntil = 0;
  const isTableInteraction = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(".perf-table-wrap"));
  const blockMomentumRefresh = () => {
    tableRefreshBlockedUntil = performance.now() + TABLE_SCROLL_IDLE_MS;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!isTableInteraction(event.target)) return;
    tablePointerActive = true;
  };
  const onPointerRelease = () => {
    if (!tablePointerActive) return;
    tablePointerActive = false;
    blockMomentumRefresh();
  };
  const onTableScroll = (event: Event) => {
    if (!isTableInteraction(event.target)) return;
    blockMomentumRefresh();
  };

  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("scroll", onTableScroll, true);
  window.addEventListener("pointerup", onPointerRelease);
  window.addEventListener("pointercancel", onPointerRelease);

  const refresh = () => {
    if (panel.hidden) return;
    if (tablePointerActive || performance.now() < tableRefreshBlockedUntil) return;
    measureDiagnostic("debugPanelRefreshIncludingSnapshot", () => renderPerformanceDebug(container, world));
  };
  refresh();
  window.setInterval(refresh, 250);
}
