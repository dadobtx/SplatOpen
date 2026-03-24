// ============================================
//  SplatOpen — Main Application
//  Gaussian Splatting 3D Scene Editor
// ============================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';

// ============================================
//  App State
// ============================================
const state = {
    scene: null,
    camera: null,
    renderer: null,
    orbitControls: null,
    transformControls: null,
    splatViewer: null,
    sceneObjects: [],       // All user-added 3D objects
    selectedObject: null,   // Currently selected object
    objectIdCounter: 0,
    sceneLoaded: false,
    raycaster: new THREE.Raycaster(),
    mouse: new THREE.Vector2(),
    currentTransformMode: 'translate',
    justFinishedDragging: false
};

// ============================================
//  Initialization
// ============================================
function init() {
    setupRenderer();
    setupScene();
    setupCamera();
    setupControls();
    setupLighting();
    setupEventListeners();
    setupUI();
    animate();
}

function setupRenderer() {
    const container = document.getElementById('canvas-container');
    state.renderer = new THREE.WebGLRenderer({
        antialias: false,
        alpha: true,
        powerPreference: 'high-performance'
    });
    state.renderer.setSize(container.clientWidth, container.clientHeight);
    state.renderer.setPixelRatio(1);
    state.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(state.renderer.domElement);
}

function setupScene() {
    state.scene = new THREE.Scene();
    // Subtle environment
    state.scene.background = new THREE.Color(0x0a0a0f);
}

function setupCamera() {
    const container = document.getElementById('canvas-container');
    const aspect = container.clientWidth / container.clientHeight;
    state.camera = new THREE.PerspectiveCamera(60, aspect, 0.01, 1000);
    state.camera.position.set(0, 2, 5);
    state.camera.lookAt(0, 0, 0);
}

function setupControls() {
    // Orbit controls — full spherical rotation allowed
    state.orbitControls = new OrbitControls(state.camera, state.renderer.domElement);
    state.orbitControls.enableDamping = true;
    state.orbitControls.dampingFactor = 0.08;
    state.orbitControls.screenSpacePanning = true;
    state.orbitControls.maxDistance = 200;
    state.orbitControls.minDistance = 0.01;
    // Allow full vertical rotation (no polar angle limits)
    state.orbitControls.minPolarAngle = 0;
    state.orbitControls.maxPolarAngle = Math.PI;
    // Middle mouse button = pan, left = orbit, right = pan, scroll = zoom
    state.orbitControls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN
    };

    // Transform controls
    state.transformControls = new TransformControls(state.camera, state.renderer.domElement);
    state.transformControls.setSize(0.7);
    state.scene.add(state.transformControls);

    // Disable orbit when using transform
    state.transformControls.addEventListener('dragging-changed', (event) => {
        state.orbitControls.enabled = !event.value;
        if (!event.value) {
            // Se acaba de soltar el click luego de arrastrar/rotar/escalar
            state.justFinishedDragging = true;
            // Damos 100ms de gracia para ignorar el 'click' final nativo de HTML
            setTimeout(() => state.justFinishedDragging = false, 100);
        }
    });

    // Update properties panel when transform changes
    state.transformControls.addEventListener('change', () => {
        if (state.selectedObject) {
            updatePropertiesPanel();
        }
    });
}

function setupLighting() {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    state.scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
    dirLight.position.set(5, 10, 5);
    state.scene.add(dirLight);

    const dirLight2 = new THREE.DirectionalLight(0x8b9dc3, 0.3);
    dirLight2.position.set(-5, 5, -5);
    state.scene.add(dirLight2);
}

// ============================================
//  Splat Loading
// ============================================

// Detect the scene format from a filename or URL
function detectSplatFormat(nameOrUrl) {
    const lower = nameOrUrl.toLowerCase();
    if (lower.endsWith('.ply')) return GaussianSplats3D.SceneFormat.Ply;
    if (lower.endsWith('.splat')) return GaussianSplats3D.SceneFormat.Splat;
    if (lower.endsWith('.ksplat')) return GaussianSplats3D.SceneFormat.KSplat;
    return undefined;
}

async function loadSplatScene(source, isRestoring = false) {
    showLoading('Cargando escena Gaussian Splatting...');

    try {
        // Remove old viewer if exists
        if (state.splatViewer) {
            state.scene.remove(state.splatViewer);
            try { state.splatViewer.dispose && state.splatViewer.dispose(); } catch (e) { }
            state.splatViewer = null;
        }

        // Create the DropInViewer (extends THREE.Group — can be rotated directly)
        state.splatViewer = new GaussianSplats3D.DropInViewer({
            gpuAcceleratedSort: true,
            sharedMemoryForWorkers: false,
            sceneRevealMode: GaussianSplats3D.SceneRevealMode.Instant
        });

        state.scene.add(state.splatViewer);

        // Determine format and URL
        let url = source;
        let format;
        
        state.splatSource = null;
        state.originalSplatFile = null;

        if (source instanceof File) {
            url = URL.createObjectURL(source);
            format = detectSplatFormat(source.name);
            console.log(`Loading local file: ${source.name}, detected format:`, format);
            state.splatSource = { type: 'file', name: source.name };
            state.originalSplatFile = source; // Keep a reference for saving
        } else {
            format = detectSplatFormat(source);
            console.log(`Loading URL: ${source}, detected format:`, format);
            state.splatSource = { type: 'url', url: source };
        }

        const sceneOptions = {
            splatAlphaRemovalThreshold: 20,
            showLoadingUI: false,
            progressiveLoad: true
        };

        if (format !== undefined) {
            sceneOptions.format = format;
        }

        await state.splatViewer.addSplatScene(url, sceneOptions);

        state.sceneLoaded = true;
        hideWelcomeOverlay();
        updateStatus('Escena cargada', true);
        
        if (!isRestoring) {
            showToast('Escena cargada exitosamente', 'success');
            centerCameraOnScene();
            document.getElementById('scene-orientation-section').style.display = '';
            resetSceneOrientation();
        } else {
            // Cuando restauramos, solo aseguramos que el panel se vea y aplicamos la rotación 
            // que loadScene ya había seteado en los deslizadores.
            document.getElementById('scene-orientation-section').style.display = '';
            applySceneOrientation();
        }
    } catch (error) {
        console.error('Error loading splat scene:', error);
        showToast('Error al cargar la escena: ' + error.message, 'error');

        if (state.splatViewer) {
            state.scene.remove(state.splatViewer);
            state.splatViewer = null;
        }
    } finally {
        hideLoading();
    }
}

