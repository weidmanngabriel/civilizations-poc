import { recordCacheInvalidation, trackRenderObject } from "../debug/performanceDiagnostics";
import Phaser from "phaser";
import { MainScene } from "./MainScene";
import type { Building, Good, Person, Tile, World } from "../simulation/model";
import { CONFIG } from "../simulation/scenario";
import { personName } from "../simulation/personIdentity";
import { personActivityLabel, personProfessionLabel } from "../personPresentation";
import { GOOD_ICONS } from "../icons";
import { performanceProfiler } from "../debug/performanceProfiler";
import { HEX_X, HEX_Y, pixel } from "./mapGeometry";
import { bushRevision, terrainRevision } from "../simulation/worldRevisions";
import {
  PERSON_MARKER_RADIUS,
  personMarkerPositions,
} from "./personMarkerGeometry";

const TEXT_RESOLUTION = 3;
const PERSON_TEXT_RESOLUTION = 4;
const PERSON_NAME_SCALE = 0.34;
const PERSON_DETAIL_SCALE = 0.28;
const CARGO_SCALE = 0.28;
const STORK_WITH_BABY_TEXTURE = "family-stork-with-baby";
const STORK_WITHOUT_BABY_TEXTURE = "family-stork-without-baby";
const STORK_DISPLAY_SIZE = HEX_X * 2.25;
const STORK_WITH_BABY_URL = new URL("../assets/stork-with-baby.webp", import.meta.url).href;
const STORK_WITHOUT_BABY_URL = new URL("../assets/stork-without-baby.webp", import.meta.url).href;

const underConstruction = (building: Building): boolean =>
  Boolean(building.construction && !building.construction.complete);

type MainSceneInternals = {
  markers?: Phaser.GameObjects.Container;
  mapGraphics?: Phaser.GameObjects.Graphics;
  mapLabels?: Phaser.GameObjects.Container;
  selectedBuildingId?: string;
  selectedTile?: { q: number; r: number };
  merchantTargetSourceId?: string;
  buildKind?: string;
  buildHover?: { q: number; r: number };
  palisadeStart?: { q: number; r: number };
  upgradePreview?: { buildingId: string; targetKind: string };
  drawMap: () => void;
  drawSlots: (
    graphics: Phaser.GameObjects.Graphics,
    x: number,
    y: number,
    count: number,
    capacity: number,
    good: Good,
    columns: number,
  ) => void;
  personMarker: (person: Person) => string;
  drawModalMapMode: () => void;
};

type PersonMarkerObjects = {
  dot: Phaser.GameObjects.Arc;
  label: Phaser.GameObjects.Text;
  nameLabel: Phaser.GameObjects.Text;
  detailLabel: Phaser.GameObjects.Text;
  cargo: Phaser.GameObjects.Text;
  social: Phaser.GameObjects.Text;
};

/**
 * Keeps MainScene's input and drawing rules, but avoids rebuilding the complete
 * Phaser display tree on every presentation frame.
 */
export class IncrementalMainScene extends MainScene {
  private mapCache?: Phaser.GameObjects.RenderTexture;
  private mapCacheOffset = { x: 0, y: 0 };
  private bushGraphics?: Phaser.GameObjects.Graphics;
  private inventoryGraphics?: Phaser.GameObjects.Graphics;
  private staffGraphics?: Phaser.GameObjects.Graphics;
  private inventoryLabels?: Phaser.GameObjects.Container;
  private personLayer?: Phaser.GameObjects.Container;
  private familyEffectLayer?: Phaser.GameObjects.Container;
  private personMarkers = new Map<number, PersonMarkerObjects>();
  private lastMapSignature = "";
  private lastBushSignature = "";
  private lastInventorySignature = "";
  private lastStaffSignature = "";
  private lastModalSignature = "";

  constructor(private readonly worldRef: World) {
    super(worldRef);
  }

  preload(): void {
    this.load.image(STORK_WITH_BABY_TEXTURE, STORK_WITH_BABY_URL);
    this.load.image(STORK_WITHOUT_BABY_TEXTURE, STORK_WITHOUT_BABY_URL);
  }

  private internals(): MainSceneInternals {
    return this as unknown as MainSceneInternals;
  }

