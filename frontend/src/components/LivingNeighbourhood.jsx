import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { buildNeighbourhoodScene, isWebGLAvailable } from './neighbourhood3d/sceneBuilder'
import './LivingNeighbourhood.css'

const SCENES = [
  {
    id: 'streetlight',
    label: 'Streetlight',
    cameraPos: new THREE.Vector3(6.8, 6.2, 6.8),
    lookAt: new THREE.Vector3(0.4, 0.6, -0.2),
    dispatchStatus: 'Maintenance crew heading to unlit streetlamp…',
    repairStatus: 'Technician restoring streetlight power…',
    successStatus: '✓ Streetlight illuminated — Issue Resolved',
    vanTarget: new THREE.Vector3(0.15, 0.08, 0.25),
    workerPos: new THREE.Vector3(0.45, 0.08, -0.05),
  },
  {
    id: 'road',
    label: 'Road',
    cameraPos: new THREE.Vector3(7.2, 6.0, 7.2),
    lookAt: new THREE.Vector3(1.2, 0.2, 0.6),
    dispatchStatus: 'Paving vehicle dispatched to Central Avenue…',
    repairStatus: 'Repairing asphalt surface & clearing cone…',
    successStatus: '✓ Road surface restored — Smooth & Safe',
    vanTarget: new THREE.Vector3(0.85, 0.08, 0.65),
    workerPos: new THREE.Vector3(1.25, 0.08, 0.55),
  },
  {
    id: 'cleanliness',
    label: 'Cleanliness',
    cameraPos: new THREE.Vector3(7.4, 6.4, 7.8),
    lookAt: new THREE.Vector3(1.8, 0.2, 2.1),
    dispatchStatus: 'Sanitation unit en route to Public Park…',
    repairStatus: 'Collecting waste & restoring green space…',
    successStatus: '✓ Public park cleaned — Community Improved',
    vanTarget: new THREE.Vector3(0.9, 0.08, 2.0),
    workerPos: new THREE.Vector3(1.65, 0.08, 2.15),
  },
]

const DEPOT_START = new THREE.Vector3(-0.6, 0.08, -1.6)
const SCENE_DURATION_S = 8.0

