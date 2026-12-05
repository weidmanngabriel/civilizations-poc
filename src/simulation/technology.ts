import type { HouseLevel, PlaceableBuildingKind, Profession, World } from "./model";
import { professionExperience } from "./experience";
import { isTechnologyCheatEnabled } from "./debugCheats";
import {
  BUILDING_CONSTRUCTION_REQUIREMENTS,
  requiredProductionBuildings,
  requiredProductionBuildingsForGoods,
} from "./constructionRules";
import { HOUSE_LEVELS, houseDirectCost } from "./housing";

export const TECHNOLOGY_XP_THRESHOLD = 10;

export type TechnologyId = PlaceableBuildingKind;

export type TechnologyUnlockRule = {
  technology: TechnologyId;
  profession: Profession;
  threshold: number;
};

export const STARTING_TECHNOLOGIES: TechnologyId[] = ["farm", "tavern"];

export const TECHNOLOGY_UNLOCK_RULES: TechnologyUnlockRule[] = [
  { technology: "warehouse", profession: "carrier", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "sawmill", profession: "woodcutter", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "carpenter", profession: "sawmillWorker", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "mill", profession: "farmer", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "bakery", profession: "miller", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "pottery", profession: "clayDigger", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "pottery2", profession: "potter", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "stonemason", profession: "stonecutter", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "stonemason2", profession: "stonemason", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "tailor", profession: "hunter", threshold: TECHNOLOGY_XP_THRESHOLD },
  { technology: "livestockBreeder", profession: "hunter", threshold: TECHNOLOGY_XP_THRESHOLD },
];

export const IMPLEMENTED_TECHNOLOGIES: TechnologyId[] = Object.keys(
  BUILDING_CONSTRUCTION_REQUIREMENTS,
) as TechnologyId[];

export function maxProfessionExperience(world: World, profession: Profession): number {
  return world.people.reduce(
    (maximum, person) => Math.max(maximum, professionExperience(person, profession)),
    0,
  );
}

export function technologyUnlockRule(
  technology: TechnologyId,
): TechnologyUnlockRule | undefined {
  return TECHNOLOGY_UNLOCK_RULES.find((rule) => rule.technology === technology);
}

function hasCompletedBuilding(world: World, kind: PlaceableBuildingKind): boolean {
  return world.buildings.some(
    (building) =>
      building.kind === kind &&
      !building.retired &&
      (building.construction === undefined || building.construction.complete),
  );
}

export function missingProductionBuildings(
  world: World,
  technology: TechnologyId,
): PlaceableBuildingKind[] {
  return requiredProductionBuildings(technology).filter(
    (requiredKind) => !hasCompletedBuilding(world, requiredKind),
  );
}

function unlockRequirementsMet(world: World, technology: TechnologyId): boolean {
  const professionRule = technologyUnlockRule(technology);
  if (
    professionRule &&
    maxProfessionExperience(world, professionRule.profession) < professionRule.threshold
  ) return false;

  return missingProductionBuildings(world, technology).length === 0;
}

/**
 * Worlds without explicit technology state are neutral/sandbox worlds and remain permissive.
 * The player-facing scenario supplies an explicit unlock list and therefore uses progression.
 */
export function isTechnologyUnlocked(world: World, technology: TechnologyId): boolean {
  if (isTechnologyCheatEnabled(world)) return true;
  if (!world.unlockedTechnologies) return true;
  return world.unlockedTechnologies.includes(technology);
}

export function isBuildingUnlocked(world: World, kind: PlaceableBuildingKind): boolean {
  return isTechnologyUnlocked(world, kind);
}

export function requiredProductionBuildingsForHouseLevel(level: HouseLevel): PlaceableBuildingKind[] {
  return requiredProductionBuildingsForGoods(houseDirectCost(level));
}

export function isHouseLevelUnlocked(world: World, level: HouseLevel): boolean {
  if (isTechnologyCheatEnabled(world)) return true;
  if (!world.unlockedTechnologies) return true;
  return world.unlockedHouseLevels?.includes(level) ?? false;
}

export function updateHouseLevelUnlocks(world: World): HouseLevel[] {
  if (!world.unlockedTechnologies) return [];
  world.unlockedHouseLevels ??= [];
  const newlyUnlocked: HouseLevel[] = [];

  for (const level of HOUSE_LEVELS) {
    if (world.unlockedHouseLevels.includes(level)) continue;
    const missingProducer = requiredProductionBuildingsForHouseLevel(level).some(
      (kind) => !hasCompletedBuilding(world, kind),
    );
    if (missingProducer) continue;
    world.unlockedHouseLevels.push(level);
    newlyUnlocked.push(level);
  }

  return newlyUnlocked;
}

export function technologyProgress(
  world: World,
  technology: TechnologyId,
): {
  unlocked: boolean;
  profession?: Profession;
  current: number;
  required: number;
  requiredBuildings: PlaceableBuildingKind[];
  missingBuildings: PlaceableBuildingKind[];
} {
  const unlocked = isTechnologyUnlocked(world, technology);
  const rule = technologyUnlockRule(technology);
  const requiredBuildings = requiredProductionBuildings(technology);
  const missingBuildings = unlocked ? [] : missingProductionBuildings(world, technology);

  if (!rule)
    return {
      unlocked,
      current: unlocked ? 1 : 0,
      required: 1,
      requiredBuildings,
      missingBuildings,
    };

  return {
    unlocked,
    profession: rule.profession,
    current: Math.min(rule.threshold, maxProfessionExperience(world, rule.profession)),
    required: rule.threshold,
    requiredBuildings,
    missingBuildings,
  };
}

export function updateTechnologyUnlocks(world: World): TechnologyId[] {
  if (!world.unlockedTechnologies) return [];
  const newlyUnlocked: TechnologyId[] = [];

  for (const technology of IMPLEMENTED_TECHNOLOGIES) {
    if (world.unlockedTechnologies.includes(technology)) continue;
    if (!unlockRequirementsMet(world, technology)) continue;
    world.unlockedTechnologies.push(technology);
    newlyUnlocked.push(technology);
  }

  updateHouseLevelUnlocks(world);
  return newlyUnlocked;
}