  private ensureLayers(): boolean {
    const internals = this.internals();
    const markers = internals.markers;
    const mapGraphics = internals.mapGraphics;
    if (!markers || !mapGraphics) return false;
    internals.mapLabels?.setVisible(false);
    if (this.inventoryGraphics) return true;

    const points = this.worldRef.tiles.map((tile) => pixel(tile));
    const padding = Math.max(HEX_X, HEX_Y) * 2;
    const minX = Math.floor(Math.min(...points.map((point) => point.x)) - padding);
    const minY = Math.floor(Math.min(...points.map((point) => point.y)) - padding);
    const maxX = Math.ceil(Math.max(...points.map((point) => point.x)) + padding);
    const maxY = Math.ceil(Math.max(...points.map((point) => point.y)) + padding);
    this.mapCacheOffset = { x: minX, y: minY };
    this.mapCache = trackRenderObject("map", this.add
      .renderTexture(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY))
      .setOrigin(0, 0)
      .setDepth(-100));
    mapGraphics.setVisible(false);

    this.bushGraphics = trackRenderObject("vegetation", this.add.graphics());
    this.inventoryGraphics = trackRenderObject("resources", this.add.graphics());
    this.staffGraphics = trackRenderObject("status", this.add.graphics());
    this.inventoryLabels = trackRenderObject("resources", this.add.container(0, 0));
    this.personLayer = trackRenderObject("people", this.add.container(0, 0).setDepth(30));
    this.familyEffectLayer = trackRenderObject("people", this.add.container(0, 0).setDepth(45));
    markers.add([this.bushGraphics, this.inventoryGraphics, this.staffGraphics, this.inventoryLabels, this.familyEffectLayer]);
    return true;
  }

  private refreshMapCache(): void {
    const internals = this.internals();
    const mapGraphics = internals.mapGraphics;
    const mapCache = this.mapCache;
    if (!mapGraphics || !mapCache) return;

    mapGraphics.setVisible(true);
    try {
      mapCache.clear();
      mapCache.draw(
        mapGraphics,
        -this.mapCacheOffset.x,
        -this.mapCacheOffset.y,
      );
      mapCache.render();
    } finally {
      mapGraphics.setVisible(false);
    }
  }

  private mapSignature(): string {
    const buildings = this.worldRef.buildings
      .map((building) => [
        building.id,
        building.kind,
        building.position.q,
        building.position.r,
        building.retired ? 1 : 0,
        underConstruction(building) ? 1 : 0,
        building.fieldStage ?? "",
      ].join(":"))
      .join("|");
    const resources = this.worldRef.naturalResources
      .map((resource) => [resource.id, resource.kind, resource.position.q, resource.position.r, resource.remaining, resource.depleted ? 1 : 0].join(":"))
      .join("|");
    const internals = this.internals();

    return [
      terrainRevision(this.worldRef),
      buildings,
      resources,
      internals.selectedBuildingId ?? "",
      internals.selectedTile
        ? `${internals.selectedTile.q},${internals.selectedTile.r}`
        : "",
    ].join("#");
  }

  private bushSignature(): string {
    return String(bushRevision(this.worldRef));
  }

  private inventorySignature(): string {
    return this.worldRef.naturalResources
      .map((resource) => `${resource.id}:${resource.output}`)
      .join("|");
  }

  private staffSignature(): string {
    return this.worldRef.buildings
      .filter((building) => !building.retired && !underConstruction(building) && building.kind !== "field")
      .map((building) => {
        const workerIds = this.worldRef.people
          .filter((person) => person.assignment?.building === building.id && person.assignment.role === "worker")
          .map((person) => person.id)
          .join(",");
        const carrierIds = this.worldRef.people
          .filter((person) => person.assignment?.building === building.id && person.assignment.role === "carrier")
          .map((person) => person.id)
          .join(",");
        return `${building.id}:w[${workerIds}]:c[${carrierIds}]`;
      })
      .join("|");
  }

  private drawStaffFlags(): void {
    if (!this.staffGraphics) return;
    const g = this.staffGraphics;
    g.clear();
    const flagHeight = HEX_Y * 0.9;
    const flagWidth = Math.max(1.5, HEX_X * 0.65);

    for (const building of this.worldRef.buildings) {
      if (building.retired || underConstruction(building) || building.kind === "field") continue;
      const workers = this.worldRef.people.filter(
        (person) => person.assignment?.building === building.id && person.assignment.role === "worker",
      ).length;
      const carriers = this.worldRef.people.filter(
        (person) => person.assignment?.building === building.id && person.assignment.role === "carrier",
      ).length;
      const colors = [
        ...Array.from({ length: workers }, () => 0x3f7ee8),
        ...Array.from({ length: carriers }, () => 0xc74a4a),
      ];
      if (!colors.length) continue;

      const entrance = pixel(building.position);
      const x = entrance.x + HEX_X * 0.9;
      const spacing = flagHeight * 0.9;
      const startY = entrance.y - ((colors.length - 1) * spacing) / 2;
      colors.forEach((color, index) => {
        const y = startY + index * spacing;
        g.lineStyle(Math.max(0.6, HEX_X * 0.12), 0x594834, 0.95);
        g.lineBetween(x, y + flagHeight * 0.45, x, y - flagHeight * 0.45);
        g.fillStyle(color, 0.98);
        g.fillTriangle(
          x,
          y - flagHeight * 0.42,
          x + flagWidth,
          y - flagHeight * 0.2,
          x,
          y,
        );
      });
    }
  }

  private modalSignature(mapSignature: string): string {
    const internals = this.internals();
    return [
      internals.merchantTargetSourceId ?? "",
      internals.buildKind ?? "",
      internals.buildHover ? `${internals.buildHover.q},${internals.buildHover.r}` : "",
      internals.palisadeStart ? `${internals.palisadeStart.q},${internals.palisadeStart.r}` : "",
      internals.upgradePreview ? `${internals.upgradePreview.buildingId}:${internals.upgradePreview.targetKind}` : "",
      mapSignature,
    ].join("#");
  }

  private drawBushMarkers(): void {
    if (!this.bushGraphics) return;
    const g = this.bushGraphics;
    g.clear();
    for (const tile of this.worldRef.tiles) {
      if (!tile.bush || tile.bushAvailable === false || tile.terrain !== "grass") continue;
      const { x, y } = pixel(tile);
      g.fillStyle(0x355b35, 0.95);
      g.fillCircle(x - 1.4, y + 0.5, 1.6);
      g.fillCircle(x + 1.2, y + 0.5, 1.5);
      g.fillCircle(x, y - 0.8, 1.5);
      g.fillStyle(0x9d3f4b, 0.95);
      g.fillCircle(x - 0.8, y, 0.45);
      g.fillCircle(x + 0.9, y + 0.2, 0.45);
    }
  }

  private drawInventoryMarkers(): void {
    if (!this.inventoryGraphics || !this.inventoryLabels) return;
    const internals = this.internals();
    const slots = this.inventoryGraphics;
    slots.clear();
    this.inventoryLabels.removeAll(true);

    for (const resource of this.worldRef.naturalResources.filter((candidate) => candidate.output > 0)) {
      const { x, y } = pixel(resource.position);
      const good: Good = resource.kind === "forest" ? "wood" : resource.kind === "clay" ? "clay" : "rubble";
      internals.drawSlots(slots, x + 5, y - 1, resource.output, CONFIG.resourceOutputCapacity, good, 3);
      this.inventoryLabels.add(this.add.text(x + 5, y + 3, "OUT", {
        fontFamily: "system-ui",
        fontSize: "5px",
        color: "#21372a",
      }).setResolution(TEXT_RESOLUTION));
    }
  }

  private createPersonMarker(person: Person): PersonMarkerObjects {
    const dot = this.add.circle(0, 0, PERSON_MARKER_RADIUS, 0xdde5db).setStrokeStyle(0.5, 0xffffff);
    const label = this.add.text(0, 0, this.internals().personMarker(person), {
      fontFamily: "system-ui",
      fontSize: "4px",
      color: "#ffffff",
    }).setResolution(TEXT_RESOLUTION).setOrigin(0.5);
    const nameLabel = this.add.text(0, 0, personName(person.id), {
      fontFamily: "system-ui",
      fontSize: "10px",
      fontStyle: "bold",
      color: "#ffffff",
      backgroundColor: "#263c2d",
      padding: { x: 2, y: 0 },
    }).setResolution(PERSON_TEXT_RESOLUTION).setOrigin(0.5, 0).setScale(PERSON_NAME_SCALE);
    const detailLabel = this.add.text(
      0,
      0,
      `${personProfessionLabel(this.worldRef, person)} (${personActivityLabel(person)})`,
      {
        fontFamily: "system-ui",
        fontSize: "8px",
        color: "#dce6dd",
        backgroundColor: "#263c2d",
        padding: { x: 2, y: 0 },
      },
    ).setResolution(PERSON_TEXT_RESOLUTION).setOrigin(0.5, 0).setScale(PERSON_DETAIL_SCALE);
    const cargo = this.add.text(0, 0, "", {
      fontFamily: "system-ui",
      fontSize: "10px",
      color: "#fff2a3",
    }).setResolution(PERSON_TEXT_RESOLUTION).setOrigin(0.5).setScale(CARGO_SCALE).setVisible(false);

    const social = this.add.text(0, 0, "💬", {
      fontFamily: "system-ui",
      fontSize: "10px",
    }).setResolution(PERSON_TEXT_RESOLUTION).setOrigin(0.5).setScale(CARGO_SCALE).setVisible(false);
    this.personLayer?.add([dot, label, nameLabel, detailLabel, cargo, social]);
    return { dot, label, nameLabel, detailLabel, cargo, social };
  }

  private syncPersonMarkers(): void {
    if (!this.personLayer) return;
    const activeIds = new Set(this.worldRef.people.map((person) => person.id));
    for (const [id, marker] of this.personMarkers) {
      if (activeIds.has(id)) {
        marker.dot.setVisible(false);
        marker.label.setVisible(false);
        marker.nameLabel.setVisible(false);
        marker.detailLabel.setVisible(false);
        marker.cargo.setVisible(false);
        marker.social.setVisible(false);
        continue;
      }
      marker.dot.destroy();
      marker.label.destroy();
      marker.nameLabel.destroy();
      marker.detailLabel.destroy();
      marker.cargo.destroy();
      marker.social.destroy();
      this.personMarkers.delete(id);
    }

    for (const markerPosition of personMarkerPositions(this.worldRef)) {
      const { person, x, y, groundY } = markerPosition;
      const color = !person.assignment && !person.woodcutter && !person.fisher && !person.hunter && !person.extractor && !person.builder
        ? 0xdde5db
        : person.assignment?.role === "worker" || person.woodcutter || person.fisher || person.hunter
          ? 0x234636
          : 0x8b512e;

      const marker = this.personMarkers.get(person.id) ?? this.createPersonMarker(person);
      this.personMarkers.set(person.id, marker);
      const childAge = person.bornAtTick === undefined ? Number.POSITIVE_INFINITY : this.worldRef.round - person.bornAtTick;
      const radius = person.ageStage === "child"
        ? childAge < 150 * CONFIG.simulationHz ? PERSON_MARKER_RADIUS * 0.6 : PERSON_MARKER_RADIUS * 0.8
        : PERSON_MARKER_RADIUS;
      marker.dot.setPosition(x, y).setRadius(radius).setFillStyle(color).setVisible(true);
      marker.label.setPosition(x, y).setVisible(true);
      const personLabel = this.internals().personMarker(person);
      if (marker.label.text !== personLabel) marker.label.setText(personLabel);

      const displayName = personName(person.id);
      if (marker.nameLabel.text !== displayName) marker.nameLabel.setText(displayName);
      marker.nameLabel.setPosition(x, groundY + 1.2).setVisible(true);

      const detail = `${personProfessionLabel(this.worldRef, person)} (${personActivityLabel(person)})`;
      if (marker.detailLabel.text !== detail) marker.detailLabel.setText(detail);
      marker.detailLabel.setPosition(x, groundY + 4.6).setVisible(true);
      marker.social.setPosition(x - PERSON_MARKER_RADIUS * 0.8, y - PERSON_MARKER_RADIUS * 1.5)
        .setVisible(person.socialTask?.startedAtTick !== undefined);

      const carriedGood = person.outdoorCarry ?? (person.trip?.picked ? person.trip.good : undefined);
      if (carriedGood) {
        marker.cargo.setPosition(
          x + PERSON_MARKER_RADIUS * 0.72,
          y - PERSON_MARKER_RADIUS * 0.72,
        );
        const cargoLabel = GOOD_ICONS[carriedGood];
        if (marker.cargo.text !== cargoLabel) marker.cargo.setText(cargoLabel);
        marker.cargo.setVisible(true);
      } else {
        marker.cargo.setVisible(false);
      }
    }
  }


  private syncFamilyEffects(): void {
    if (!this.familyEffectLayer) return;
    this.familyEffectLayer.removeAll(true);
    for (const effect of this.worldRef.familyEffects ?? []) {
      const home = this.worldRef.buildings.find(
        (building) => building.id === effect.homeId && !building.retired,
      );
      if (!home) continue;
      const center = pixel(home.position);
      const now = this.worldRef.round;
      if (now < effect.storkStartsAtTick) {
        const hearts = this.add.text(center.x, center.y - HEX_Y * 1.7, "💕", {
          fontFamily: "system-ui",
          fontSize: "18px",
        }).setResolution(4).setOrigin(0.5).setScale(0.36);
        this.familyEffectLayer.add(hearts);
      }

      if (now >= effect.storkStartsAtTick && now <= effect.storkEndsAtTick) {
        const flightProgress = Math.max(
          0,
          Math.min(1, (now - effect.storkStartsAtTick) / Math.max(1, effect.storkEndsAtTick - effect.storkStartsAtTick)),
        );
        const centeredProgress = flightProgress * 2 - 1;
        const speedProfile =
          0.5 +
          0.5 * (
            0.6 * centeredProgress +
            0.4 * centeredProgress * centeredProgress * centeredProgress
          );
        const angle = (-Math.PI / 3) + ((2 * Math.PI) / 3) * speedProfile;
        const radius = HEX_X * 15;
        const storkTexture = now < effect.birthAtTick
          ? STORK_WITH_BABY_TEXTURE
          : STORK_WITHOUT_BABY_TEXTURE;
        const bird = this.add.image(
          center.x + radius * Math.sin(angle),
          center.y - radius - HEX_Y + radius * Math.cos(angle),
          storkTexture,
        ).setOrigin(0.5).setDisplaySize(STORK_DISPLAY_SIZE, STORK_DISPLAY_SIZE);
        this.familyEffectLayer.add(bird);
      }
    }
  }

  override renderWorld(): void {
    if (!this.ensureLayers()) return;
    const internals = this.internals();

    const mapSignature = performanceProfiler.profileFeature(
      "renderMapSignature",
      () => this.mapSignature(),
    );
    if (mapSignature !== this.lastMapSignature) {
      const previous = this.lastMapSignature.split("#");
      const next = mapSignature.split("#");
      recordCacheInvalidation(this.lastMapSignature ? ["terrain", "buildings", "resources", "selectedBuilding", "selectedTile"].filter((_, index) => previous[index] !== next[index]) : ["initial"]);
      performanceProfiler.profileFeature("renderMapDraw", () => internals.drawMap());
      performanceProfiler.profileFeature("renderMapCache", () => this.refreshMapCache());
      this.lastMapSignature = mapSignature;
      this.lastModalSignature = "";
    }

    const bushSignature = performanceProfiler.profileFeature(
      "renderBushSignature",
      () => this.bushSignature(),
    );
    if (bushSignature !== this.lastBushSignature) {
      recordCacheInvalidation(["bushOverlay"]);
      performanceProfiler.profileFeature("renderBushDraw", () => this.drawBushMarkers());
      this.lastBushSignature = bushSignature;
    }

    const inventorySignature = performanceProfiler.profileFeature(
      "renderInventorySignature",
      () => this.inventorySignature(),
    );
    if (inventorySignature !== this.lastInventorySignature) {
      performanceProfiler.profileFeature("renderInventoryDraw", () => this.drawInventoryMarkers());
      this.lastInventorySignature = inventorySignature;
    }

    const staffSignature = this.staffSignature();
    if (staffSignature !== this.lastStaffSignature) {
      this.drawStaffFlags();
      this.lastStaffSignature = staffSignature;
    }

    performanceProfiler.profileFeature("renderPeople", () => this.syncPersonMarkers());
    this.syncFamilyEffects();

    performanceProfiler.profileFeature("renderModalSync", () => {
      const modalSignature = this.modalSignature(mapSignature);
      if (modalSignature !== this.lastModalSignature) {
        internals.drawModalMapMode();
        this.lastModalSignature = modalSignature;
      }
    });
  }
}
