import Phaser from "phaser";
import type {
  BuildableBuildingKind,
  Building,
  BuildingId,
  Good,
  Hex,
  HouseLevel,
  Person,
  PlaceableBuildingKind,
  Tile,
  World,
} from "../simulation/model";
import { hexDistance, key, neighbors, same } from "../simulation/hex";
import { personWorldPosition } from "../simulation/movement";
import { personInsideBuilding } from "./personVisibility";
import { CONFIG } from "../simulation/scenario";
import { GOOD_ICONS } from "../icons";
import {
  buildingFootprint,
  canPlaceBuilding,
  footprintAt,
  footprintRing,
  upgradePlacementBlockers,
} from "../simulation/buildingPlacement";
import { HEX_RADIUS, nearestTileAtWorldPoint, pixel } from "./mapGeometry";
import { DESKTOP_TAP_MAX_DISTANCE, isWithinTapDistance } from "./mapInputGestures";
import {
  WAYPOST_MIN_DISTANCE,
  WAYPOST_ORIENTATION_RADIUS,
  canPlaceWaypost,
  wayposts,
} from "../simulation/wayposts";
import { buildingVisualAnchor } from "../buildings/buildingDefinitionRegistry";
import {
  palisadeAt,
  palisadePlanningTileAvailable,
  planPalisadePath,
} from "../simulation/palisades";

const TEXT_RESOLUTION = 3;
const MIN_FOREST_ALPHA = 0.35;
const MIN_CAMERA_ZOOM = 0.7;
const MAX_CAMERA_ZOOM = 10;
const WHEEL_ZOOM_SENSITIVITY = 0.0015;
const TARGET_MODE_DIM_ALPHA = 0.22;
const BUILDING_SELECTED_EVENT = "poc-building-selected";
const BUILDING_SELECTION_REQUESTED_EVENT = "poc-building-selection-requested";
const SELECTION_CLEARED_EVENT = "poc-building-selection-cleared";
const MERCHANT_TARGET_MODE_EVENT = "poc-merchant-target-mode";
const BUILD_MODE_EVENT = "poc-build-mode";
const BUILD_POSITION_SELECTED_EVENT = "poc-build-position-selected";
const WAYPOST_SELECTED_EVENT = "poc-waypost-selected";
const UPGRADE_PREVIEW_EVENT = "poc-upgrade-preview";

const colors = {
  grass: 0x526b42,
  road: 0xc0a375,
  forest: 0x3f623d,
  field: 0x8a6f3f,
  mountain: 0x727b72,
  river: 0x43879a,
  building: 0xe6ce94,
};
const goodColors: Record<Good, number> = {
  wood: 0x6f4a2d,
  plank: 0xd4a763,
  woodenTool: 0xc8d8d0,
  wheat: 0xe3c766,
  flour: 0xf0e4c8,
  water: 0x77b9d4,
  bread: 0xb8793d,
  fish: 0x6fa7b8,
  meat: 0xb85f55,
  leather: 0x8a5a3b,
  wool: 0xe8e3d7,
  shoes: 0x6f513b,
  clay: 0x9b6a4d,
  rubble: 0x8b8f8c,
  brick: 0xb55d42,
  stoneBlock: 0xc8c8bd,
  roofTile: 0xc56f4a,
  mead: 0xc19a50,
  marble: 0xe7e2d8,
};

type PointerPosition = { x: number; y: number };
type CameraSnapshot = { scrollX: number; scrollY: number; zoom: number };
type MerchantTargetModeDetail = { active: boolean; sourceId?: BuildingId };
type BuildPlacementKind = PlaceableBuildingKind | "waypost" | "palisade";
type BuildModeDetail = { active: boolean; kind?: BuildPlacementKind; houseLevel?: HouseLevel };
type UpgradePreviewDetail = { active: boolean; buildingId?: BuildingId; targetKind?: PlaceableBuildingKind; targetLevel?: number };
type WorldBounds = { minX: number; maxX: number; minY: number; maxY: number };

const underConstruction = (b: Building): boolean =>
  Boolean(b.construction && !b.construction.complete);

const hexArea = (center: Hex, radius: number): Hex[] => {
  const cells: Hex[] = [];
  for (let dq = -radius; dq <= radius; dq += 1) {
    const minDr = Math.max(-radius, -dq - radius);
    const maxDr = Math.min(radius, -dq + radius);
    for (let dr = minDr; dr <= maxDr; dr += 1)
      cells.push({ q: center.q + dq, r: center.r + dr });
  }
  return cells;
};

export class MainScene extends Phaser.Scene {
  private mapGraphics?: Phaser.GameObjects.Graphics;
  private mapLabels?: Phaser.GameObjects.Container;
  private markers?: Phaser.GameObjects.Container;
  private targetModeOverlay?: Phaser.GameObjects.Graphics;
  private targetModeHighlights?: Phaser.GameObjects.Container;
  private activePointers = new Map<number, PointerPosition>();
  private pointerDown = new Map<number, PointerPosition>();
  private selectedBuildingId?: BuildingId;
  private selectedTile?: Hex;
  private merchantTargetSourceId?: BuildingId;
  private cameraBeforeMerchantTarget?: CameraSnapshot;
  private buildKind?: BuildPlacementKind;
  private buildHouseLevel?: HouseLevel;
  private buildHover?: Hex;
  private buildPositionChosen = false;
  private palisadeStart?: Hex;
  private upgradePreview?: { buildingId: BuildingId; targetKind: PlaceableBuildingKind; targetLevel: number };
  private cachedWorldBounds?: WorldBounds;