// Apply current orientation sliders to the DropInViewer (real-time, no reload)
function applySceneOrientation() {
    if (!state.splatViewer) return;

    const rx = THREE.MathUtils.degToRad(parseFloat(document.getElementById('scene-rot-x').value) || 0);
    const ry = THREE.MathUtils.degToRad(parseFloat(document.getElementById('scene-rot-y').value) || 0);
    const rz = THREE.MathUtils.degToRad(parseFloat(document.getElementById('scene-rot-z').value) || 0);

    state.splatViewer.rotation.set(rx, ry, rz);
}

function resetSceneOrientation() {
    document.getElementById('scene-rot-x').value = 0;
    document.getElementById('scene-rot-y').value = 0;
    document.getElementById('scene-rot-z').value = 0;
    document.getElementById('scene-rot-x-val').textContent = '0°';
    document.getElementById('scene-rot-y-val').textContent = '0°';
    document.getElementById('scene-rot-z-val').textContent = '0°';
    applySceneOrientation();
}

// Center camera on the loaded scene
function centerCameraOnScene() {
    // Position camera at a reasonable distance, looking at origin
    state.camera.position.set(0, 1, 3);
    state.orbitControls.target.set(0, 0, 0);
    state.orbitControls.update();
    console.log('Camera centered on scene origin');
}

// ============================================
//  3D Object Creation
// ============================================
function createTextPanel(text = 'BIENVENIDO', color = '#8b5cf6') {
    const group = new THREE.Group();

    // Create canvas texture for text
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    renderTextToCanvas(ctx, canvas.width, canvas.height, text, color);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;

    // Create plane
    const geometry = new THREE.PlaneGeometry(2, 1);
    const material = new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        roughness: 0.3,
        metalness: 0.1
    });

    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);

    // Add subtle glow border
    const borderGeometry = new THREE.PlaneGeometry(2.05, 1.05);
    const borderMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.15,
        side: THREE.DoubleSide
    });
    const borderMesh = new THREE.Mesh(borderGeometry, borderMaterial);
    borderMesh.position.z = -0.001;
    group.add(borderMesh);

    // Metadata
    group.userData = {
        id: ++state.objectIdCounter,
        type: 'text',
        name: `Texto ${state.objectIdCounter}`,
        text: text,
        color: color,
        opacity: 0.92,
        canvas: canvas,
        texture: texture,
        mainMesh: mesh,
        borderMesh: borderMesh
    };

    group.position.set(0, 1.5, 0);
    return group;
}

function createInfoCard(title = 'Info Card', lines = ['Línea 1', 'Línea 2', 'Línea 3'], color = '#60a5fa') {
    const group = new THREE.Group();

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 384;
    const ctx = canvas.getContext('2d');

    renderCardToCanvas(ctx, canvas.width, canvas.height, title, lines, color);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;

    const geometry = new THREE.PlaneGeometry(1.8, 1.35);
    const material = new THREE.MeshStandardMaterial({
        map: texture,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        roughness: 0.3,
        metalness: 0.1
    });

    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);

    // Border glow
    const borderGeometry = new THREE.PlaneGeometry(1.85, 1.4);
    const borderMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.12,
        side: THREE.DoubleSide
    });
    const borderMesh = new THREE.Mesh(borderGeometry, borderMaterial);
    borderMesh.position.z = -0.001;
    group.add(borderMesh);

    group.userData = {
        id: ++state.objectIdCounter,
        type: 'card',
        name: `Tarjeta ${state.objectIdCounter}`,
        text: title,
        lines: lines,
        color: color,
        opacity: 0.92,
        canvas: canvas,
        texture: texture,
        mainMesh: mesh,
        borderMesh: borderMesh
    };

    group.position.set(1, 1, 0);
    return group;
}

