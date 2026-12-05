import type { Building, Person, World } from "./model";
import { same } from "./hex";

/** Shared capacity across existing need tasks, including visitors on their way. */
export const SERVICE_RULES = { visitors: 6, beds: 2, recoveryMultiplier: 2, refreshmentTicks: 10 * 60, refreshmentRecovery: 24 } as const;

export const isServiceVenue = (building: Building): boolean =>
  building.kind === "tavern" && !building.retired && (!building.construction || building.construction.complete);

export const serviceVenue = (world: World, id: string | undefined): Building | undefined =>
  id === undefined ? undefined : world.buildings.find(b => b.id === id && isServiceVenue(b));

export const isBedReserved = (person: Person, building: Building): boolean =>
  person.sleepState?.kind === "tavern" &&
  !person.sleepState.returningToNeedOrigin &&
  !person.sleepState.returningToNeedAnchor &&
  same(person.sleepState.target, building.position);

export const isVisitor = (person: Person, building: Building): boolean =>
  person.socialTask?.venueId === building.id ||
  person.hungerState?.foodSource === building.id ||
  isBedReserved(person, building);

export const visitorCount = (world: World, building: Building): number =>
  world.people.filter(p => isVisitor(p, building)).length;

export const bedCount = (world: World, building: Building): number =>
  world.people.filter(p => isBedReserved(p, building)).length;

export const canVisit = (world: World, building: Building, people: readonly Person[]): boolean =>
  isServiceVenue(building) &&
  world.people.filter(p => !people.some(v => v.id === p.id) && isVisitor(p, building)).length + people.length <= SERVICE_RULES.visitors;

export const canReserveBed = (world: World, building: Building, person: Person): boolean =>
  canVisit(world, building, [person]) &&
  world.people.filter(p => p.id !== person.id && isBedReserved(p, building)).length < SERVICE_RULES.beds;

export const refreshmentAvailable = (world: World, building: Building, person: Person): boolean =>
  (building.inputInventory?.mead ?? 0) >
  world.people.filter(p => p.id !== person.id && p.socialTask?.venueId === building.id &&
    p.socialTask.refreshmentUntilTick !== undefined).length;
