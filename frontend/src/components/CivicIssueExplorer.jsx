import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { buildNeighbourhoodScene, isWebGLAvailable } from './neighbourhood3d/sceneBuilder'
import './CivicIssueExplorer.css'

const CATEGORIES = [
  {
    code: 'ROAD',
    name: 'Roads & Potholes',
    icon: '🚧',
    cameraPos: new THREE.Vector3(6.8, 5.8, 6.8),
    lookAt: new THREE.Vector3(1.1, 0.2, 0.6),
    vanTarget: new THREE.Vector3(0.85, 0.08, 0.65),
    workerPos: new THREE.Vector3(1.25, 0.08, 0.55),
    issues: [
      { label: 'Potholes', detail: 'Deep asphalt craters posing vehicle and two-wheeler hazards.' },
      { label: 'Broken footpaths', detail: 'Cracked or missing sidewalk slabs obstructing pedestrian safety.' },
      { label: 'Cracked roads', detail: 'Surface fractures spreading across high-traffic municipal lanes.' },
      { label: 'Damaged surfaces', detail: 'Uneven road patches requiring resurfacing and compaction.' },
    ],
  },
  {
    code: 'SANITATION',
    name: 'Sanitation',
    icon: '🗑️',
    cameraPos: new THREE.Vector3(7.0, 6.0, 7.4),
    lookAt: new THREE.Vector3(1.7, 0.2, 2.0),
    vanTarget: new THREE.Vector3(0.9, 0.08, 2.0),
    workerPos: new THREE.Vector3(1.65, 0.08, 2.15),
    issues: [
      { label: 'Garbage accumulation', detail: 'Uncollected waste piles creating hygiene and odour concerns.' },
      { label: 'Overflowing bins', detail: 'Public dustbins exceeding capacity along commercial streets.' },
      { label: 'Public area cleanliness', detail: 'Littered parks, plazas and transit stops needing cleanup.' },
      { label: 'Waste disposal', detail: 'Improper dumping requiring scheduled municipal clearance.' },
    ],
  },
  {
    code: 'WATER',
    name: 'Water Supply',
    icon: '💧',
    cameraPos: new THREE.Vector3(6.6, 5.6, 6.2),
    lookAt: new THREE.Vector3(1.1, 0.25, -0.35),
    vanTarget: new THREE.Vector3(0.15, 0.08, 0.25),
    workerPos: new THREE.Vector3(0.65, 0.08, -0.4),
    issues: [
      { label: 'Water leakage', detail: 'Continuous treated water loss from pressurized supply lines.' },
      { label: 'Drainage blockage', detail: 'Clogged storm drains causing surface backup during rainfall.' },
      { label: 'Waterlogging', detail: 'Standing water pooling across pedestrian walkways and junctions.' },
      { label: 'Damaged pipelines', detail: 'Fractured joints or exposed underground conduits needing repair.' },
    ],
  },
  {
    code: 'LIGHTING',
    name: 'Street Lighting',
    icon: '💡',
    cameraPos: new THREE.Vector3(6.5, 5.8, 6.5),
    lookAt: new THREE.Vector3(0.4, 0.6, -0.2),
    vanTarget: new THREE.Vector3(0.15, 0.08, 0.25),
    workerPos: new THREE.Vector3(0.45, 0.08, -0.05),
    issues: [
      { label: 'Broken streetlights', detail: 'Physical luminaire or pole damage along neighbourhood streets.' },
      { label: 'Lights not working', detail: 'Darkened streetlamps leaving evening corridors unlit.' },
      { label: 'Dark public areas', detail: 'Parks, bus stops and footpaths needing night illumination.' },
      { label: 'Damaged electrical fixtures', detail: 'Faulty wiring or exposed junction boxes needing urgent care.' },
    ],
  },
]

const DEPOT_START = new THREE.Vector3(-0.6, 0.08, -1.6)