function createArrow(color = '#34d399') {
    const group = new THREE.Group();

    // Shaft
    const shaftGeometry = new THREE.CylinderGeometry(0.04, 0.04, 1.2, 8);
    const shaftMaterial = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.4,
        metalness: 0.6
    });
    const shaft = new THREE.Mesh(shaftGeometry, shaftMaterial);
    shaft.rotation.z = -Math.PI / 2;
    shaft.position.x = -0.2;
    group.add(shaft);

    // Head
    const headGeometry = new THREE.ConeGeometry(0.12, 0.3, 8);
    const headMaterial = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.4,
        metalness: 0.6,
        emissive: new THREE.Color(color),
        emissiveIntensity: 0.2
    });
    const head = new THREE.Mesh(headGeometry, headMaterial);
    head.rotation.z = -Math.PI / 2;
    head.position.x = 0.55;
    group.add(head);

    group.userData = {
        id: ++state.objectIdCounter,
        type: 'arrow',
        name: `Flecha ${state.objectIdCounter}`,
        text: '',
        color: color,
        opacity: 1.0
    };

    group.position.set(0, 0.5, 1);
    return group;
}

function createSphere(color = '#fb923c') {
    const group = new THREE.Group();

    const geometry = new THREE.SphereGeometry(0.3, 32, 32);
    const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.2,
        metalness: 0.8,
        transparent: true,
        opacity: 0.85,
        emissive: new THREE.Color(color),
        emissiveIntensity: 0.15
    });
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);

    // Wireframe overlay
    const wireGeometry = new THREE.SphereGeometry(0.305, 16, 16);
    const wireMaterial = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color),
        wireframe: true,
        transparent: true,
        opacity: 0.2
    });
    const wireMesh = new THREE.Mesh(wireGeometry, wireMaterial);
    group.add(wireMesh);

    group.userData = {
        id: ++state.objectIdCounter,
        type: 'sphere',
        name: `Esfera ${state.objectIdCounter}`,
        text: '',
        color: color,
        opacity: 0.85
    };

    group.position.set(-1, 0.5, 0);
    return group;
}

function createCube(color = '#f87171') {
    const group = new THREE.Group();

    const geometry = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.3,
        metalness: 0.7,
        transparent: true,
        opacity: 0.85
    });
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);

    // Edges
    const edgesGeometry = new THREE.EdgesGeometry(geometry);
    const edgesMaterial = new THREE.LineBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.4
    });
    const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
    group.add(edges);

    group.userData = {
        id: ++state.objectIdCounter,
        type: 'cube',
        name: `Cubo ${state.objectIdCounter}`,
        text: '',
        color: color,
        opacity: 0.85
    };

    group.position.set(1, 0.5, 1);
    return group;
}

function createPlane(color = '#6366f1') {
    const group = new THREE.Group();

    const geometry = new THREE.PlaneGeometry(2, 1.5);
    const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(color),
        roughness: 0.2,
        metalness: 0.5,
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
        emissive: new THREE.Color(color),
        emissiveIntensity: 0.1
    });
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);

    // Border
    const borderGeometry = new THREE.EdgesGeometry(geometry);
    const borderMaterial = new THREE.LineBasicMaterial({
        color: new THREE.Color(color),
        transparent: true,
        opacity: 0.5
    });
    const border = new THREE.LineSegments(borderGeometry, borderMaterial);
    group.add(border);

    group.userData = {
        id: ++state.objectIdCounter,
        type: 'plane',
        name: `Plano ${state.objectIdCounter}`,
        text: '',
        color: color,
        opacity: 0.6
    };

    group.position.set(0, 1, -1);
    return group;
}

// ============================================
//  Canvas Renderers for Textures
// ============================================
function renderTextToCanvas(ctx, w, h, text, color) {
    // Background
    ctx.clearRect(0, 0, w, h);

    // Rounded rect background
    const r = 16;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.fillStyle = 'rgba(15, 15, 25, 0.88)';
    ctx.fill();

    // Border
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, h - 4, r - 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.5;
    ctx.stroke();
    ctx.globalAlpha = 1.0;

    // Top accent bar
    ctx.fillStyle = color;
    ctx.fillRect(20, 12, 60, 3);

    // Text
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 42px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Word wrap
    const words = text.split(' ');
    let line = '';
    const lineHeight = 50;
    const maxWidth = w - 60;
    const lines = [];

    for (const word of words) {
        const testLine = line + (line ? ' ' : '') + word;
        const metrics = ctx.measureText(testLine);
        if (metrics.width > maxWidth && line) {
            lines.push(line);
            line = word;
        } else {
            line = testLine;
        }
    }
    lines.push(line);

    const totalHeight = lines.length * lineHeight;
    const startY = (h - totalHeight) / 2 + lineHeight / 2;

    lines.forEach((l, i) => {
        ctx.fillText(l, w / 2, startY + i * lineHeight);
    });
}

function renderCardToCanvas(ctx, w, h, title, lines, color) {
    ctx.clearRect(0, 0, w, h);

    // Background
    const r = 16;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, r);
    ctx.fillStyle = 'rgba(15, 15, 25, 0.9)';
    ctx.fill();

    // Border
    ctx.beginPath();
    ctx.roundRect(2, 2, w - 4, h - 4, r - 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.4;
    ctx.stroke();
    ctx.globalAlpha = 1.0;

    // Left accent bar
    ctx.fillStyle = color;
    ctx.fillRect(0, 20, 4, h - 40);

    // Title
    ctx.fillStyle = color;
    ctx.font = 'bold 28px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(title, 24, 30);

    // Separator
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(24, 70, w - 48, 1);

    // Lines
    ctx.fillStyle = '#d0d0e8';
    ctx.font = '20px Inter, sans-serif';
    lines.forEach((line, i) => {
        ctx.fillText(line, 24, 90 + i * 36);
    });
}

