import type { BuildingData, DefaultLocation } from './type'
import { useAtomValue } from 'jotai'
import React, { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
// import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import { threeJSMatrixAtom } from './atom/MatrixAtom'
import { latLonToMeters } from './latLonToMeters'
import { zCameraControlSchema, zMatrix4x4, zSendMessage } from './type'

const WS_URL = import.meta.env.VITE_WEBSOCKET_URL

const ThreeCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLDivElement>(null)
  const threeState = useRef<{
    scene?: THREE.Scene
    camera?: THREE.PerspectiveCamera
    renderer?: THREE.WebGLRenderer
  }>({})

  const threeJSMatrix = useAtomValue(threeJSMatrixAtom)
  const CITY_DATA_PATH = import.meta.env.VITE_BUILDING_DATA_URL_23
  const [cityData, setCityData] = useState<BuildingData[]>([])

  useEffect(() => {
    // 初期化
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000)
    camera.position.set(0, 0, 0)
    scene.add(camera)
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setSize(window.innerWidth, window.innerHeight)
    renderer.setClearColor(new THREE.Color(0x000000))

    // OrbitControls
    // new OrbitControls(camera, renderer.domElement)

    // canvasを追加
    const canvasEl = canvasRef.current
    if (canvasEl) {
      canvasEl.innerHTML = ''
      canvasEl.appendChild(renderer.domElement)
    }
    else {
      document.body.appendChild(renderer.domElement)
    }

    // リサイズ対応
    function handleResize() {
      camera.aspect = window.innerWidth / window.innerHeight
      camera.updateProjectionMatrix()
      renderer.setSize(window.innerWidth, window.innerHeight)
    }
    window.addEventListener('resize', handleResize)

    // threeWorld
    initSky(scene)
    setLight(scene)

    // レンダリング
    function animate() {
      renderer.render(scene, camera)
      requestAnimationFrame(animate)
    }
    animate()

    // 保存
    threeState.current = { scene, camera, renderer }

    // クリーンアップ
    return () => {
      window.removeEventListener('resize', handleResize)
      renderer.dispose()
      if (canvasEl)
        canvasEl.innerHTML = ''
    }
  }, [])

  // WebSocket
  useEffect(() => {
    const socket = new WebSocket(WS_URL)
    function handleMessage(event: MessageEvent) {
      let parsed
      try {
        parsed = JSON.parse(event.data)
      }
      catch (e) {
        console.error('WebSocket message parse error:', e)
        return
      }
      const message = zSendMessage.safeParse(parsed)
      if (!message.success)
        return
      if (message.data.type !== 'message')
        return
      let cameraData = message.data.data
      if (typeof cameraData === 'string') {
        try {
          cameraData = JSON.parse(cameraData)
        }
        catch (e) {
          console.error('Invalid camera control data format (parse error)', e)
          return
        }
      }
      const { camera } = threeState.current
      if (!camera)
        return
      // マトリックス
      const matrix4x4 = zMatrix4x4.safeParse(cameraData)
      if (matrix4x4.success) {
        const matrix = new THREE.Matrix4().fromArray(matrix4x4.data.flat())
        const moveMatrix = new THREE.Matrix4().multiplyMatrices(matrix, threeJSMatrix)
        camera.matrix.copy(moveMatrix)
        camera.matrix.decompose(camera.position, camera.quaternion, camera.scale)
        camera.updateProjectionMatrix()
      }
      // 位置と回転
      const cameraControlSchema = zCameraControlSchema.safeParse(cameraData)
      if (cameraControlSchema.success) {
        // matrix を作成
        const position = cameraControlSchema.data.position
        const rotation = cameraControlSchema.data.rotation
        const m = new THREE.Matrix4()
        m.makeTranslation(position.x, position.y, position.z)
        const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(
          rotation.x,
          rotation.y,
          rotation.z,
        ))
        m.makeRotationFromQuaternion(quat)
        m.scale(new THREE.Vector3(1, 1, 1)) // スケールは1のまま
        // threeJSMatrixAtomを更新
        const moveMatrix = new THREE.Matrix4().multiplyMatrices(m, threeJSMatrix)
        camera.matrix.copy(moveMatrix)
        camera.matrix.decompose(camera.position, camera.quaternion, camera.scale)
        camera.updateProjectionMatrix()
      }
    }
    socket.addEventListener('message', handleMessage)
    return () => {
      socket.removeEventListener('message', handleMessage)
      socket.close()
    }
  }, [threeJSMatrix])

  // fetch city data
  useEffect(() => {
    fetch(`${CITY_DATA_PATH}`)
      .then(response => response.json())
      .then((data: any[]) => {
        const buildingDatas: BuildingData[] = []
        data.forEach((d) => {
          const buildingData: BuildingData = {
            id: d.id,
            locations: d.location.map((l: DefaultLocation) => {
              const { x, y } = latLonToMeters(+l.lat, +l.lon)
              const { height } = l
              return new THREE.Vector3(x, y, height)
            }),
          }
          buildingDatas.push(buildingData)
        })
        setCityData(buildingDatas)
      })
      .catch((error) => {
        console.error('Error fetching city data:', error)
      })
  }, [CITY_DATA_PATH])

  useEffect(() => {
    if (!cityData.length)
      return
    const { scene } = threeState.current
    if (!scene)
      return

    // 新しい建物データを追加
    initPlateau(scene, cityData)
  }, [cityData])

  return <div ref={canvasRef} id="canvas" style={{ width: '100vw', height: '100vh' }} />
}

