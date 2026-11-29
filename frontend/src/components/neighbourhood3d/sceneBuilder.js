import * as THREE from 'three'

/**
 * Checks whether WebGL is available in the current browser context.
 */
export function isWebGLAvailable() {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl') || canvas.getContext('experimental-webgl'))
    )
  } catch {
    return false
  }
}

/**
 * Creates a miniature 3D architectural building with stepped roof and window bands.
 */
export function createBuilding({ x, z, w, d, h, wallColor = 0xffffff, roofColor = 0xd7ebe3, isDepot = false }) {
  const group = new THREE.Group()
  group.position.set(x, 0, z)

  // Main tower
  const bodyGeo = new THREE.BoxGeometry(w, h, d)
  const bodyMat = new THREE.MeshStandardMaterial({
    color: wallColor,
    roughness: 0.72,
    metalness: 0.05,
  })
  const body = new THREE.Mesh(bodyGeo, bodyMat)
  body.position.y = h / 2
  body.castShadow = true
  body.receiveShadow = true
  group.add(body)

  // Architectural roof parapet
  const roofGeo = new THREE.BoxGeometry(w + 0.14, 0.14, d + 0.14)
  const roofMat = new THREE.MeshStandardMaterial({
    color: isDepot ? 0x087e72 : roofColor,
    roughness: 0.55,
  })
  const roof = new THREE.Mesh(roofGeo, roofMat)
  roof.position.y = h + 0.07
  roof.castShadow = true
  roof.receiveShadow = true
  group.add(roof)

  // Recessed glass window bands
  const floors = Math.max(1, Math.floor(h / 0.72))
  const winMat = new THREE.MeshStandardMaterial({
    color: isDepot ? 0x5eead4 : 0x9cd3c7,
    roughness: 0.25,
    metalness: 0.15,
    emissive: isDepot ? 0x0d9488 : 0x000000,
    emissiveIntensity: isDepot ? 0.25 : 0,
  })

  for (let f = 0; f < floors; f++) {
    const wy = 0.45 + f * 0.65
    if (wy + 0.2 > h) break
    const bandGeo = new THREE.BoxGeometry(w + 0.03, 0.22, d * 0.68)
    const band = new THREE.Mesh(bandGeo, winMat)
    band.position.y = wy
    group.add(band)

    const bandCrossGeo = new THREE.BoxGeometry(w * 0.68, 0.22, d + 0.03)
    const bandCross = new THREE.Mesh(bandCrossGeo, winMat)
    bandCross.position.y = wy
    group.add(bandCross)
  }

  // Depot rooftop beacon
  if (isDepot) {
    const beaconGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.18, 12)
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.6,
    })
    const beacon = new THREE.Mesh(beaconGeo, beaconMat)
    beacon.position.y = h + 0.22
    group.add(beacon)
  }

  return group
}

/**
 * Creates a 3D tree with a separate canopy pivot for gentle wind swaying.
 */
export function createTree({ x, z, scale = 1 }) {
  const group = new THREE.Group()
  group.position.set(x, 0, z)
  group.scale.setScalar(scale)

  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.11, 0.45, 7)
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7c5c46, roughness: 0.9 })
  const trunk = new THREE.Mesh(trunkGeo, trunkMat)
  trunk.position.y = 0.225
  trunk.castShadow = true
  group.add(trunk)

  const canopyPivot = new THREE.Group()
  canopyPivot.position.y = 0.42

  const leafColors = [0x2ea072, 0x3ec08b, 0x5cd6a3]
  const radii = [0.36, 0.28, 0.2]
  const heights = [0.16, 0.38, 0.56]

  for (let i = 0; i < 3; i++) {
    const geo = new THREE.IcosahedronGeometry(radii[i], 1)
    const mat = new THREE.MeshStandardMaterial({
      color: leafColors[i],
      roughness: 0.82,
      flatShading: true,
    })
    const sphere = new THREE.Mesh(geo, mat)
    sphere.position.y = heights[i]
    sphere.castShadow = true
    sphere.receiveShadow = true
    canopyPivot.add(sphere)
  }

  group.add(canopyPivot)
  return { group, canopyPivot }
}