// ============================================
//  Object Management
// ============================================
function addObjectToScene(object) {
    state.scene.add(object);
    state.sceneObjects.push(object);
    updateObjectList();
    selectObject(object);
    hideWelcomeOverlay();
    showToast(`${object.userData.name} agregado`, 'info');
}

function removeObject(object) {
    if (!object) return;

    if (state.selectedObject === object) {
        deselectObject();
    }

    state.transformControls.detach();
    state.scene.remove(object);
    state.sceneObjects = state.sceneObjects.filter(o => o !== object);
    updateObjectList();
    showToast(`${object.userData.name} eliminado`, 'info');
}

function selectObject(object) {
    if (!object) return;

    // Remove old selection highlight
    if (state.selectedObject) {
        setSelectionHighlight(state.selectedObject, false);
    }

    state.selectedObject = object;
    state.transformControls.attach(object);
    state.transformControls.setMode(state.currentTransformMode);
    setSelectionHighlight(object, true);
    updateObjectList();
    showPropertiesPanel(object);
}

function deselectObject() {
    if (state.selectedObject) {
        setSelectionHighlight(state.selectedObject, false);
    }
    state.selectedObject = null;
    state.transformControls.detach();
    updateObjectList();
    hidePropertiesPanel();
}

function setSelectionHighlight(object, selected) {
    object.traverse((child) => {
        if (child.isMesh && child.material) {
            if (selected) {
                child.material._origEmissiveIntensity = child.material.emissiveIntensity || 0;
                child.material.emissiveIntensity = (child.material._origEmissiveIntensity || 0) + 0.15;
            } else {
                child.material.emissiveIntensity = child.material._origEmissiveIntensity || 0;
            }
        }
    });
}

function loadObjModel(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        const objString = e.target.result;
        const loader = new OBJLoader();
        
        showLoading('Cargando modelo OBJ...');
        
        // Use timeout to allow UI to update the loading spinner
        setTimeout(() => {
            try {
                const object = loader.parse(objString);
                
                // Normalize object scale / position
                const box = new THREE.Box3().setFromObject(object);
                const center = box.getCenter(new THREE.Vector3());
                const size = box.getSize(new THREE.Vector3());
                
                const maxDim = Math.max(size.x, size.y, size.z, 0.001);
                const scale = 1.0 / maxDim; // Normalize to 1 unit size
                
                object.scale.set(scale, scale, scale);
                object.position.sub(center.multiplyScalar(scale));
                
                const group = new THREE.Group();
                group.add(object);
                
                const defaultColor = '#94a3b8'; 
                
                object.traverse((child) => {
                    if (child.isMesh) {
                        child.material = new THREE.MeshStandardMaterial({
                            color: new THREE.Color(defaultColor),
                            roughness: 0.4,
                            metalness: 0.2,
                            side: THREE.DoubleSide
                        });
                    }
                });
                
                group.userData = {
                    id: ++state.objectIdCounter,
                    type: 'obj',
                    name: file.name.replace('.obj', ''),
                    text: '',
                    color: defaultColor,
                    opacity: 1.0,
                    objString: objString // Save the raw OBJ data to allow serialization
                };
                
                group.position.set(0, 0, 0);
                
                addObjectToScene(group);
                hideLoading();
            } catch (error) {
                console.error('Error loading OBJ:', error);
                hideLoading();
                showToast('Error al cargar archivo OBJ', 'error');
            }
        }, 50);
    };
    reader.readAsText(file);
}

// ============================================
//  Object Texture Updates
// ============================================
function updateTextPanelTexture(object) {
    const { canvas, texture, text, color } = object.userData;
    if (!canvas || !texture) return;

    const ctx = canvas.getContext('2d');
    if (object.userData.type === 'text') {
        renderTextToCanvas(ctx, canvas.width, canvas.height, text, color);
    } else if (object.userData.type === 'card') {
        renderCardToCanvas(ctx, canvas.width, canvas.height, text, object.userData.lines || [], color);
    }
    texture.needsUpdate = true;
}

function updateObjectColor(object, hexColor) {
    object.userData.color = hexColor;
    const color = new THREE.Color(hexColor);

    object.traverse((child) => {
        if (child.isMesh && child.material) {
            if (child.material.map) {
                // This is a texture-mapped mesh, update the texture
                updateTextPanelTexture(object);
            } else {
                child.material.color.copy(color);
                if (child.material.emissive) {
                    child.material.emissive.copy(color);
                }
            }
        }
        if (child.isLineSegments && child.material) {
            child.material.color.copy(color);
        }
    });
}

function updateObjectOpacity(object, opacity) {
    object.userData.opacity = opacity;
    const mainMesh = object.userData.mainMesh || object.children[0];
    if (mainMesh && mainMesh.material) {
        mainMesh.material.opacity = opacity;
    }
}

