import test from "node:test";
import assert from "node:assert/strict";
import { configureDiagnosticRenderer, startDiagnostics, stopDiagnostics, recordDiagnostic, recordDiagnosticFrame, recordCacheInvalidation, captureDiagnosticInterval, setRenderLayerEnabled, trackRenderObject, beforeDiagnosticRender, afterDiagnosticRender } from "../src/debug/performanceDiagnostics";

test("recording intervals do not reuse rolling statistics", () => {
  startDiagnostics(100);
  try {
    recordDiagnosticFrame(110);
    recordDiagnostic("tick", 2);
    recordDiagnostic("phaserRender", 6);
    recordCacheInvalidation(["terrain", "resources"]);
    setRenderLayerEnabled("map", false, 120);
    recordDiagnosticFrame(150);
    const first = captureDiagnosticInterval(200);
    assert.equal(first.durationMs, 100);
    assert.equal(first.slowFrames.length, 1);
    assert.equal(first.frames[0]?.observedMs.tick, 2);
    assert.equal(first.observedMs.phaserRender, 6);
    assert.equal(first.cacheInvalidations.resources, 1);
    assert.deepEqual(first.layerChanges, [{ atMs: 20, layer: "map", enabled: false }]);
    recordDiagnostic("tick", 3);
    const second = captureDiagnosticInterval(300);
    assert.equal(second.fromMs, 100);
    assert.deepEqual(second.observedMs, { tick: 3 });
    assert.deepEqual(second.cacheInvalidations, {});
  } finally {
    setRenderLayerEnabled("map", true, 300);
    stopDiagnostics();
  }
});

test("diagnostic render masking restores only originally visible objects", () => {
  const make = (visible: boolean) => ({
    visible, setVisible(value: boolean) { this.visible = value; }, once() {},
  });
  const a = trackRenderObject("people", make(true));
  const b = trackRenderObject("people", make(false));
  const c = trackRenderObject("buildings", make(true));
  try {
    setRenderLayerEnabled("people", false);
    beforeDiagnosticRender(() => [a,b,c]);
    assert.equal(a.visible, false);
    assert.equal(b.visible, false);
    assert.equal(c.visible, true);
    afterDiagnosticRender();
    assert.equal(a.visible, true);
    assert.equal(b.visible, false);
    setRenderLayerEnabled("phaser", false);
    beforeDiagnosticRender(() => [a,b,c]);
    assert.equal(c.visible, false);
    afterDiagnosticRender();
    assert.equal(c.visible, true);
  } finally {
    afterDiagnosticRender();
    setRenderLayerEnabled("people", true);
    setRenderLayerEnabled("phaser", true);
  }
});

test("WebGL counters are interval-local and original methods are restored", () => {
  let draws = 0;
  const drawArrays = () => { draws++; };
  const useProgram = (_program: unknown) => {};
  const gl = { drawArrays, useProgram };
  configureDiagnosticRenderer(() => ({ type: "test" }), () => gl);
  const a = {}, b = {};
  startDiagnostics(100);
  try {
    gl.drawArrays();
    gl.useProgram(a);
    gl.useProgram(a);
    gl.useProgram(b);
    const first = captureDiagnosticInterval(200);
    assert.equal(first.drawCalls, 1);
    assert.equal(first.shaderProgramChanges, 2);
    gl.drawArrays();
    gl.useProgram(b);
    const second = captureDiagnosticInterval(300);
    assert.equal(second.drawCalls, 1);
    assert.equal(second.shaderProgramChanges, 0);
    assert.equal(draws, 2);
  } finally {
    stopDiagnostics();
    configureDiagnosticRenderer(() => ({}), () => undefined);
  }
  assert.equal(gl.drawArrays, drawArrays);
  assert.equal(gl.useProgram, useProgram);
});