function CivicIssueExplorer({ onReportIssue }) {
  const mountRef = useRef(null)
  const activeCodeRef = useRef('ROAD')
  const sceneStartRef = useRef(0)

  const [selectedCode, setSelectedCode] = useState('ROAD')
  const [selectedIssueIdx, setSelectedIssueIdx] = useState(0)
  const [webglSupported] = useState(() => isWebGLAvailable())

  const activeCategory = CATEGORIES.find((c) => c.code === selectedCode) || CATEGORIES[0]
  const activeIssue = activeCategory.issues[selectedIssueIdx] || activeCategory.issues[0]

  function handleSelectCategory(code) {
    activeCodeRef.current = code
    sceneStartRef.current = performance.now()
    setSelectedCode(code)
    setSelectedIssueIdx(0)
  }

  function handleSelectIssue(idx) {
    sceneStartRef.current = performance.now()
    setSelectedIssueIdx(idx)
  }

  useEffect(() => {
    const container = mountRef.current
    if (!container || !webglSupported) return

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    const isMobile = window.innerWidth <= 640

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping

    const w = container.clientWidth || 540
    const h = container.clientHeight || 340
    renderer.setSize(w, h)
    container.replaceChildren(renderer.domElement)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(32, w / h, 0.1, 60)
    const currentCamPos = CATEGORIES[0].cameraPos.clone()
    const currentLookAt = CATEGORIES[0].lookAt.clone()
    camera.position.copy(currentCamPos)
    camera.lookAt(currentLookAt)

    const hemiLight = new THREE.HemisphereLight(0xf0fdf9, 0xb7d9cc, 1.05)
    scene.add(hemiLight)

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.45)
    sunLight.position.set(7.5, 11.5, 5.5)
    sunLight.castShadow = true
    sunLight.shadow.mapSize.width = isMobile ? 1024 : 1536
    sunLight.shadow.mapSize.height = isMobile ? 1024 : 1536
    const d = 6.0
    sunLight.shadow.camera.left = -d
    sunLight.shadow.camera.right = d
    sunLight.shadow.camera.top = d
    sunLight.shadow.camera.bottom = -d
    scene.add(sunLight)

    // Reuse the shared 3D neighbourhood builder
    const world = buildNeighbourhoodScene(scene)

    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      const cw = Math.max(200, Math.floor(rect.width))
      const ch = Math.max(180, Math.floor(rect.height))
      camera.aspect = cw / ch
      camera.updateProjectionMatrix()
      renderer.setSize(cw, ch)
      renderer.render(scene, camera)
    })
    ro.observe(container)

    const animState = { rafId: 0 }
    sceneStartRef.current = performance.now()
    let lastTime = sceneStartRef.current
    let totalTime = 0

    function animate(now) {
      animState.rafId = requestAnimationFrame(animate)
      const dt = Math.min(0.05, (now - lastTime) / 1000)
      lastTime = now
      totalTime += dt

      const active = CATEGORIES.find((c) => c.code === activeCodeRef.current) || CATEGORIES[0]
      const cycle = reducedMotion ? 5.0 : ((now - sceneStartRef.current) / 1000) % 7.5

      // Smooth camera focus toward selected neighbourhood area
      currentCamPos.lerp(active.cameraPos, 0.06)
      currentLookAt.lerp(active.lookAt, 0.06)
      camera.position.copy(currentCamPos)
      camera.lookAt(currentLookAt)

      // Ambient life
      if (!reducedMotion) {
        world.trees.forEach(({ canopyPivot }, i) => {
          canopyPivot.rotation.z = Math.sin(totalTime * 1.3 + i) * 0.04
        })
        world.ambientCar1.position.x = 3.8 - ((totalTime * 0.9) % 7.6)
        world.ambientCar2.position.z = -3.8 + ((totalTime * 0.75) % 7.6)
        world.pedestrian.position.x = -3.2 + ((totalTime * 0.4) % 6.4)
      }

      // Evening lighting mood for Street Lighting
      const isLighting = active.code === 'LIGHTING'
      hemiLight.intensity = THREE.MathUtils.lerp(hemiLight.intensity, isLighting ? 0.42 : 1.05, 0.08)
      sunLight.intensity = THREE.MathUtils.lerp(sunLight.intensity, isLighting ? 0.3 : 1.45, 0.08)

      // Maintenance van & worker dispatch
      const driveProgress = Math.min(1, cycle / 2.2)
      const smoothDrive = driveProgress * driveProgress * (3 - 2 * driveProgress)
      world.maintenanceVan.position.lerpVectors(DEPOT_START, active.vanTarget, smoothDrive)

      if (cycle >= 2.1 && cycle < 5.0) {
        world.worker.visible = true
        world.worker.position.copy(active.workerPos)
        world.worker.position.y = 0.08 + Math.abs(Math.sin(totalTime * 6)) * 0.04
      } else {
        world.worker.visible = false
      }

      // Category-specific object updates inside the single 3D scene
      world.potholeGroup.visible = active.code === 'ROAD'
      if (active.code === 'ROAD') {
        const heal = cycle < 2.6 ? 0 : Math.min(1, (cycle - 2.6) / 1.8)
        const s = Math.max(0.001, 1 - heal)
        world.crater.scale.set(s, s, s)
        world.safetyCone.visible = heal < 0.85
      }

      world.garbageGroup.visible = active.code === 'SANITATION'
      world.flowersGroup.visible = active.code === 'SANITATION'
      if (active.code === 'SANITATION') {
        const clean = cycle < 2.6 ? 0 : Math.min(1, (cycle - 2.6) / 1.8)
        const gs = Math.max(0.001, 1 - clean)
        world.garbageGroup.scale.set(gs, gs, gs)
        world.flowersGroup.scale.setScalar(Math.max(0.001, clean))
      }

      world.waterGroup.visible = active.code === 'WATER'
      if (active.code === 'WATER') {
        const sealed = cycle >= 4.2
        const leakRatio = sealed ? Math.max(0.05, 1 - (cycle - 4.2) / 1.4) : 1
        world.puddle.scale.setScalar(leakRatio)
        world.valveWheel.rotation.z = sealed ? Math.PI : cycle * 0.6
        world.waterDrops.forEach((drop, i) => {
          drop.visible = !sealed
          const phase = ((now * 0.003) + i * 0.2) % 1
          drop.position.y = 0.24 - phase * 0.15
        })
      }

      const lampOn = isLighting && cycle >= 4.0
      world.bulbMat.emissiveIntensity = THREE.MathUtils.lerp(world.bulbMat.emissiveIntensity, lampOn ? 1.8 : 0, 0.12)
      world.lampLight.intensity = THREE.MathUtils.lerp(world.lampLight.intensity, lampOn ? 3.4 : 0, 0.12)
      world.lampGlowCone.material.opacity = THREE.MathUtils.lerp(world.lampGlowCone.material.opacity, lampOn ? 0.24 : 0, 0.12)

      renderer.render(scene, camera)
    }

    animState.rafId = requestAnimationFrame(animate)

    return () => {
      cancelAnimationFrame(animState.rafId)
      ro.disconnect()
      renderer.dispose()
      scene.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose()
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose())
          else obj.material.dispose()
        }
      })
    }
  }, [webglSupported])

  return (
    <section className="categories section" id="categories">
      {/* A. ONE Section Heading */}
      <div className="section-heading">
        <div>
          <span className="eyebrow">WHAT NEEDS ATTENTION?</span>
          <h2>Report issues around you</h2>
        </div>
      </div>

      {/* B. ONE Compact Category Selector Row */}
      <div className="explorer-selector-row" role="tablist" aria-label="Civic issue categories">
        {CATEGORIES.map((category) => {
          const isSelected = category.code === selectedCode
          return (
            <button
              key={category.code}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={`explorer-tab ${isSelected ? 'is-selected' : ''}`}
              onClick={() => handleSelectCategory(category.code)}
            >
              <span className="explorer-tab-icon" aria-hidden="true">{category.icon}</span>
              <span className="explorer-tab-name">{category.name}</span>
              <span className="explorer-tab-arrow" aria-hidden="true">↗</span>
            </button>
          )
        })}
      </div>

      {/* C & D. ONE Main Panel: Left = 3D Scene, Right = Concise Info Area */}
      <div className="explorer-panel" role="tabpanel" aria-label={activeCategory.name}>
        <div className={`explorer-stage ${selectedCode === 'LIGHTING' ? 'is-evening' : ''}`}>
          {webglSupported ? (
            <div ref={mountRef} className="explorer-canvas-host" />
          ) : (
            <div className="explorer-fallback">
              <span>{activeCategory.icon}</span>
              <strong>{activeCategory.name}</strong>
            </div>
          )}
        </div>

        <div className="explorer-info">
          <h3>{activeIssue.label}</h3>
          <p className="explorer-desc">{activeIssue.detail}</p>

          <div className="explorer-chips" role="group" aria-label="Select issue type">
            {activeCategory.issues.map((issue, idx) => {
              const isChipActive = idx === selectedIssueIdx
              return (
                <button
                  key={issue.label}
                  type="button"
                  aria-pressed={isChipActive}
                  className={`explorer-chip ${isChipActive ? 'is-active' : ''}`}
                  onClick={() => handleSelectIssue(idx)}
                >
                  {issue.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            className="button-primary explorer-report-btn"
            onClick={() =>
              onReportIssue?.({
                category: activeCategory.code,
                title: activeIssue.label,
              })
            }
          >
            Report this issue <span>→</span>
          </button>
        </div>
      </div>
    </section>
  )
}

export default CivicIssueExplorer