// ============================================
//  UI Management
// ============================================
function updateObjectList() {
    const listEl = document.getElementById('object-list');

    if (state.sceneObjects.length === 0) {
        listEl.innerHTML = '<div class="empty-list-msg"><span>No hay objetos en la escena</span></div>';
        return;
    }

    listEl.innerHTML = state.sceneObjects.map(obj => {
        const isSelected = state.selectedObject === obj;
        const typeIcons = {
            text: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7V4h16v3M9 20h6M12 4v16"/></svg>',
            card: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="18" rx="2"/><line x1="6" y1="8" x2="18" y2="8"/></svg>',
            arrow: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>',
            sphere: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>',
            cube: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8l-9-5-9 5v8l9 5z"/></svg>',
            plane: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/></svg>',
            obj: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8l-9-5-9 5v8l9 5z"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></svg>'
        };

        return `
            <div class="object-item ${isSelected ? 'selected' : ''}" data-id="${obj.userData.id}">
                <span class="item-icon">${typeIcons[obj.userData.type] || ''}</span>
                <span class="item-name">${obj.userData.name}</span>
                <button class="item-delete" data-delete-id="${obj.userData.id}" title="Eliminar">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                    </svg>
                </button>
            </div>
        `;
    }).join('');

    // Event listeners
    listEl.querySelectorAll('.object-item').forEach(item => {
        item.addEventListener('click', (e) => {
            if (e.target.closest('.item-delete')) return;
            const id = parseInt(item.dataset.id);
            const obj = state.sceneObjects.find(o => o.userData.id === id);
            if (obj) selectObject(obj);
        });
    });

    listEl.querySelectorAll('.item-delete').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.deleteId);
            const obj = state.sceneObjects.find(o => o.userData.id === id);
            if (obj) removeObject(obj);
        });
    });
}

function showPropertiesPanel(object) {
    const panel = document.getElementById('properties-panel');
    panel.style.display = '';

    // Name
    document.getElementById('prop-name').value = object.userData.name;

    // Text
    const textGroup = document.getElementById('prop-text-group');
    if (object.userData.type === 'text' || object.userData.type === 'card') {
        textGroup.style.display = '';
        document.getElementById('prop-text').value = object.userData.text;
    } else {
        textGroup.style.display = 'none';
    }

    // Color
    document.getElementById('prop-color').value = object.userData.color;
    document.getElementById('prop-opacity').value = object.userData.opacity;

    updatePropertiesPanel();
}

function updatePropertiesPanel() {
    const obj = state.selectedObject;
    if (!obj) return;

    // Position
    document.getElementById('prop-pos-x').value = obj.position.x.toFixed(2);
    document.getElementById('prop-pos-y').value = obj.position.y.toFixed(2);
    document.getElementById('prop-pos-z').value = obj.position.z.toFixed(2);

    // Rotation (degrees)
    document.getElementById('prop-rot-x').value = THREE.MathUtils.radToDeg(obj.rotation.x).toFixed(1);
    document.getElementById('prop-rot-y').value = THREE.MathUtils.radToDeg(obj.rotation.y).toFixed(1);
    document.getElementById('prop-rot-z').value = THREE.MathUtils.radToDeg(obj.rotation.z).toFixed(1);

    // Scale
    document.getElementById('prop-scale-x').value = obj.scale.x.toFixed(2);
    document.getElementById('prop-scale-y').value = obj.scale.y.toFixed(2);
    document.getElementById('prop-scale-z').value = obj.scale.z.toFixed(2);
}

function hidePropertiesPanel() {
    document.getElementById('properties-panel').style.display = 'none';
}

function updateStatus(text, active = false) {
    document.getElementById('status-text').textContent = text;
    const dot = document.querySelector('.status-dot');
    if (active) {
        dot.classList.add('active');
    } else {
        dot.classList.remove('active');
    }
}

function hideWelcomeOverlay() {
    const overlay = document.getElementById('welcome-overlay');
    overlay.classList.add('hidden');
}

function showLoading(text = 'Cargando...') {
    const overlay = document.getElementById('loading-overlay');
    overlay.querySelector('.loading-text').textContent = text;
    overlay.classList.remove('hidden');
}

function hideLoading() {
    document.getElementById('loading-overlay').classList.add('hidden');
}

// ============================================
//  Toast Notifications
// ============================================
let toastContainer;

function showToast(message, type = 'info') {
    if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.className = 'toast-container';
        document.body.appendChild(toastContainer);
    }

    const icons = {
        success: '✓',
        error: '✕',
        info: 'ℹ'
    };

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `<span>${icons[type] || ''}</span><span>${message}</span>`;
    toastContainer.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(100%)';
        toast.style.transition = 'all 0.3s ease';
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

// ============================================
//  Event Listeners
// ============================================
function setupEventListeners() {
    // Window resize
    window.addEventListener('resize', onWindowResize);

    // Click to select
    state.renderer.domElement.addEventListener('click', onViewportClick);

    // Keyboard shortcuts
    window.addEventListener('keydown', onKeyDown);

    // Drag and drop on entire page
    document.body.addEventListener('dragover', (e) => e.preventDefault());
    document.body.addEventListener('drop', onBodyDrop);
}