  constructor(private world: World) {
    super("main");
  }

  create(): void {
    this.mapGraphics = this.add.graphics();
    this.mapLabels = this.add.container(0, 0);
    this.markers = this.add.container(0, 0);
    this.targetModeOverlay = this.add.graphics();
    this.targetModeHighlights = this.add.container(0, 0);
    this.setupCameraControls();

    const clearSelection = () => {
      this.selectedBuildingId = undefined;
      this.selectedTile = undefined;
      this.renderWorld();
    };
    const selectRequestedBuilding = (event: Event) => {
      const detail = (event as CustomEvent<{ id: BuildingId; focus?: boolean }>).detail;
      this.selectedBuildingId = detail.id;
      this.selectedTile = undefined;
      if (detail.focus) {
        const building = this.world.buildings.find((candidate) => candidate.id === detail.id && !candidate.retired);
        if (building) {
          const position = pixel(building.position);
          this.cameras.main.centerOn(position.x, position.y);
        }
      }
      this.renderWorld();
    };
    const setMerchantTargetMode = (event: Event) => {
      const detail = (event as CustomEvent<MerchantTargetModeDetail>).detail;
      const camera = this.cameras.main;
      if (detail.active && detail.sourceId) {
        if (!this.merchantTargetSourceId) {
          this.cameraBeforeMerchantTarget = {
            scrollX: camera.scrollX,
            scrollY: camera.scrollY,
            zoom: camera.zoom,
          };
        }
        this.merchantTargetSourceId = detail.sourceId;
      } else {
        this.merchantTargetSourceId = undefined;
        if (this.cameraBeforeMerchantTarget) {
          camera.setZoom(this.cameraBeforeMerchantTarget.zoom);
          camera.setScroll(
            this.cameraBeforeMerchantTarget.scrollX,
            this.cameraBeforeMerchantTarget.scrollY,
          );
          this.cameraBeforeMerchantTarget = undefined;
        }
      }
      this.renderWorld();
    };
    const setUpgradePreview = (event: Event) => {
      const detail = (event as CustomEvent<UpgradePreviewDetail>).detail;
      this.upgradePreview = detail.active && detail.buildingId && detail.targetKind
        ? {
            buildingId: detail.buildingId,
            targetKind: detail.targetKind,
            targetLevel: detail.targetLevel ?? 1,
          }
        : undefined;
      this.renderWorld();
    };
    const setBuildMode = (event: Event) => {
      const detail = (event as CustomEvent<BuildModeDetail>).detail;
      this.buildKind = detail.active ? detail.kind : undefined;
      this.buildHouseLevel = detail.active ? detail.houseLevel : undefined;
      this.buildHover = undefined;
      this.buildPositionChosen = false;
      this.palisadeStart = undefined;
      this.selectedBuildingId = undefined;
      this.selectedTile = undefined;
      this.renderWorld();
    };

    window.addEventListener(SELECTION_CLEARED_EVENT, clearSelection);
    window.addEventListener(BUILDING_SELECTION_REQUESTED_EVENT, selectRequestedBuilding);
    window.addEventListener(MERCHANT_TARGET_MODE_EVENT, setMerchantTargetMode);
    window.addEventListener(BUILD_MODE_EVENT, setBuildMode);
    window.addEventListener(UPGRADE_PREVIEW_EVENT, setUpgradePreview);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener(SELECTION_CLEARED_EVENT, clearSelection);
      window.removeEventListener(BUILDING_SELECTION_REQUESTED_EVENT, selectRequestedBuilding);
      window.removeEventListener(MERCHANT_TARGET_MODE_EVENT, setMerchantTargetMode);
      window.removeEventListener(BUILD_MODE_EVENT, setBuildMode);
      window.removeEventListener(UPGRADE_PREVIEW_EVENT, setUpgradePreview);
    });
    this.renderWorld();
  }

  private clampZoom(zoom: number): number {
    return Phaser.Math.Clamp(zoom, MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM);
  }

  private zoomAt(screenX: number, screenY: number, zoom: number): void {
    const camera = this.cameras.main;
    const worldBefore = camera.getWorldPoint(screenX, screenY);
    camera.setZoom(this.clampZoom(zoom));
    const worldAfter = camera.getWorldPoint(screenX, screenY);
    camera.scrollX += worldBefore.x - worldAfter.x;
    camera.scrollY += worldBefore.y - worldAfter.y;
  }

  private hexPoints(position: Hex): Phaser.Math.Vector2[] {
    const { x, y } = pixel(position);
    return Array.from({ length: 6 }, (_, i) => new Phaser.Math.Vector2(
      x + HEX_RADIUS * Math.cos(((60 * i - 30) * Math.PI) / 180),
      y + HEX_RADIUS * Math.sin(((60 * i - 30) * Math.PI) / 180),
    ));
  }

  private worldBounds(): WorldBounds {
    if (this.cachedWorldBounds) return this.cachedWorldBounds;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const tile of this.world.tiles) {
      const point = pixel(tile);
      minX = Math.min(minX, point.x);
      maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y);
      maxY = Math.max(maxY, point.y);
    }
    this.cachedWorldBounds = {
      minX: minX - HEX_RADIUS * 2,
      maxX: maxX + HEX_RADIUS * 2,
      minY: minY - HEX_RADIUS * 2,
      maxY: maxY + HEX_RADIUS * 2,
    };
    return this.cachedWorldBounds;
  }

  private nearestTileAtScreenPoint(screenX: number, screenY: number): Tile | undefined {
    const worldPoint = this.cameras.main.getWorldPoint(screenX, screenY);
    return nearestTileAtWorldPoint(this.world.tiles, worldPoint.x, worldPoint.y);
  }

  private emitBuildPosition(): void {
    if (!this.buildHover) return;
    window.dispatchEvent(new CustomEvent(BUILD_POSITION_SELECTED_EVENT, {
      detail: { position: { ...this.buildHover }, chosen: this.buildPositionChosen },
    }));
  }

  private updateBuildHover(screenX: number, screenY: number, notify = false): void {
    if (!this.buildKind) return;
    const tile = this.nearestTileAtScreenPoint(screenX, screenY);
    const next = tile ? { q: tile.q, r: tile.r } : undefined;
    if ((!next && !this.buildHover) || (next && this.buildHover && same(next, this.buildHover))) return;
    this.buildHover = next;
    if (notify) this.emitBuildPosition();
    this.renderWorld();
  }

  private selectAtScreenPoint(screenX: number, screenY: number): void {
    if (this.buildKind) {
      if (this.buildKind === "palisade" && !this.palisadeStart) {
        const tile = this.nearestTileAtScreenPoint(screenX, screenY);
        if (!tile) return;
        this.buildHover = { q: tile.q, r: tile.r };
        const validStart = palisadePlanningTileAvailable(this.world, this.buildHover);
        this.buildPositionChosen = validStart;
        if (validStart) this.palisadeStart = { ...this.buildHover };
        this.emitBuildPosition();
        this.renderWorld();
        return;
      }
      this.buildPositionChosen = true;
      this.updateBuildHover(screenX, screenY, true);
      return;
    }

    const worldPoint = this.cameras.main.getWorldPoint(screenX, screenY);
    const candidate = this.world.buildings
      .filter((building) => !building.retired && building.kind !== "field")
      .map((building) => ({
        building,
        distance: Math.min(...buildingFootprint(building).map((position) =>
          Phaser.Math.Distance.Between(
            worldPoint.x,
            worldPoint.y,
            pixel(position).x,
            pixel(position).y,
          ),
        )),
      }))
      .filter(({ distance }) => distance <= Math.max(7, HEX_RADIUS + 4))
      .sort((a, b) => a.distance - b.distance)[0];

    if (this.merchantTargetSourceId) {
      if (
        candidate?.building.kind === "warehouse" &&
        !underConstruction(candidate.building) &&
        candidate.building.id !== this.merchantTargetSourceId
      ) {
        window.dispatchEvent(new CustomEvent(BUILDING_SELECTED_EVENT, {
          detail: { id: candidate.building.id },
        }));
      }
      return;
    }

    const waypostCandidate = wayposts(this.world)
      .map((waypost) => ({
        waypost,
        distance: Phaser.Math.Distance.Between(
          worldPoint.x,
          worldPoint.y,
          pixel(waypost.position).x,
          pixel(waypost.position).y,
        ),
      }))
      .filter(({ distance }) => distance <= Math.max(7, HEX_RADIUS + 4))
      .sort((a, b) => a.distance - b.distance)[0];

    if (waypostCandidate && (!candidate || waypostCandidate.distance < candidate.distance)) {
      this.selectedBuildingId = undefined;
      this.selectedTile = undefined;
      this.renderWorld();
      window.dispatchEvent(new CustomEvent(WAYPOST_SELECTED_EVENT, {
        detail: { id: waypostCandidate.waypost.id },
      }));
      return;
    }

    if (candidate) {
      this.selectedBuildingId = candidate.building.id;
      this.selectedTile = undefined;
      this.renderWorld();
      window.dispatchEvent(new CustomEvent(BUILDING_SELECTED_EVENT, {
        detail: { id: candidate.building.id },
      }));
      return;
    }

    window.dispatchEvent(new CustomEvent(SELECTION_CLEARED_EVENT));
  }

  private isTouch(pointer: Phaser.Input.Pointer): boolean {
    return typeof TouchEvent !== "undefined" && pointer.event instanceof TouchEvent;
  }

  private setupCameraControls(): void {
    this.input.addPointer(2);
    const canvas = this.game.canvas;
    const preventCanvasWheel = (event: WheelEvent) => event.preventDefault();
    canvas.addEventListener("wheel", preventCanvasWheel, { passive: false });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      canvas.removeEventListener("wheel", preventCanvasWheel);
    });

    this.input.on("wheel", (
      pointer: Phaser.Input.Pointer,
      _over: Phaser.GameObjects.GameObject[],
      _dx: number,
      deltaY: number,
    ) => {
      this.zoomAt(
        pointer.x,
        pointer.y,
        this.cameras.main.zoom * Math.exp(-deltaY * WHEEL_ZOOM_SENSITIVITY),
      );
      if (this.buildKind && this.buildPositionChosen)
        this.updateBuildHover(pointer.x, pointer.y, true);
    });

    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => {
      const position = { x: pointer.x, y: pointer.y };
      this.activePointers.set(pointer.id, position);
      this.pointerDown.set(pointer.id, position);
    });

    this.input.on("pointermove", (pointer: Phaser.Input.Pointer) => {
      const previous = this.activePointers.get(pointer.id);
      if (!previous) {
        if (this.buildKind && this.buildPositionChosen && !this.isTouch(pointer))
          this.updateBuildHover(pointer.x, pointer.y, true);
        return;
      }
      const oldPositions = [...this.activePointers.values()];
      this.activePointers.set(pointer.id, { x: pointer.x, y: pointer.y });
      const newPositions = [...this.activePointers.values()];
      const camera = this.cameras.main;
      if (oldPositions.length >= 2 && newPositions.length >= 2) {
        const [oldA, oldB] = oldPositions;
        const [newA, newB] = newPositions;
        if (!oldA || !oldB || !newA || !newB) return;
        const oldDistance = Phaser.Math.Distance.Between(oldA.x, oldA.y, oldB.x, oldB.y);
        const newDistance = Phaser.Math.Distance.Between(newA.x, newA.y, newB.x, newB.y);
        if (oldDistance <= 0) return;
        const oldCenter = { x: (oldA.x + oldB.x) / 2, y: (oldA.y + oldB.y) / 2 };
        const newCenter = { x: (newA.x + newB.x) / 2, y: (newA.y + newB.y) / 2 };
        const anchorWorld = camera.getWorldPoint(oldCenter.x, oldCenter.y);
        camera.setZoom(this.clampZoom(camera.zoom * (newDistance / oldDistance)));
        const movedAnchorWorld = camera.getWorldPoint(newCenter.x, newCenter.y);
        camera.scrollX += anchorWorld.x - movedAnchorWorld.x;
        camera.scrollY += anchorWorld.y - movedAnchorWorld.y;
        return;
      }
      if (newPositions.length === 1) {
        camera.scrollX -= (pointer.x - previous.x) / camera.zoom;
        camera.scrollY -= (pointer.y - previous.y) / camera.zoom;
      }
      if (this.buildKind && this.buildPositionChosen && !this.isTouch(pointer))
        this.updateBuildHover(pointer.x, pointer.y, true);
    });

    const releasePointer = (pointer: Phaser.Input.Pointer) => {
      const start = this.pointerDown.get(pointer.id);
      const wasSinglePointer = this.activePointers.size === 1;
      this.activePointers.delete(pointer.id);
      this.pointerDown.delete(pointer.id);
      if (
        start &&
        wasSinglePointer &&
        isWithinTapDistance(start, { x: pointer.x, y: pointer.y }, DESKTOP_TAP_MAX_DISTANCE)
      ) {
        this.selectAtScreenPoint(pointer.x, pointer.y);
      }
    };
    this.input.on("pointerup", releasePointer);
    this.input.on("pointerupoutside", releasePointer);
  }

  private drawTree(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    alpha = 1,
  ): void {
    g.fillStyle(0x29452f, alpha);
    g.fillTriangle(x - 4, y + 4, x, y - 6, x + 4, y + 4);
    g.fillStyle(0x5b442d, alpha);
    g.fillRect(x - 1, y + 3, 2, 4);
  }

  private drawField(g: Phaser.GameObjects.Graphics, tile: Tile, x: number, y: number): void {
    const field = this.world.buildings.find(
      (b) => b.kind === "field" && !b.retired && same(b.position, tile),
    );
    if (!field) return;
    const stage = field.fieldStage ?? 1;
    const stalks = stage;
    g.lineStyle(1, 0xe4cf77, 0.9);
    for (let i = 0; i < stalks; i += 1) {
      const ox = (i - (stalks - 1) / 2) * 3;
      g.lineBetween(x + ox, y + 5, x + ox, y - 2 - stage);
    }
  }

  private buildingLabel(b: Building): string {
    if (b.kind === "hq") return "HQ";
    const prefix = underConstruction(b) ? "BAU: " : "";
    if (b.kind === "farm") return `${prefix}FARM`;
    if (b.kind === "sawmill") return `${prefix}SÄGEWERK`;
    if (b.kind === "carpenter") return `${prefix}SCHREINEREI`;
    if (b.kind === "mill") return `${prefix}MÜHLE`;
    if (b.kind === "bakery") return `${prefix}BÄCKEREI`;
    if (b.kind === "well") return `${prefix}BRUNNEN`;
    if (b.kind === "warehouse") return `${prefix}LAGER`;
    return `${prefix}${b.name.toUpperCase()}`;
  }

  private personMarker(p: Person): string {
    if (p.ageStage === "child")
      return p.bornAtTick !== undefined && this.world.round - p.bornAtTick < 150 * CONFIG.simulationHz
        ? "👶"
        : "🧒";
    if (p.woodcutter) return "🪓";
    if (p.fisher) return "🎣";
    if (p.hunter) return "🏹";
    if (p.extractor === "clay") return "🟤";
    if (p.extractor === "stone") return "⛏️";
    if (p.builder) return "🔨";
    if (p.assignment?.role === "merchant") return "🧭";
    if (p.assignment?.role === "carrier") return "📦";
    if (p.assignment?.role === "worker") {
      const workplace = this.world.buildings.find((b) => b.id === p.assignment!.building);
      if (workplace?.kind === "farm") return "🌾";
      if (workplace?.kind === "mill") return "⚙️";
      if (workplace?.kind === "bakery") return "🍞";
      if (workplace?.kind === "sawmill") return "🪵";
      if (workplace?.kind === "carpenter") return "🛠️";
      if (workplace?.kind === "pottery" || workplace?.kind === "pottery2") return "🧱";
      if (workplace?.kind === "stonemason" || workplace?.kind === "stonemason2") return "🪨";
    }
    return "👤";
  }

  private drawMap(): void {
    if (!this.mapGraphics || !this.mapLabels) return;
    const g = this.mapGraphics;
    g.clear();
    this.mapLabels.removeAll(true);

    const resourceByPosition = new Map(
      this.world.naturalResources
        .filter((resource) => !resource.depleted)
        .map((resource) => [key(resource.position), resource]),
    );

    for (const tile of this.world.tiles) {
      const { x, y } = pixel(tile);
      const points = this.hexPoints(tile);
      g.fillStyle(colors[tile.terrain]);
      g.fillPoints(points, true);

      if (this.selectedTile && same(tile, this.selectedTile)) {
        g.lineStyle(1.5, 0xf4e5a4, 0.95);
        g.strokePoints(points, true);
      }

      const resource = resourceByPosition.get(key(tile));
      if (resource?.kind === "forest") {
        const alpha = Math.max(MIN_FOREST_ALPHA, resource.remaining / CONFIG.forestYield);
        this.drawTree(g, x, y, alpha);
      } else if (resource?.kind === "clay") {
        g.fillStyle(0x9b6a4d, 0.95);
        g.fillCircle(x - 3, y + 1, 4);
        g.fillCircle(x + 3, y + 2, 3);
      } else if (resource?.kind === "stone") {
        g.fillStyle(0xaeb3af, 0.95);
        g.fillTriangle(x - 6, y + 5, x - 1, y - 4, x + 3, y + 5);
        g.fillTriangle(x, y + 5, x + 5, y - 2, x + 7, y + 5);
      }
      if (tile.terrain === "field") this.drawField(g, tile, x, y);
    }

    const completedPalisades = new Set(
      this.world.buildings
        .filter((building) =>
          !building.retired &&
          building.kind === "palisade" &&
          building.construction?.complete
        )
        .map((building) => key(building.position)),
    );
    const reservedPalisadeIds = new Set(
      this.world.people
        .filter((person) => person.builder && person.assignment?.role === "builder")
        .map((person) => person.assignment!.building),
    );

    for (const b of this.world.buildings.filter(
      (building) => !building.retired && building.kind !== "field",
    )) {
      const { x, y } = pixel(b.position);
      if (b.kind === "palisade") {
        const complete = Boolean(b.construction?.complete);
        g.lineStyle(complete ? 2 : 1.4, complete ? 0x5b3b22 : 0x9a7650, complete ? 1 : 0.65);
        g.lineBetween(x, y + 5, x, y - 9);
        g.fillStyle(complete ? 0x6f4a2d : 0xb99a78, complete ? 1 : 0.65);
        g.fillTriangle(x - 2.5, y - 8, x, y - 12, x + 2.5, y - 8);
        if (complete) {
          for (const neighbor of neighbors(b.position)) {
            if (!completedPalisades.has(key(neighbor)) || key(b.position) > key(neighbor)) continue;
            const target = pixel(neighbor);
            g.lineStyle(1.8, 0x6f4a2d, 0.95);
            g.lineBetween(x, y - 3, target.x, target.y - 3);
            g.lineStyle(1.2, 0x8a5b32, 0.9);
            g.lineBetween(x, y + 1, target.x, target.y + 1);
          }
        }
        if (!complete && reservedPalisadeIds.has(b.id)) {
          g.lineStyle(0.9, 0x2f67c7, 1);
          g.lineBetween(x + 3, y - 5, x + 3, y - 14);
          g.fillStyle(0x3f7de0, 1);
          g.fillTriangle(x + 3, y - 14, x + 9, y - 11, x + 3, y - 8);
        }
        if (b.id === this.selectedBuildingId) {
          g.lineStyle(1, 0xf4e5a4, 0.95);
          g.strokePoints(this.hexPoints(b.position), true);
        }
        continue;
      }
      this.mapLabels.add(this.add.text(x, y - 7, this.buildingLabel(b), {
        fontFamily: "system-ui",
        fontSize: "7px",
        fontStyle: "bold",
        color: "#203226",
      }).setResolution(TEXT_RESOLUTION).setOrigin(0.5));
      if (underConstruction(b)) {
        g.lineStyle(2, 0x785d3e, 0.95);
        g.strokeRect(x - 6, y - 18, 12, 8);
        g.lineBetween(x - 6, y - 18, x + 6, y - 10);
        g.lineBetween(x + 6, y - 18, x - 6, y - 10);
      } else {
        g.fillStyle(0x785d3e);
        g.fillRect(x - 4, y - 14, 8, 5);
        g.fillTriangle(x - 6, y - 14, x, y - 19, x + 6, y - 14);
      }
      if (b.id === this.selectedBuildingId) {
        for (const occupied of buildingFootprint(b)) {
          g.lineStyle(1, 0xf4e5a4, 0.95);
          g.strokePoints(this.hexPoints(occupied), true);
        }
      }
    }
  }

  private drawSlots(
    g: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    count: number,
    capacity: number,
    good: Good,
    columns: number,
  ): void {
    const size = 2;
    const gap = 1;
    for (let i = 0; i < capacity; i += 1) {
      const sx = x + (i % columns) * (size + gap);
      const sy = y + Math.floor(i / columns) * (size + gap);
      if (i < count) {
        g.fillStyle(goodColors[good], 1);
        g.fillRect(sx, sy, size, size);
      }
      g.lineStyle(1, 0x21372a, 0.8);
      g.strokeRect(sx, sy, size, size);
    }
  }

  private drawModalMapMode(): void {
    if (!this.targetModeOverlay || !this.targetModeHighlights) return;
    this.targetModeOverlay.clear();
    this.targetModeHighlights.removeAll(true);
    if (!this.merchantTargetSourceId && !this.buildKind && !this.upgradePreview) return;

    const bounds = this.worldBounds();
    this.targetModeOverlay.fillStyle(0x102018, TARGET_MODE_DIM_ALPHA);
    this.targetModeOverlay.fillRect(
      bounds.minX,
      bounds.minY,
      bounds.maxX - bounds.minX,
      bounds.maxY - bounds.minY,
    );

    const highlights = this.add.graphics();
    this.targetModeHighlights.add(highlights);

    if (this.buildKind) {
      if (!this.buildHover) return;
      if (this.buildKind === "palisade") {
        const hoverValid = palisadePlanningTileAvailable(this.world, this.buildHover);
        const path = this.palisadeStart
          ? planPalisadePath(this.world, this.palisadeStart, this.buildHover)
          : hoverValid
            ? [this.buildHover]
            : [];

        if (!hoverValid) {
          highlights.fillStyle(0xe18b7d, 0.52);
          highlights.fillPoints(this.hexPoints(this.buildHover), true);
        }

        for (let i = 0; i < path.length; i += 1) {
          const position = path[i]!;
          const existing = Boolean(palisadeAt(this.world, position));
          highlights.fillStyle(existing ? 0x89aee8 : 0xc99555, existing ? 0.28 : 0.48);
          highlights.fillPoints(this.hexPoints(position), true);
          const point = pixel(position);
          if (!existing) {
            highlights.lineStyle(1.35, 0x5b3b22, 0.95);
            highlights.lineBetween(point.x, point.y + 4, point.x, point.y - 8);
          } else {
            highlights.lineStyle(0.9, 0x8fc1ff, 0.95);
            highlights.strokePoints(this.hexPoints(position), true);
          }
          if (i > 0) {
            const before = pixel(path[i - 1]!);
            highlights.lineStyle(1.6, existing ? 0x6e91c7 : 0x6f4a2d, 0.9);
            highlights.lineBetween(before.x, before.y - 2, point.x, point.y - 2);
          }
        }
        return;
      }
      if (this.buildKind === "waypost") {
        const valid = canPlaceWaypost(this.world, this.buildHover);
        const orientationRadius = Math.floor(WAYPOST_ORIENTATION_RADIUS);
        const minDistanceRadius = Math.ceil(WAYPOST_MIN_DISTANCE);
        highlights.fillStyle(valid ? 0xb8e69f : 0xe18b7d, 0.13);
        for (const position of hexArea(this.buildHover, orientationRadius))
          highlights.fillPoints(this.hexPoints(position), true);

        highlights.lineStyle(0.85, valid ? 0xf8e8aa : 0xe18b7d, 0.8);
        for (const position of hexArea(this.buildHover, orientationRadius))
          if (hexDistance(this.buildHover, position) === orientationRadius)
            highlights.strokePoints(this.hexPoints(position), true);

        highlights.lineStyle(0.65, 0xd6b24a, 0.55);
        for (const post of wayposts(this.world))
          for (const position of hexArea(post.position, minDistanceRadius))
            if (hexDistance(post.position, position) === minDistanceRadius)
              highlights.strokePoints(this.hexPoints(position), true);

        const anchor = pixel(this.buildHover);
        highlights.lineStyle(1.2, 0x5b442d, 0.9);
        highlights.lineBetween(anchor.x, anchor.y + 2.5, anchor.x, anchor.y - 12);
        highlights.fillStyle(0xc7964f, 0.95);
        highlights.fillTriangle(
          anchor.x,
          anchor.y - 11,
          anchor.x + 7,
          anchor.y - 8,
          anchor.x,
          anchor.y - 5,
        );
        return;
      }
      const buildLevel = this.buildKind === "house" ? (this.buildHouseLevel ?? 1) : 1;
      const valid = canPlaceBuilding(
        this.world,
        this.buildHover,
        this.buildKind,
        this.buildKind === "house" ? { houseLevel: buildLevel as HouseLevel } : undefined,
      );
      const footprint = footprintAt(this.buildKind, this.buildHover, buildLevel);
      for (const position of footprint) {
        highlights.fillStyle(valid ? 0xb8e69f : 0xe18b7d, 0.48);
        highlights.fillPoints(this.hexPoints(position), true);
      }
      for (const position of footprintRing(footprint)) {
        highlights.lineStyle(0.75, valid ? 0xf8e8aa : 0xe18b7d, 0.5);
        highlights.strokePoints(this.hexPoints(position), true);
      }
      const anchor = pixel(this.buildHover);
      highlights.fillStyle(0x785d3e, 0.8);
      highlights.fillRect(anchor.x - 5, anchor.y - 14, 10, 5);
      highlights.fillTriangle(
        anchor.x - 7,
        anchor.y - 14,
        anchor.x,
        anchor.y - 21,
        anchor.x + 7,
        anchor.y - 14,
      );
      return;
    }

    if (this.upgradePreview) {
      const source = this.world.buildings.find(
        (candidate) => candidate.id === this.upgradePreview!.buildingId && !candidate.retired,
      );
      if (!source) return;
      const anchor = buildingVisualAnchor(source);
      const footprint = footprintAt(
        this.upgradePreview.targetKind,
        anchor,
        this.upgradePreview.targetLevel,
      );
      const blockers = upgradePlacementBlockers(this.world, source);
      const blockedPositions = new Set(blockers.map((blocker) => key(blocker.position)));

      for (const position of footprint) {
        highlights.fillStyle(blockedPositions.has(key(position)) ? 0xe18b7d : 0xb8e69f, 0.48);
        highlights.fillPoints(this.hexPoints(position), true);
      }
      for (const position of footprintRing(footprint)) {
        highlights.lineStyle(0.75, blockedPositions.has(key(position)) ? 0xe18b7d : 0xf8e8aa, 0.5);
        highlights.strokePoints(this.hexPoints(position), true);
      }
      for (const blocker of blockers) {
        highlights.fillStyle(0xe05252, 0.72);
        highlights.fillPoints(this.hexPoints(blocker.position), true);
      }
      return;
    }

    for (const warehouse of this.world.buildings.filter(
      (b) =>
        !b.retired &&
        b.kind === "warehouse" &&
        !underConstruction(b) &&
        b.id !== this.merchantTargetSourceId,
    )) {
      for (const occupied of buildingFootprint(warehouse)) {
        highlights.fillStyle(0xf5e8b8, 0.18);
        highlights.fillPoints(this.hexPoints(occupied), true);
      }
      const { x, y } = pixel(warehouse.position);
      this.targetModeHighlights.add(this.add.text(x, y - 7, "LAGER", {
        fontFamily: "system-ui",
        fontSize: "7px",
        fontStyle: "bold",
        color: "#fff4bf",
        backgroundColor: "#314333",
      }).setResolution(TEXT_RESOLUTION).setOrigin(0.5));
    }
  }

  async captureSettlementThumbnail(): Promise<string> {
    const camera = this.cameras.main;
    const previous: CameraSnapshot = {
      scrollX: camera.scrollX,
      scrollY: camera.scrollY,
      zoom: camera.zoom,
    };
    const buildings = this.world.buildings.filter(
      (building) => !building.retired && building.kind !== "field",
    );

    try {
      if (buildings.length > 0) {
        const points = buildings.flatMap((building) =>
          buildingFootprint(building).map((position) => pixel(position)),
        );
        let minX = Math.min(...points.map((point) => point.x));
        let maxX = Math.max(...points.map((point) => point.x));
        let minY = Math.min(...points.map((point) => point.y));
        let maxY = Math.max(...points.map((point) => point.y));

        const width = Math.max(120, maxX - minX);
        const height = Math.max(90, maxY - minY);
        const paddingX = Math.max(28, width * 0.15);
        const paddingTop = Math.max(52, height * 0.18);
        const paddingBottom = Math.max(24, height * 0.12);
        minX -= paddingX;
        maxX += paddingX;
        minY -= paddingTop;
        maxY += paddingBottom;

        const fitWidth = Math.max(1, maxX - minX);
        const fitHeight = Math.max(1, maxY - minY);
        // Fit the settlement into the landscape crop, not the whole screen.
        // Portrait devices would otherwise save a tiny village with large margins.
        const previewAspect = 16 / 9;
        const cropWidth = Math.min(camera.width, camera.height * previewAspect);
        const cropHeight = Math.min(camera.height, camera.width / previewAspect);
        const fitZoom = Math.min(
          cropWidth / fitWidth,
          cropHeight / fitHeight,
        ) * 0.92;
        camera.setZoom(Phaser.Math.Clamp(fitZoom, 0.12, MAX_CAMERA_ZOOM));
        camera.centerOn((minX + maxX) / 2, (minY + maxY) / 2);
      }

      this.renderWorld();
      await new Promise<void>((resolve) =>
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve())),
      );

      const source = await new Promise<CanvasImageSource>((resolve) => {
        const renderer = this.game.renderer as unknown as {
          snapshot?: (callback: (image: CanvasImageSource) => void) => void;
        };
        if (!renderer.snapshot) {
          resolve(this.game.canvas);
          return;
        }
        try {
          renderer.snapshot(resolve);
        } catch {
          resolve(this.game.canvas);
        }
      });

      const sourceWidth = Math.max(1, this.game.canvas.width);
      const sourceHeight = Math.max(1, this.game.canvas.height);
      // Crop the rendered viewport centrally to 16:9 before resizing.
      // This preserves the original proportions without stretching or clipping
      // the settlement, because the camera was fitted to this crop above.
      const previewAspect = 16 / 9;
      const cropWidth = Math.min(sourceWidth, sourceHeight * previewAspect);
      const cropHeight = cropWidth / previewAspect;
      const cropX = (sourceWidth - cropWidth) / 2;
      const cropY = (sourceHeight - cropHeight) / 2;
      const thumbnail = document.createElement("canvas");
      thumbnail.width = 480;
      thumbnail.height = 270;
      const context = thumbnail.getContext("2d");
      if (!context) throw new Error("Vorschaubild konnte nicht erzeugt werden.");
      context.drawImage(
        source,
        cropX, cropY, cropWidth, cropHeight,
        0, 0, thumbnail.width, thumbnail.height,
      );
      return thumbnail.toDataURL("image/webp", 0.74);
    } finally {
      camera.setZoom(previous.zoom);
      camera.setScroll(previous.scrollX, previous.scrollY);
      this.renderWorld();
    }
  }

  renderWorld(): void {
    if (!this.markers) return;
    this.drawMap();
    this.markers.removeAll(true);
    const slots = this.add.graphics();
    this.markers.add(slots);
    for (const b of this.world.buildings.filter(
      (building) =>
        (!building.retired || building.output > 0) &&
        !underConstruction(building),
    )) {
      const outputGood = b.kind === "farm" ? "wheat" : b.recipe?.output;
      if (!outputGood) continue;
      const { x, y } = pixel(b.position);
      if (b.recipe?.input) {
        this.drawSlots(slots, x + 5, y - 4, b.input, CONFIG.inputCapacity, b.recipe.input, 5);
        this.markers.add(this.add.text(x + 5, y - 9, "IN", {
          fontFamily: "system-ui",
          fontSize: "5px",
          color: "#21372a",
        }).setResolution(TEXT_RESOLUTION));
      }
      this.drawSlots(
        slots,
        x + 5,
        b.recipe?.input ? y + 3 : y - 1,
        b.output,
        CONFIG.outputCapacity,
        outputGood,
        3,
      );
      this.markers.add(this.add.text(x + 5, b.recipe?.input ? y + 7 : y + 3, "OUT", {
        fontFamily: "system-ui",
        fontSize: "5px",
        color: "#21372a",
      }).setResolution(TEXT_RESOLUTION));
    }

    for (const resource of this.world.naturalResources.filter((candidate) => candidate.output > 0)) {
      const { x, y } = pixel(resource.position);
      const good: Good = resource.kind === "forest" ? "wood" : resource.kind === "clay" ? "clay" : "rubble";
      this.drawSlots(slots, x + 5, y - 1, resource.output, CONFIG.resourceOutputCapacity, good, 3);
      this.markers.add(this.add.text(x + 5, y + 3, "OUT", {
        fontFamily: "system-ui",
        fontSize: "5px",
        color: "#21372a",
      }).setResolution(TEXT_RESOLUTION));
    }

    for (const p of this.world.people) {
      if (personInsideBuilding(this.world, p)) continue;
      const pos = pixel(personWorldPosition(this.world, p));
      const x = pos.x;
      const y = pos.y;
      const color = !p.assignment && !p.woodcutter && !p.fisher && !p.extractor && !p.builder
        ? 0xdde5db
        : p.assignment?.role === "worker" || p.woodcutter
          ? 0x234636
          : 0x8b512e;
      const personRadius = p.ageStage === "child"
        ? (p.bornAtTick !== undefined && this.world.round - p.bornAtTick < 150 * CONFIG.simulationHz ? 1.8 : 2.4)
        : 3;
      const dot = this.add.circle(x, y, personRadius, color).setStrokeStyle(0.75, 0xffffff);
      const label = this.add.text(x, y - 0.5, this.personMarker(p), {
        fontFamily: "system-ui",
        fontSize: "6px",
        color: "#ffffff",
      }).setResolution(TEXT_RESOLUTION).setOrigin(0.5);
      const idLabel = this.add.text(x + 3, y + 3, String(p.id), {
        fontFamily: "system-ui",
        fontSize: "4px",
        color: "#ffffff",
        backgroundColor: "#263c2d",
      }).setResolution(TEXT_RESOLUTION).setOrigin(0, 0.5);
      this.markers.add([dot, label, idLabel]);
      const carriedGood = p.outdoorCarry ?? (p.trip?.picked ? p.trip.good : undefined);
      if (carriedGood)
        this.markers.add(this.add.text(
          x + 3,
          y - 5,
          GOOD_ICONS[carriedGood],
          {
            fontFamily: "system-ui",
            fontSize: "5px",
            color: "#fff2a3",
            backgroundColor: "#263c2d",
          },
        ).setResolution(TEXT_RESOLUTION));
    }
    this.drawModalMapMode();
  }
}