/**
 * Creates a miniature 3D vehicle (car or maintenance van).
 */
export function createVehicle({ bodyColor = 0x087e72, cabinColor = 0xdbeafe, isVan = false }) {
  const group = new THREE.Group()

  const length = isVan ? 0.82 : 0.64
  const width = isVan ? 0.42 : 0.36
  const bodyH = isVan ? 0.28 : 0.18

  const bodyGeo = new THREE.BoxGeometry(length, bodyH, width)
  const bodyMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.45, metalness: 0.1 })
  const body = new THREE.Mesh(bodyGeo, bodyMat)
  body.position.y = 0.16
  body.castShadow = true
  body.receiveShadow = true
  group.add(body)

  if (isVan) {
    const cabGeo = new THREE.BoxGeometry(0.24, 0.18, width * 0.92)
    const cabMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.25 })
    const cab = new THREE.Mesh(cabGeo, cabMat)
    cab.position.set(length * 0.26, 0.34, 0)
    cab.castShadow = true
    group.add(cab)
  } else {
    const cabGeo = new THREE.BoxGeometry(length * 0.52, 0.15, width * 0.86)
    const cabMat = new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.25 })
    const cab = new THREE.Mesh(cabGeo, cabMat)
    cab.position.set(-0.04, 0.31, 0)
    cab.castShadow = true
    group.add(cab)
  }

  const wheelGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.06, 10)
  wheelGeo.rotateX(Math.PI / 2)
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 })
  const wheelOffsets = [
    [-length * 0.28, 0.08, width * 0.5],
    [length * 0.28, 0.08, width * 0.5],
    [-length * 0.28, 0.08, -width * 0.5],
    [length * 0.28, 0.08, -width * 0.5],
  ]
  for (const [wx, wy, wz] of wheelOffsets) {
    const w = new THREE.Mesh(wheelGeo, wheelMat)
    w.position.set(wx, wy, wz)
    group.add(w)
  }

  return group
}

/**
 * Creates a miniature 3D civic worker or pedestrian.
 */
export function createPerson({ shirtColor = 0x087e72, hasHardHat = false }) {
  const group = new THREE.Group()

  const legsGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.18, 8)
  const legsMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 })
  const legs = new THREE.Mesh(legsGeo, legsMat)
  legs.position.y = 0.09
  legs.castShadow = true
  group.add(legs)

  const torsoGeo = new THREE.CylinderGeometry(0.08, 0.07, 0.2, 8)
  const torsoMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.65 })
  const torso = new THREE.Mesh(torsoGeo, torsoMat)
  torso.position.y = 0.27
  torso.castShadow = true
  group.add(torso)

  const headGeo = new THREE.SphereGeometry(0.065, 10, 10)
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.7 })
  const head = new THREE.Mesh(headGeo, headMat)
  head.position.y = 0.42
  head.castShadow = true
  group.add(head)

  if (hasHardHat) {
    const hatGeo = new THREE.SphereGeometry(0.075, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2)
    const hatMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
    const hat = new THREE.Mesh(hatGeo, hatMat)
    hat.position.y = 0.435
    group.add(hat)
  }

  return group
}

/**
 * Builds the entire floating 3D miniature neighbourhood diorama.
 */