function setupUI() {
    // File input / Drop zone
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('file-input');

    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
    dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        const file = e.dataTransfer.files[0];
        if (file) loadSplatScene(file, false);
    });

    fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) loadSplatScene(file, false);
    });

    // URL load
    document.getElementById('btn-load-url').addEventListener('click', () => {
        const url = document.getElementById('splat-url').value.trim();
        if (url) loadSplatScene(url, false);
        else showToast('Introduce una URL válida', 'error');
    });

    // Enter key on URL input
    document.getElementById('splat-url').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            document.getElementById('btn-load-url').click();
        }
    });

    // Save scene state
    document.getElementById('btn-save-scene').addEventListener('click', saveScene);
    
    // Load scene state
    document.getElementById('btn-load-scene').addEventListener('click', () => {
        document.getElementById('file-input-scene').click();
    });
    
    document.getElementById('file-input-scene').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) loadScene(file);
        e.target.value = '';
    });

    // Welcome buttons
    document.getElementById('btn-welcome-load').addEventListener('click', () => fileInput.click());
    document.getElementById('btn-welcome-demo').addEventListener('click', () => {
        hideWelcomeOverlay();
        updateStatus('Modo libre', true);
        showToast('Modo libre activado. Agrega objetos 3D desde el panel lateral.', 'info');

        // Add a grid helper for reference
        const gridHelper = new THREE.GridHelper(20, 20, 0x252538, 0x1a1a28);
        state.scene.add(gridHelper);
    });

    // Add object buttons
    document.getElementById('btn-add-text').addEventListener('click', () => {
        addObjectToScene(createTextPanel());
    });
    document.getElementById('btn-add-card').addEventListener('click', () => {
        addObjectToScene(createInfoCard());
    });
    document.getElementById('btn-add-arrow').addEventListener('click', () => {
        addObjectToScene(createArrow());
    });
    document.getElementById('btn-add-sphere').addEventListener('click', () => {
        addObjectToScene(createSphere());
    });
    document.getElementById('btn-add-cube').addEventListener('click', () => {
        addObjectToScene(createCube());
    });
    document.getElementById('btn-add-plane').addEventListener('click', () => {
        addObjectToScene(createPlane());
    });
    
    document.getElementById('btn-add-obj').addEventListener('click', () => {
        document.getElementById('file-input-obj').click();
    });
    
    document.getElementById('file-input-obj').addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) loadObjModel(file);
        e.target.value = '';
    });

    // Transform mode buttons
    document.querySelectorAll('.toolbar-btn[data-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            setTransformMode(btn.dataset.mode);
        });
    });

    // Delete button
    document.getElementById('btn-delete').addEventListener('click', () => {
        if (state.selectedObject) removeObject(state.selectedObject);
    });

    // Properties panel inputs
    setupPropertyInputs();

    // Scene orientation controls
    setupSceneOrientationControls();
}

function setupPropertyInputs() {
    // Name
    document.getElementById('prop-name').addEventListener('change', (e) => {
        if (state.selectedObject) {
            state.selectedObject.userData.name = e.target.value;
            updateObjectList();
        }
    });

    // Text
    document.getElementById('prop-text').addEventListener('change', (e) => {
        if (state.selectedObject) {
            state.selectedObject.userData.text = e.target.value;
            updateTextPanelTexture(state.selectedObject);
        }
    });

    // Position
    ['x', 'y', 'z'].forEach(axis => {
        document.getElementById(`prop-pos-${axis}`).addEventListener('change', (e) => {
            if (state.selectedObject) {
                state.selectedObject.position[axis] = parseFloat(e.target.value) || 0;
            }
        });
    });

    // Rotation
    ['x', 'y', 'z'].forEach(axis => {
        document.getElementById(`prop-rot-${axis}`).addEventListener('change', (e) => {
            if (state.selectedObject) {
                state.selectedObject.rotation[axis] = THREE.MathUtils.degToRad(parseFloat(e.target.value) || 0);
            }
        });
    });

    // Scale
    ['x', 'y', 'z'].forEach(axis => {
        document.getElementById(`prop-scale-${axis}`).addEventListener('change', (e) => {
            if (state.selectedObject) {
                const val = parseFloat(e.target.value) || 0.01;
                state.selectedObject.scale[axis] = Math.max(0.01, val);
            }
        });
    });

    // Color
    document.getElementById('prop-color').addEventListener('input', (e) => {
        if (state.selectedObject) {
            updateObjectColor(state.selectedObject, e.target.value);
        }
    });

    // Opacity
    document.getElementById('prop-opacity').addEventListener('change', (e) => {
        if (state.selectedObject) {
            updateObjectOpacity(state.selectedObject, parseFloat(e.target.value) || 0.85);
        }
    });
}

// ============================================
//  Scene Orientation Controls
// ============================================
function setupSceneOrientationControls() {
    // Sliders — apply rotation in real-time as user drags
    ['x', 'y', 'z'].forEach(axis => {
        const slider = document.getElementById(`scene-rot-${axis}`);
        const valLabel = document.getElementById(`scene-rot-${axis}-val`);

        slider.addEventListener('input', () => {
            valLabel.textContent = `${slider.value}°`;
            applySceneOrientation();
        });
    });

    // Quick flip buttons — toggle 180° and apply instantly
    document.getElementById('btn-flip-x').addEventListener('click', () => flipAxis('x'));
    document.getElementById('btn-flip-y').addEventListener('click', () => flipAxis('y'));
    document.getElementById('btn-flip-z').addEventListener('click', () => flipAxis('z'));

    // Apply button (also triggers real-time apply)
    document.getElementById('btn-apply-orientation').addEventListener('click', () => {
        applySceneOrientation();
        showToast('Orientación aplicada', 'success');
    });

    // Reset button
    document.getElementById('btn-reset-orientation').addEventListener('click', () => {
        resetSceneOrientation();
        showToast('Orientación restablecida', 'info');
    });
}

