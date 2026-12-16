// Zoom slider add-on: 1x is one sprite pixel on one screen pixel, at any display scaling, and lands on whole pixels.
import assert from "node:assert/strict"
import test from "node:test"
import { Camera } from "../../../client/render/camera.mjs"
import { layerQuad, spritePixelSize } from "../../../client/render/sprites.mjs"
import { snapQuad } from "../web/crisp.mjs"
import { distanceAtOne, distanceOf, label, placeOf, wholePixelSide } from "../web/scale.mjs"

const width = 1921
const height = 1033

// A sprite layer `art` pixels large standing at `feet`, as the game lays it out with the camera at 1x.
function stand(art, feet, layer = {}) {
  const camera = new Camera()
  camera.target = [150.5, 2.25, -180.5]
  camera.yaw = 0.4
  camera.resize(width, height)
  camera.distance = distanceAtOne(height, camera.fov, spritePixelSize)
  camera.update(0)
  const sheet = { frameRect: () => ({ ...art, u0: 0, v0: 0, u1: 1, v1: 1 }) }
  return { camera, quad: layerQuad(sheet, { x: 3, y: -40, ...layer }, feet, camera) }
}

const corner = (camera, quad, index) => camera.project(quad.corners.slice(index * 3, index * 3 + 3), width, height)
const size = (camera, quad) => [corner(camera, quad, 1).x - corner(camera, quad, 0).x, corner(camera, quad, 0).y - corner(camera, quad, 2).y]
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.02, `${message ?? ""} ${actual} is not ${expected}`)

test("at the 1x distance a sprite where the camera looks covers its own size in canvas pixels", () => {
  const { camera, quad } = stand({ width: 33, height: 61 }, [150.5, 2.25, -180.5])
  const [wide, high] = size(camera, quad)
  near(wide, 33)
  near(high, 61)
})

test("snapping puts odd and even sprites, near and far, on whole pixels at their own size", () => {
  for (const art of [{ width: 33, height: 61 }, { width: 40, height: 52 }]) {
    for (const feet of [[150.5, 2.25, -180.5], [157.3, 2.1, -190.9], [141.2, 3, -172.4]]) {
      const { camera, quad } = stand(art, feet)
      const before = corner(camera, quad, 0)
      snapQuad(quad, camera, width, height, spritePixelSize)
      const after = corner(camera, quad, 0)
      near(after.x, Math.round(after.x))
      // project() counts from the top and the snapping from the bottom: the same whole pixels.
      near(after.y, Math.round(after.y))
      const [wide, high] = size(camera, quad)
      near(wide, art.width)
      near(high, art.height)
      assert.ok(Math.hypot(after.x - before.x, after.y - before.y) < 12, "it stays where it stood")
    }
  }
})

test("a stretched layer keeps its stretch", () => {
  const { camera, quad } = stand({ width: 30, height: 30 }, [150.5, 2.25, -180.5], { scaleX: 1.5, scaleY: 0.5 })
  snapQuad(quad, camera, width, height, spritePixelSize)
  const [wide, high] = size(camera, quad)
  near(wide, 45)
  near(high, 15)
})

test("the slider's place and the distance turn into each other, and stop at the ends", () => {
  const range = { near: 18, far: 130 }
  assert.equal(placeOf(130, range), 0)
  assert.equal(placeOf(18, range), 1)
  for (const distance of [18, 46, 83.7, 130]) near(distanceOf(placeOf(distance, range), range), distance)
  near(distanceOf(2, range), 18)
  near(distanceOf(-1, range), 130)
})

test("1x is written only for the exact size", () => {
  assert.equal(label(1, true), "1x")
  assert.equal(label(1.004, false), "1.0x")
  assert.equal(label(2.26, false), "2.3x")
})

test("the canvas gets whole screen pixels at every display scaling, as the game then measures it", () => {
  for (const ratio of [0.9, 1, 1.25, 1.5, 1.75, 2]) {
    for (let pixels = 700; pixels < 1500; pixels++) {
      const side = wholePixelSide(pixels / ratio, ratio)
      // client/render/scene.mjs: the rounded CSS side times the ratio, rounded.
      const canvas = Math.round(Math.round(side) * ratio)
      near(side * ratio, canvas, `at ${ratio}`)
      assert.ok(canvas >= pixels && canvas - pixels <= 1, `${canvas} for ${pixels} at ${ratio}`)
    }
  }
})