export function buildNeighbourhoodScene(scene) {
  const root = new THREE.Group()
  scene.add(root)

  // ── 1. Floating Diorama Base Platform ──
  const baseTopGeo = new THREE.BoxGeometry(8.6, 0.28, 8.6)
  const baseTopMat = new THREE.MeshStandardMaterial({ color: 0xcbeadf, roughness: 0.88 })
  const baseTop = new THREE.Mesh(baseTopGeo, baseTopMat)
  baseTop.position.y = -0.14
  baseTop.receiveShadow = true
  root.add(baseTop)

  const baseRimGeo = new THREE.BoxGeometry(8.85, 0.22, 8.85)
  const baseRimMat = new THREE.MeshStandardMaterial({ color: 0xf4faf7, roughness: 0.65 })
  const baseRim = new THREE.Mesh(baseRimGeo, baseRimMat)
  baseRim.position.y = -0.36
  baseRim.receiveShadow = true
  root.add(baseRim)

  const baseBottomGeo = new THREE.BoxGeometry(8.4, 0.22, 8.4)
  const baseBottomMat = new THREE.MeshStandardMaterial({ color: 0x99c9b8, roughness: 0.7 })
  const baseBottom = new THREE.Mesh(baseBottomGeo, baseBottomMat)
  baseBottom.position.y = -0.56
  root.add(baseBottom)

  // ── 2. Elevated Sidewalks & Roads ──
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 })
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xe2ece8, roughness: 0.7 })

  // East-West Avenue (z = 0.6)
  const ewCurb = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.06, 1.65), curbMat)
  ewCurb.position.set(0, 0.03, 0.6)
  ewCurb.receiveShadow = true
  root.add(ewCurb)

  const ewRoad = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.07, 1.25), roadMat)
  ewRoad.position.set(0, 0.04, 0.6)
  ewRoad.receiveShadow = true
  root.add(ewRoad)

  // North-South Street (x = -0.6)
  const nsCurb = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.06, 8.2), curbMat)
  nsCurb.position.set(-0.6, 0.03, 0)
  nsCurb.receiveShadow = true
  root.add(nsCurb)

  const nsRoad = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 8.2), roadMat)
  nsRoad.position.set(-0.6, 0.04, 0)
  nsRoad.receiveShadow = true
  root.add(nsRoad)

  // Road dashes & pedestrian zebra crosswalk
  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 })
  for (let i = -3.4; i <= 3.4; i += 0.85) {
    if (Math.abs(i + 0.6) < 0.85) continue
    const dash = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.015, 0.07), stripeMat)
    dash.position.set(i, 0.08, 0.6)
    dash.receiveShadow = true
    root.add(dash)
  }
  for (let z = 0.15; z <= 1.05; z += 0.22) {
    const zebra = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.015, 0.1), stripeMat)
    zebra.position.set(0.35, 0.08, z)
    root.add(zebra)
  }

  // ── 3. Public Park Lawn & Bench (SE Quadrant) ──
  const parkGeo = new THREE.BoxGeometry(2.7, 0.05, 2.5)
  const parkMat = new THREE.MeshStandardMaterial({ color: 0xa7e3c2, roughness: 0.9 })
  const parkLawn = new THREE.Mesh(parkGeo, parkMat)
  parkLawn.position.set(2.2, 0.025, 2.55)
  parkLawn.receiveShadow = true
  root.add(parkLawn)

  // Wooden Park Bench
  const benchGroup = new THREE.Group()
  benchGroup.position.set(2.55, 0.05, 2.1)
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.8 })
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.06, 0.24), woodMat)
  seat.position.y = 0.14
  seat.castShadow = true
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.18, 0.05), woodMat)
  back.position.set(0, 0.24, -0.1)
  back.castShadow = true
  benchGroup.add(seat, back)
  root.add(benchGroup)

  // ── 4. Architectural Buildings ──
  // Civic Maintenance Depot (NW Quadrant)
  root.add(createBuilding({ x: -2.4, z: -2.2, w: 1.8, d: 1.5, h: 1.45, wallColor: 0xffffff, isDepot: true }))
  // Modern Residential & Civic Towers
  root.add(createBuilding({ x: 1.65, z: -2.2, w: 1.5, d: 1.4, h: 2.15, wallColor: 0xffffff, roofColor: 0xd9ece5 }))
  root.add(createBuilding({ x: 3.15, z: -1.7, w: 1.1, d: 1.2, h: 1.4, wallColor: 0xf8fafc, roofColor: 0xcbe6dc }))
  root.add(createBuilding({ x: -2.55, z: 2.5, w: 1.45, d: 1.35, h: 1.65, wallColor: 0xffffff, roofColor: 0xd7ebe3 }))
  root.add(createBuilding({ x: -2.6, z: -0.65, w: 1.0, d: 0.9, h: 1.05, wallColor: 0xf1f5f9, roofColor: 0xc4e2d7 }))

  // ── 5. Trees & Bushes ──
  const trees = [
    createTree({ x: 0.55, z: -2.5, scale: 0.9 }),
    createTree({ x: 3.2, z: 2.8, scale: 1.05 }),
    createTree({ x: 1.2, z: 3.25, scale: 0.82 }),
    createTree({ x: -3.55, z: 1.85, scale: 0.88 }),
    createTree({ x: -1.3, z: -3.3, scale: 0.78 }),
  ]
  trees.forEach(({ group }) => root.add(group))

  // ── 6. Ambient Moving Cars & Pedestrians ──
  const ambientCar1 = createVehicle({ bodyColor: 0x3b82f6, cabinColor: 0xe0f2fe })
  ambientCar1.position.set(2.5, 0.08, 0.3)
  ambientCar1.rotation.y = Math.PI
  root.add(ambientCar1)

  const ambientCar2 = createVehicle({ bodyColor: 0x64748b, cabinColor: 0xf1f5f9 })
  ambientCar2.position.set(-0.9, 0.08, -2.5)
  ambientCar2.rotation.y = Math.PI / 2
  root.add(ambientCar2)

  const pedestrian = createPerson({ shirtColor: 0x087e72 })
  pedestrian.position.set(-2.0, 0.06, -0.15)
  root.add(pedestrian)

  // ── 7. Drifting 3D Clouds ──
  const clouds = []
  const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 })
  for (const [cx, cy, cz] of [[-2.6, 3.6, -2.8], [2.4, 3.9, -2.2]]) {
    const cg = new THREE.Group()
    cg.position.set(cx, cy, cz)
    const p1 = new THREE.Mesh(new THREE.SphereGeometry(0.36, 10, 10), cloudMat)
    const p2 = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), cloudMat)
    p2.position.set(0.28, -0.04, 0.05)
    const p3 = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), cloudMat)
    p3.position.set(-0.26, -0.05, -0.04)
    cg.add(p1, p2, p3)
    root.add(cg)
    clouds.push(cg)
  }

  // ── 8. Scenario A: Streetlight Repair Target (0.55, 0, -0.25) ──
  const lampGroup = new THREE.Group()
  lampGroup.position.set(0.55, 0.06, -0.25)
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.3 })
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.055, 1.35, 8), poleMat)
  pole.position.y = 0.675
  pole.castShadow = true
  lampGroup.add(pole)

  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.04, 0.04), poleMat)
  arm.position.set(0.14, 1.32, 0)
  lampGroup.add(arm)

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    emissive: 0xfde047,
    emissiveIntensity: 0,
    roughness: 0.3,
  })
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 12), bulbMat)
  bulb.position.set(0.28, 1.26, 0)
  lampGroup.add(bulb)

  const lampLight = new THREE.PointLight(0xfde047, 0, 4.2, 1.6)
  lampLight.position.set(0.28, 1.2, 0)
  lampGroup.add(lampLight)

  const lampGlowCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.85, 1.25, 16, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  )
  lampGlowCone.position.set(0.28, 0.62, 0)
  lampGroup.add(lampGlowCone)
  root.add(lampGroup)

  // ── 9. Scenario B: Pothole Target (1.45, 0.08, 0.65) ──
  const potholeGroup = new THREE.Group()
  potholeGroup.position.set(1.45, 0.082, 0.65)

  const craterGeo = new THREE.CylinderGeometry(0.32, 0.24, 0.04, 14)
  const craterMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 })
  const crater = new THREE.Mesh(craterGeo, craterMat)
  potholeGroup.add(crater)

  const coneGeo = new THREE.ConeGeometry(0.09, 0.24, 10)
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.5 })
  const safetyCone = new THREE.Mesh(coneGeo, coneMat)
  safetyCone.position.set(0.38, 0.12, -0.22)
  safetyCone.castShadow = true
  potholeGroup.add(safetyCone)
  root.add(potholeGroup)

  // ── 10. Scenario C: Garbage Cleanup Target (1.95, 0.05, 2.25) ──
  const garbageGroup = new THREE.Group()
  garbageGroup.position.set(1.95, 0.05, 2.25)
  const bagMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 })
  const bag2Mat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.75 })
  for (const [bx, bz, r, mat] of [[-0.14, 0.05, 0.14, bagMat], [0.1, -0.06, 0.16, bag2Mat], [0.02, 0.14, 0.11, bagMat]]) {
    const bag = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), mat)
    bag.position.set(bx, r * 0.75, bz)
    bag.castShadow = true
    garbageGroup.add(bag)
  }
  root.add(garbageGroup)

  // Clean park flowers (bloom when garbage is cleared)
  const flowersGroup = new THREE.Group()
  flowersGroup.position.set(1.95, 0.06, 2.25)
  flowersGroup.scale.setScalar(0.001)
  const flowerColors = [0x34d399, 0xfbbf24, 0xf472b6, 0x34d399]
  for (let i = 0; i < 4; i++) {
    const fl = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 8, 8),
      new THREE.MeshStandardMaterial({ color: flowerColors[i], roughness: 0.6 })
    )
    fl.position.set((i - 1.5) * 0.16, 0.05, (i % 2 === 0 ? 1 : -1) * 0.1)
    flowersGroup.add(fl)
  }
  root.add(flowersGroup)

  // ── 10b. Water Pipeline & Drainage (for Explorer WATER category; hidden by default) ──
  const waterGroup = new THREE.Group()
  waterGroup.visible = false
  const pipeMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.35, metalness: 0.35 })
  const mainPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.8, 14), pipeMat)
  mainPipe.rotation.z = Math.PI / 2
  mainPipe.position.set(1.2, 0.22, -0.55)
  mainPipe.castShadow = true
  waterGroup.add(mainPipe)

  const valveWheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.14, 0.03, 8, 14),
    new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 })
  )
  valveWheel.rotation.x = Math.PI / 2
  valveWheel.position.set(0.45, 0.42, -0.55)
  waterGroup.add(valveWheel)

  const puddle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.6, 0.02, 18),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.65, roughness: 0.15 })
  )
  puddle.position.set(1.35, 0.09, -0.25)
  waterGroup.add(puddle)

  const waterDrops = []
  const dropMat = new THREE.MeshStandardMaterial({ color: 0x7dd3fc, roughness: 0.2 })
  for (let i = 0; i < 5; i++) {
    const drop = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), dropMat)
    drop.position.set(1.25 + (i % 3) * 0.08, 0.24, -0.45)
    waterGroup.add(drop)
    waterDrops.push(drop)
  }
  root.add(waterGroup)

  // ── 11. Active Maintenance Vehicle & Worker ──
  const maintenanceVan = createVehicle({ bodyColor: 0x087e72, cabinColor: 0xccfbf1, isVan: true })
  maintenanceVan.position.set(-0.6, 0.08, -1.6)
  root.add(maintenanceVan)

  const worker = createPerson({ shirtColor: 0xf59e0b, hasHardHat: true })
  worker.position.set(-0.6, 0.08, -1.6)
  worker.visible = false
  root.add(worker)

  return {
    root,
    trees,
    clouds,
    ambientCar1,
    ambientCar2,
    pedestrian,
    bulbMat,
    lampLight,
    lampGlowCone,
    potholeGroup,
    crater,
    safetyCone,
    garbageGroup,
    flowersGroup,
    waterGroup,
    puddle,
    waterDrops,
    valveWheel,
    maintenanceVan,
    worker,
  }
}