function flipAxis(axis) {
    const slider = document.getElementById(`scene-rot-${axis}`);
    const current = parseInt(slider.value);
    // Toggle between 0 and 180
    const newVal = (current === 0) ? 180 : (Math.abs(current) === 180) ? 0 : ((current + 180 + 180) % 360) - 180;
    slider.value = newVal;
    document.getElementById(`scene-rot-${axis}-val`).textContent = `${newVal}°`;
    // Apply immediately (real-time, no reload)
    applySceneOrientation();
}

function setTransformMode(mode) {
    state.currentTransformMode = mode;
    state.transformControls.setMode(mode);

    // Update toolbar buttons
    document.querySelectorAll('.toolbar-btn[data-mode]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === mode);
    });
}

function onWindowResize() {
    const container = document.getElementById('canvas-container');
    const w = container.clientWidth;
    const h = container.clientHeight;
    state.camera.aspect = w / h;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(w, h);
}

function onViewportClick(event) {
    // Don't process if interacting with transform controls or just finished moving them
    if (state.transformControls.dragging || state.justFinishedDragging) return;

    const container = document.getElementById('canvas-container');
    const rect = container.getBoundingClientRect();
    state.mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    state.mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    state.raycaster.setFromCamera(state.mouse, state.camera);

    // Get all meshes from scene objects
    const meshes = [];
    state.sceneObjects.forEach(obj => {
        obj.traverse((child) => {
            if (child.isMesh) meshes.push(child);
        });
    });

    const intersects = state.raycaster.intersectObjects(meshes, false);

    if (intersects.length > 0) {
        // Find the parent group
        let target = intersects[0].object;
        while (target.parent && !target.userData.id) {
            target = target.parent;
        }
        if (target.userData.id) {
            selectObject(target);
        }
    } else {
        deselectObject();
    }
}

function onKeyDown(event) {
    // Don't capture when typing in inputs
    if (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA') return;

    switch (event.key.toLowerCase()) {
        case 'g':
            setTransformMode('translate');
            break;
        case 'r':
            setTransformMode('rotate');
            break;
        case 's':
            setTransformMode('scale');
            break;
        case 'delete':
        case 'backspace':
            if (state.selectedObject) removeObject(state.selectedObject);
            break;
        case 'escape':
            deselectObject();
            break;
    }
}

function onBodyDrop(event) {
    event.preventDefault();
    const file = event.dataTransfer?.files[0];
    if (file && (file.name.endsWith('.splat') || file.name.endsWith('.ply') || file.name.endsWith('.ksplat'))) {
        loadSplatScene(file, false);
    }
}

// ============================================
//  Import / Export Scene
// ============================================
function saveScene() {
    if (typeof JSZip === 'undefined') {
        showToast('Error crítico: JSZip no está cargado', 'error');
        return;
    }

    const sceneData = {
        version: "2.0",
        timestamp: new Date().toISOString(),
        splatSource: state.splatSource ? { ...state.splatSource } : null,
        sceneOrientation: {
            x: parseFloat(document.getElementById('scene-rot-x').value) || 0,
            y: parseFloat(document.getElementById('scene-rot-y').value) || 0,
            z: parseFloat(document.getElementById('scene-rot-z').value) || 0
        },
        objects: state.sceneObjects.map(obj => {
            const ud = { ...obj.userData };
            delete ud.canvas;
            delete ud.texture;
            delete ud.mainMesh;
            delete ud.borderMesh;
            
            return {
                userData: ud,
                position: { x: obj.position.x, y: obj.position.y, z: obj.position.z },
                rotation: { x: obj.rotation.x, y: obj.rotation.y, z: obj.rotation.z },
                scale: { x: obj.scale.x, y: obj.scale.y, z: obj.scale.z }
            };
        })
    };

    const zip = new JSZip();

    showLoading('Empaquetando proyecto (esto es rápido y eficiente)...');

    if (sceneData.splatSource && sceneData.splatSource.type === 'file' && state.originalSplatFile) {
        // En lugar de codificar algo enorme a un string de JSON (que rompe la memoria),
        // lo inyectamos como archivo binario directamente al .zip.
        zip.file(state.originalSplatFile.name, state.originalSplatFile);
        sceneData.splatSource.embeddedFile = state.originalSplatFile.name;
    }

    zip.file("scene.json", JSON.stringify(sceneData));

    zip.generateAsync({ type: "blob", compression: "STORE" }) // STORE: sin comprimir para mayor velocidad/menor RAM
        .then(function(content) {
            const urlObj = URL.createObjectURL(content);
            const a = document.createElement('a');
            a.href = urlObj;
            a.download = "proyecto.splatopen";
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(urlObj);
            
            hideLoading();
            showToast('Proyecto exportado correctamente', 'success');
        })
        .catch(err => {
            console.error(err);
            hideLoading();
            showToast('Error al comprimir el archivo del proyecto', 'error');
        });
}

function loadScene(file) {
    if (file.name.endsWith('.json')) {
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const data = JSON.parse(e.target.result);
                restoreSceneData(data, null);
            } catch(error) {
                console.error('Error parsing JSON:', error);
                showToast('Error al leer el archivo JSON', 'error');
            }
        };
        reader.readAsText(file);
    } else {
        // Zip / Splatopen
        showLoading('Descomprimiendo proyecto (.splatopen)...');
        JSZip.loadAsync(file).then(function(zip) {
            zip.file("scene.json").async("string").then(function(jsonStr) {
                try {
                    const data = JSON.parse(jsonStr);
                    restoreSceneData(data, zip);
                } catch(e) {
                    hideLoading();
                    showToast('Archivo scene.json corrupto dentro del paquete', 'error');
                }
            });
        }).catch(err => {
            hideLoading();
            showToast('No se pudo leer el archivo .splatopen', 'error');
        });
    }
}