function LivingNeighbourhood() {
  const mountRef = useRef(null)
  const activeSceneRef = useRef(0)
  const sceneStartTimeRef = useRef(0)
  const lastUiBucketRef = useRef(-1)

  const [sceneIdx, setSceneIdx] = useState(0)
  const [statusLabel, setStatusLabel] = useState(SCENES[0].dispatchStatus)
  const [isSuccess, setIsSuccess] = useState(false)
  const [webglSupported] = useState(() => isWebGLAvailable())

  function handleSelectScene(idx) {
    activeSceneRef.current = idx
    sceneStartTimeRef.current = performance.now()
    lastUiBucketRef.current = -1
    setSceneIdx(idx)
    setIsSuccess(false)
    setStatusLabel(SCENES[idx].dispatchStatus)
  }

  useEffect(() => {
    const container = mountRef.current
    if (!container || !webglSupported) return

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    const isMobile = window.innerWidth <= 640

    // ── Renderer ──
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.08

    const width = container.clientWidth || 460
    const height = container.clientHeight || 320
    renderer.setSize(width, height)
    container.replaceChildren(renderer.domElement)

    // ── Scene & Isometric Camera ──
    const scene = new THREE.Scene()
    scene.fog = new THREE.FogExp2(0xeaf6f1, 0.022)

    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 60)
    const currentCamPos = SCENES[0].cameraPos.clone()
    const currentLookAt = SCENES[0].lookAt.clone()
    camera.position.copy(currentCamPos)
    camera.lookAt(currentLookAt)

    // ── Warm Architectural Lighting ──
    const hemiLight = new THREE.HemisphereLight(0xf0fdf9, 0xb7d9cc, 1.05)
    scene.add(hemiLight)

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.45)
    sunLight.position.set(7.5, 11.5, 5.5)
    sunLight.castShadow = true
    sunLight.shadow.mapSize.width = isMobile ? 1024 : 2048
    sunLight.shadow.mapSize.height = isMobile ? 1024 : 2048
    sunLight.shadow.camera.near = 1
    sunLight.shadow.camera.far = 28
    const d = 6.2
    sunLight.shadow.camera.left = -d
    sunLight.shadow.camera.right = d
    sunLight.shadow.camera.top = d
    sunLight.shadow.camera.bottom = -d
    sunLight.shadow.bias = -0.0005
    scene.add(sunLight)

    const rimLight = new THREE.DirectionalLight(0x99f6e4, 0.35)
    rimLight.position.set(-6, 4, -6)
    scene.add(rimLight)

    // ── Build 3D Neighbourhood ──
    const world = buildNeighbourhoodScene(scene)

    // ── Responsive ResizeObserver ──
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const w = Math.max(200, Math.floor(entry.contentRect.width))
      const h = Math.max(200, Math.floor(entry.contentRect.height))
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
      renderer.render(scene, camera)
    })
    ro.observe(container)

    // ── Animation Loop ──
    const animState = { rafId: 0 }
    let lastTime = performance.now()
    sceneStartTimeRef.current = lastTime
    lastUiBucketRef.current = -1
    let totalTime = 0

    function animate(now) {
      animState.rafId = requestAnimationFrame(animate)
      const dt = Math.min(0.05, (now - lastTime) / 1000)
      lastTime = now
      totalTime += dt

      // Advance active scenario clock using real wall-clock time
      let elapsed = (now - sceneStartTimeRef.current) / 1000
      if (elapsed >= SCENE_DURATION_S && !reducedMotion) {
        sceneStartTimeRef.current = now
        elapsed = 0
        const nextIdx = (activeSceneRef.current + 1) % SCENES.length
        activeSceneRef.current = nextIdx
        setSceneIdx(nextIdx)
        lastUiBucketRef.current = -1
      }

      const active = SCENES[activeSceneRef.current]
      const t = reducedMotion ? 5.6 : elapsed

      // Update React status label only when phase bucket changes
      const bucket = t < 2.2 ? 0 : t < 4.5 ? 1 : 2
      if (bucket !== lastUiBucketRef.current) {
        lastUiBucketRef.current = bucket
        if (bucket === 0) {
          setIsSuccess(false)
          setStatusLabel(active.dispatchStatus)
        } else if (bucket === 1) {
          setIsSuccess(false)
          setStatusLabel(active.repairStatus)
        } else {
          setIsSuccess(true)
          setStatusLabel(active.successStatus)
        }
      }

      // Smooth Camera Focus + Gentle Orbit Breathing
      const breathX = reducedMotion ? 0 : Math.sin(totalTime * 0.45) * 0.35
      const breathZ = reducedMotion ? 0 : Math.cos(totalTime * 0.38) * 0.25
      const desiredCam = active.cameraPos.clone().add(new THREE.Vector3(breathX, 0, breathZ))
      currentCamPos.lerp(desiredCam, 0.04)
      currentLookAt.lerp(active.lookAt, 0.05)
      camera.position.copy(currentCamPos)
      camera.lookAt(currentLookAt)

      // Subtle Platform Float
      if (!reducedMotion) {
        world.root.position.y = Math.sin(totalTime * 0.9) * 0.04
      }

      // Trees gentle wind sway
      if (!reducedMotion) {
        world.trees.forEach(({ canopyPivot }, i) => {
          canopyPivot.rotation.z = Math.sin(totalTime * 1.4 + i) * 0.045
          canopyPivot.rotation.x = Math.cos(totalTime * 1.1 + i) * 0.03
        })

        // Drifting clouds
        world.clouds.forEach((cloud, i) => {
          cloud.position.x += dt * (i === 0 ? 0.14 : -0.11)
          if (cloud.position.x > 4.0) cloud.position.x = -4.0
          if (cloud.position.x < -4.0) cloud.position.x = 4.0
        })

        // Ambient Cars & Pedestrian
        world.ambientCar1.position.x = 3.8 - ((totalTime * 0.95) % 7.6)
        world.ambientCar2.position.z = -3.8 + ((totalTime * 0.8) % 7.6)
        world.pedestrian.position.x = -3.2 + ((totalTime * 0.42) % 6.4)
      }

      // ── Maintenance Van & Worker Interpolation ──
      const driveProgress = Math.min(1, t / 2.2)
      const smoothDrive = driveProgress * driveProgress * (3 - 2 * driveProgress)
      world.maintenanceVan.position.lerpVectors(DEPOT_START, active.vanTarget, smoothDrive)

      const dir = new THREE.Vector3().subVectors(active.vanTarget, DEPOT_START)
      if (dir.lengthSq() > 0.001) {
        world.maintenanceVan.rotation.y = Math.atan2(-dir.z, dir.x)
      }

      // Worker appears & animates during repair phase (2.2s -> 4.6s)
      if (t >= 2.1 && t < 5.0) {
        world.worker.visible = true
        world.worker.position.copy(active.workerPos)
        world.worker.position.y = 0.08 + Math.abs(Math.sin(totalTime * 7)) * 0.05
      } else {
        world.worker.visible = false
      }

      // ── Scenario-Specific 3D Transformations ──
      // A. Streetlight Repair
      const lampOn = active.id === 'streetlight' && t >= 4.5
      world.bulbMat.emissiveIntensity = THREE.MathUtils.lerp(world.bulbMat.emissiveIntensity, lampOn ? 1.8 : 0, 0.12)
      world.lampLight.intensity = THREE.MathUtils.lerp(world.lampLight.intensity, lampOn ? 3.2 : 0, 0.12)
      world.lampGlowCone.material.opacity = THREE.MathUtils.lerp(world.lampGlowCone.material.opacity, lampOn ? 0.24 : 0, 0.12)

      // B. Pothole Repair
      const isRoadScene = active.id === 'road'
      world.potholeGroup.visible = isRoadScene
      if (isRoadScene) {
        const repairRatio = t < 2.6 ? 0 : Math.min(1, (t - 2.6) / 1.9)
        const s = Math.max(0.001, 1 - repairRatio)
        world.crater.scale.set(s, s, s)
        world.safetyCone.visible = repairRatio < 0.85
      }

      // C. Garbage Cleanup
      const isCleanScene = active.id === 'cleanliness'
      world.garbageGroup.visible = isCleanScene
      world.flowersGroup.visible = isCleanScene
      if (isCleanScene) {
        const cleanRatio = t < 2.6 ? 0 : Math.min(1, (t - 2.6) / 1.9)
        const gs = Math.max(0.001, 1 - cleanRatio)
        world.garbageGroup.scale.set(gs, gs, gs)
        const fs = Math.max(0.001, cleanRatio)
        world.flowersGroup.scale.set(fs, fs, fs)
      }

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
    <div className="hero-visual">
      <div className="visual-card ln3d-card">
        {/* 3D WebGL Viewport */}
        <div className="ln3d-viewport-wrap">
          {webglSupported ? (
            <div ref={mountRef} className="ln3d-canvas-host" />
          ) : (
            <div className="ln3d-fallback">
              <strong>3D Living Neighbourhood</strong>
              <span>Interactive WebGL preview unavailable in this browser.</span>
            </div>
          )}

          {/* Minimal Floating Activity Explanation Label */}
          <div className={`ln3d-status-pill ${isSuccess ? 'is-success' : ''}`} role="status">
            <span className="ln3d-status-dot" aria-hidden="true" />
            <span>{statusLabel}</span>
          </div>
        </div>

        {/* Minimal Selectors Below the 3D Scene */}
        <div className="ln3d-controls" role="tablist" aria-label="Select 3D neighbourhood repair scenario">
          {SCENES.map((sc, idx) => {
            const isActive = idx === sceneIdx
            return (
              <button
                key={sc.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`ln3d-selector ${isActive ? 'is-active' : ''}`}
                onClick={() => handleSelectScene(idx)}
              >
                {sc.label}
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}

export default LivingNeighbourhood