function setLight(scene: THREE.Scene) {
  const ambientLight = new THREE.AmbientLight(0xFFFFFF)
  scene.add(ambientLight)
}

function initFloor(scene: THREE.Scene, height: number) {
  // 地面を作成
  const geometry = new THREE.PlaneGeometry(100, 100)
  const material = new THREE.MeshBasicMaterial({ color: 0x202020, side: THREE.DoubleSide })
  const floor = new THREE.Mesh(geometry, material)
  floor.rotation.x = -Math.PI / 2 // 地面を水平にする
  floor.position.set(0, -height, 0) // 少し下に配置してカメラと重ならないようにする
  scene.add(floor)
}

function initSky(scene: THREE.Scene) {
  const sky = new Sky()
  sky.scale.setScalar(450000)
  scene.add(sky)
  const sky_uniforms: any = (sky.material as any).uniforms || (sky.material as any).getUniforms?.()
  if (!sky_uniforms)
    return
  if (sky_uniforms.turbidity)
    sky_uniforms.turbidity.value = 10
  if (sky_uniforms.rayleigh)
    sky_uniforms.rayleigh.value = 2
  if (sky_uniforms.luminance)
    sky_uniforms.luminance.value = 1
  if (sky_uniforms.mieCoefficient)
    sky_uniforms.mieCoefficient.value = 0.005
  if (sky_uniforms.mieDirectionalG)
    sky_uniforms.mieDirectionalG.value = 0.8
  const sunSphere = new THREE.Mesh(
    new THREE.SphereGeometry(200, 16, 8),
    new THREE.MeshBasicMaterial({ color: 0xFFFFFF }),
  )
  scene.add(sunSphere)
  const theta = Math.PI * -0.01
  const phi = 2 * Math.PI * -0.25
  const distance = 400000
  sunSphere.position.x = distance * Math.cos(phi)
  sunSphere.position.y = distance * Math.sin(phi) * Math.sin(theta)
  sunSphere.position.z = distance * Math.sin(phi) * Math.cos(theta)
  sunSphere.visible = true
  if (sky_uniforms.sunPosition && sky_uniforms.sunPosition.value) {
    sky_uniforms.sunPosition.value.copy(sunSphere.position)
  }
}
function initPlateau(scene: THREE.Scene, buildingData: BuildingData[]) {
  // 全建物の重心を算出
  const center = new THREE.Vector3()
  let total = 0
  buildingData.forEach((building) => {
    building.locations.forEach((location) => {
      center.add(location)
      total++
    })
  })
  if (total > 0)
    center.divideScalar(total)

  const scale = 0.01
  buildingData.forEach((building) => {
    // 高さごとにグループ化
    const floorHeight = Math.min(...building.locations.map(l => l.z))
    const roofHeight = Math.max(...building.locations.map(l => l.z))
    // floor/roofの頂点抽出
    const floorVertices: THREE.Vector3[] = []
    const roofVertices: THREE.Vector3[] = []
    building.locations.forEach((location) => {
      const shifted = new THREE.Vector3().copy(location).sub(center).multiplyScalar(scale)
      if (Math.abs(location.z - floorHeight) < 1e-3) {
        // XY平面でユニークな頂点のみ
        if (!floorVertices.some(v => Math.abs(v.x - shifted.x) < 1e-6 && Math.abs(v.y - shifted.y) < 1e-6)) {
          floorVertices.push(new THREE.Vector3(shifted.x, shifted.y, shifted.z))
        }
      }
      if (Math.abs(location.z - roofHeight) < 1e-3) {
        if (!roofVertices.some(v => Math.abs(v.x - shifted.x) < 1e-6 && Math.abs(v.y - shifted.y) < 1e-6)) {
          roofVertices.push(new THREE.Vector3(shifted.x, shifted.y, shifted.z))
        }
      }
    })
    if (floorVertices.length < 3)
      return

    // // 床ポリゴン（ShapeGeometry）
    // const shape = new THREE.Shape()
    // floorVertices.forEach((v, i) => {
    //   if (i === 0)
    //     shape.moveTo(v.x, v.y)
    //   else shape.lineTo(v.x, v.y)
    // })
    // const floorGeom = new THREE.ShapeGeometry(shape)
    // floorGeom.translate(0, 0, floorHeight * scale)
    // const floorMat = new THREE.MeshBasicMaterial({ color: 0xCCCCCC, side: THREE.DoubleSide })
    // const floorMesh = new THREE.Mesh(floorGeom, floorMat)
    // floorMesh.rotation.x = -Math.PI / 2 // 床を水平にする
    // scene.add(floorMesh)

    // // 屋根ポリゴン（ShapeGeometry）
    // if (roofVertices.length >= 3) {
    //   const roofShape = new THREE.Shape()
    //   roofVertices.forEach((v, i) => {
    //     if (i === 0)
    //       roofShape.moveTo(v.x, v.y)
    //     else roofShape.lineTo(v.x, v.y)
    //   })
    //   const roofGeom = new THREE.ShapeGeometry(roofShape)
    //   roofGeom.translate(0, 0, roofHeight * scale)
    //   const roofMat = new THREE.MeshBasicMaterial({ color: 0x999999, side: THREE.DoubleSide })
    //   const roofMesh = new THREE.Mesh(roofGeom, roofMat)
    //   roofMesh.rotation.x = -Math.PI / 2 // 屋根を水平にする
    //   scene.add(roofMesh)
    // }

    // 壁面（floorとroofの頂点を順に結ぶ）
    for (let i = 0; i < floorVertices.length; i++) {
      const next = (i + 1) % floorVertices.length
      const v1 = floorVertices[i]
      const v2 = floorVertices[next]
      // 対応するroof頂点を探す
      const r1 = roofVertices.find(v => Math.abs(v.x - v1.x) < 1e-6 && Math.abs(v.y - v1.y) < 1e-6)
      const r2 = roofVertices.find(v => Math.abs(v.x - v2.x) < 1e-6 && Math.abs(v.y - v2.y) < 1e-6)
      if (r1 && r2) {
        // 四角形ポリゴン（2三角形）
        const wallGeom = new THREE.BufferGeometry()
        const wallVerts = [
          v1.x,
          v1.y,
          v1.z,
          v2.x,
          v2.y,
          v2.z,
          r2.x,
          r2.y,
          r2.z,
          r1.x,
          r1.y,
          r1.z,
        ]
        const indices = [0, 1, 2, 0, 2, 3]
        wallGeom.setAttribute('position', new THREE.Float32BufferAttribute(wallVerts, 3))
        wallGeom.setIndex(indices)
        wallGeom.computeVertexNormals()
        const wallMat = new THREE.MeshBasicMaterial({ color: 0xAAAAAA, side: THREE.DoubleSide })
        const wallMesh = new THREE.Mesh(wallGeom, wallMat)
        wallMesh.rotation.x = -Math.PI / 2
        scene.add(wallMesh)

        // 壁面の辺（エッジ）を描画
        const edgeVerts = [
          v1.x,
          v1.y,
          v1.z,
          v2.x,
          v2.y,
          v2.z,
          r1.x,
          r1.y,
          r1.z,
          r2.x,
          r2.y,
          r2.z,
          v1.x,
          v1.y,
          v1.z,
          r1.x,
          r1.y,
          r1.z,
          v2.x,
          v2.y,
          v2.z,
          r2.x,
          r2.y,
          r2.z,
        ]
        const edgeGeom = new THREE.BufferGeometry()
        edgeGeom.setAttribute('position', new THREE.Float32BufferAttribute(edgeVerts, 3))
        const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, linewidth: 5 })
        const edgeLines = new THREE.LineSegments(edgeGeom, edgeMat)
        edgeLines.rotation.x = -Math.PI / 2
        scene.add(edgeLines)
      }
    }

    // Floorを貼る
    initFloor(scene, floorHeight * scale * 1.3)
  })
}

export default ThreeCanvas