function restoreSceneData(data, zip) {
    if (!data.version) throw new Error("JSON inválido");

    showLoading('Restaurando objetos...');

    const objectsToRemove = [...state.sceneObjects];
    objectsToRemove.forEach(obj => removeObject(obj));
    state.objectIdCounter = 0; 
    
    if (data.splatSource) {
        if (data.splatSource.type === 'url' && data.splatSource.url) {
            document.getElementById('splat-url').value = data.splatSource.url;
            loadSplatScene(data.splatSource.url, true);
        } else if (data.splatSource.type === 'file' && data.splatSource.embeddedFile && zip) {
            // Extraer el PLY que estaba en el ZIP (ultra optimizado!)
            showLoading('Cargando fondo PLY (resolviendo memoria local)...');
            zip.file(data.splatSource.embeddedFile).async("blob").then(function(blob) {
                const plyFile = new File([blob], data.splatSource.embeddedFile, { type: "application/octet-stream" });
                loadSplatScene(plyFile, true); // True: no reiniciar rotación!
            }).catch(e => {
                hideLoading();
                showToast(`No se encontro el PLY dentro del paquete`, 'error');
            });
        } else if (data.splatSource.type === 'file') {
            showToast(`Nota: Originalmente tenías cargado "${data.splatSource.name}". Por favor cárgalo manualmente.`, 'info');
        }
    }

    if (data.sceneOrientation) {
        document.getElementById('scene-rot-x').value = data.sceneOrientation.x;
        document.getElementById('scene-rot-y').value = data.sceneOrientation.y;
        document.getElementById('scene-rot-z').value = data.sceneOrientation.z;
        document.getElementById('scene-rot-x-val').textContent = `${data.sceneOrientation.x}°`;
        document.getElementById('scene-rot-y-val').textContent = `${data.sceneOrientation.y}°`;
        document.getElementById('scene-rot-z-val').textContent = `${data.sceneOrientation.z}°`;
        applySceneOrientation();
    }

    if (data.objects && Array.isArray(data.objects)) {
        data.objects.forEach(objData => {
            let newObj = null;
            const ud = objData.userData;
            switch(ud.type) {
                case 'text': newObj = createTextPanel(ud.text, ud.color); break;
                case 'card': newObj = createInfoCard(ud.text, ud.lines || [''], ud.color); break;
                case 'arrow': newObj = createArrow(ud.color); break;
                case 'sphere': newObj = createSphere(ud.color); break;
                case 'cube': newObj = createCube(ud.color); break;
                case 'plane': newObj = createPlane(ud.color); break;
                case 'obj':
                    if (ud.objString) {
                        const loader = new OBJLoader();
                        const object = loader.parse(ud.objString);
                        const box = new THREE.Box3().setFromObject(object);
                        const center = box.getCenter(new THREE.Vector3());
                        const size = box.getSize(new THREE.Vector3());
                        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
                        const scale = 1.0 / maxDim;
                        object.scale.set(scale, scale, scale);
                        object.position.sub(center.multiplyScalar(scale));
                        
                        newObj = new THREE.Group();
                        newObj.add(object);
                        
                        object.traverse((child) => {
                            if (child.isMesh) {
                                child.material = new THREE.MeshStandardMaterial({
                                    color: new THREE.Color(ud.color),
                                    roughness: 0.4,
                                    metalness: 0.2,
                                    side: THREE.DoubleSide
                                });
                            }
                        });
                        newObj.userData = ud;
                    } else {
                        newObj = createCube('#ef4444');
                        newObj.userData.name = `[Modelo .obj externo: ${ud.name}]`;
                    }
                    break;
            }

            if (newObj) {
                newObj.position.set(objData.position.x, objData.position.y, objData.position.z);
                newObj.rotation.set(objData.rotation.x, objData.rotation.y, objData.rotation.z);
                newObj.scale.set(objData.scale.x, objData.scale.y, objData.scale.z);
                
                if (ud.type !== 'obj') newObj.userData.name = ud.name;
                const opacity = ud.opacity !== undefined ? ud.opacity : 1.0;
                updateObjectOpacity(newObj, opacity);
                
                addObjectToScene(newObj);
            }
        });
    }

    // loadSplatScene manages its own independent loading spinner
    // So we just toast object restoration success and hide our local modal
    hideLoading();
    showToast('Objetos restaurados correctamente', 'success');
}

// ============================================
//  Animation Loop
// ============================================
function animate() {
    requestAnimationFrame(animate);
    state.orbitControls.update();
    state.renderer.render(state.scene, state.camera);
}

// ============================================
//  Start
// ============================================
init();
