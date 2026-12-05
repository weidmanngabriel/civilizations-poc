import test from "node:test";
import assert from "node:assert/strict";
import { createWorld } from "../src/simulation/scenario";
import type { Building, World } from "../src/simulation/model";
import { buildingKindDefinition } from "../src/simulation/simulationCoreEngine";
import { advanceSleepTick, SLEEP_RULES } from "../src/simulation/sleep";
import { advanceHungerTick, resolveFoodArrivals } from "../src/simulation/needs";
import { advanceSocial, SOCIAL_RULES } from "../src/simulation/social";
import { bedCount, visitorCount, canVisit } from "../src/simulation/serviceVenues";

const addTavern = (world: World): Building => {
  const b: Building = { ...buildingKindDefinition("tavern"), id: "test-tavern", position: { ...world.people[0]!.position } };
  world.buildings.push(b);
  return b;
};

const talk = (world: World, ticks: number): void => {
  for (let i = 0; i < ticks; i++) {
    for (const p of world.people) {
      if (p.socialTask && p.path.length) { p.position = { ...p.socialTask.target }; p.path = []; }
    }
    world.round++;
    advanceSocial(world);
  }
};

test("tavern reserves at most two beds and restores 30 points in each fifteen-second phase", () => {
  const w = createWorld(3);
  const tavern = addTavern(w);
  for (const p of w.people) { p.sleep = 20; p.position = { ...tavern.position }; }
  advanceSleepTick(w);
  assert.equal(bedCount(w, tavern), 2);
  assert.equal(visitorCount(w, tavern), 2);
  const [a,b,c] = w.people;
  assert.equal(a!.sleepState?.kind, "tavern");
  assert.equal(b!.sleepState?.kind, "tavern");
  assert.notEqual(c!.sleepState?.kind, "tavern");
  for (let i = 0; i < SLEEP_RULES.phaseTicks; i++) advanceSleepTick(w);
  assert.equal(a!.sleep, 50);
  for (let i = 0; i < SLEEP_RULES.phaseTicks; i++) advanceSleepTick(w);
  assert.equal(a!.sleep, 80);
  assert.equal(a!.sleepState, undefined);
});

test("stocked tavern is a real food source and consumes one physical unit", () => {
  const w = createWorld(1);
  const tavern = addTavern(w);
  tavern.inputInventory!.bread = 1;
  const p = w.people[0]!;
  p.hunger = 20;
  advanceHungerTick(w);
  assert.equal(p.hungerState?.foodSource, tavern.id);
  resolveFoodArrivals(w);
  w.round += 5 * 60 + 1;
  resolveFoodArrivals(w);
  assert.equal(p.hunger, 100);
  assert.equal(tavern.inputInventory!.bread, 0);
});

test("tavern talk without test resource restores twice the normal amount and holds at 80", () => {
  const w = createWorld(2);
  const tavern = addTavern(w);
  for (const p of w.people) p.social = 50;
  advanceSocial(w);
  assert.equal(w.people[0]!.socialTask?.venueId, tavern.id);
  talk(w, SOCIAL_RULES.conversationTicks);
  assert.ok(Math.abs(w.people[0]!.social! - 74) < 0.001);
  talk(w, SOCIAL_RULES.conversationTicks);
  assert.equal(w.people[0]!.social, 80);
  assert.equal(w.people[1]!.social, 80);
});

test("one abstract refreshment is reserved for only one visitor and awarded after the timed action", () => {
  const w = createWorld(2);
  const tavern = addTavern(w);
  tavern.inputInventory!.mead = 1;
  for (const p of w.people) p.social = 80;
  advanceSocial(w);
  talk(w, 300);
  assert.equal(tavern.inputInventory!.mead, 1);
  assert.equal(w.people.filter(p => p.socialTask?.refreshmentUntilTick !== undefined).length, 1);
  talk(w, 301);
  assert.equal(tavern.inputInventory!.mead, 0);
  assert.deepEqual(w.people.map(p => p.social).sort(), [100, 80]);
});

test("capacity is shared by reservations rather than counted separately for each need", () => {
  const w = createWorld(7);
  const tavern = addTavern(w);
  for (const p of w.people.slice(0, 6)) p.hungerState = { foodSource: tavern.id, foodGood: "bread", resumeActive: false };
  assert.equal(visitorCount(w, tavern), 6);
  assert.equal(canVisit(w, tavern, [w.people[6]!]), false);
  assert.equal(canVisit(w, tavern, [w.people[0]!]), true);
});
