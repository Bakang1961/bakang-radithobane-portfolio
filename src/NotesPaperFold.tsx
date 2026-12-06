'use client';

import { useEffect, useRef } from 'react';

const title = 'A letter to the reader';
const salutation = 'Dear reader,';
const paragraphs = [
  'Thank you for spending a little of your day here. I started these notes because the moments that teach me the most rarely make it into a finished project. They happen when I ask a better question, go back to an assumption, or finally understand why something broke.',
  'I want to share what I learn along the way. Each week, I’ll write about building software, understanding how people work, or making sense of a stubborn problem. I hope something here helps you get unstuck or gives you a question worth asking on your next project.',
];
const closing = 'Thanks for reading,';
const signature = 'Bakang Radithobane';

// The supplied two-hinge paper mesh and front/back lighting passes.
const vertexShader = `
uniform float uProgress;
uniform float uFold1;      // 1.0 (folded inside) -> 0.0 (open flat) for Fold 1
uniform float uFold2;      // 1.0 (folded inside) -> 0.0 (open flat) for Fold 2
uniform vec2 uPaperSize;   // width, height

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vCreaseDist;

const float PI = 3.14159265358979323846;

void main() {
    vUv = uv;
    vec3 pos = position;
    vec3 norm = normal;

    float h = uPaperSize.y;
    float L = h / 3.0;   // Height of each third
    float c1 = h / 6.0;  // Upper crease line (+H/6)
    float c2 = -h / 6.0; // Lower crease line (-H/6)

    // Fold angles (from ~178 deg when folded inside to 0 deg when flat open)
    float theta1 = uFold1 * 3.10;
    float theta2 = uFold2 * 3.10;

    // Strict physical layer offsets:
    // When folded: Middle Panel is the outer front cover (z = +0.030).
    // Bottom Panel is tucked inside between Top (z = 0) and Middle (z = +0.015).
    float midThickness = 0.030 * uFold1;
    float botThickness = 0.015 * uFold2;

    // 1. TOP PANEL (pos.y >= c1): Flat and upright at the top
    if (pos.y >= c1) {
        norm = normal;
        pos.z = 0.0;
    }
    // 2. MIDDLE PANEL (c2 <= pos.y < c1): Outer cover flap
    else if (pos.y >= c2) {
        float d1 = c1 - pos.y;
        float cos1 = cos(theta1);
        float sin1 = sin(theta1);

        pos.y = c1 - d1 * cos1;
        pos.z = d1 * sin1 + midThickness;

        norm.x = normal.x;
        norm.y = sin1;
        norm.z = cos1;
    }
    // 3. BOTTOM PANEL (pos.y < c2): Tucked inside flap
    else {
        float d2 = c2 - pos.y;
        float totalAngle = theta1 + theta2;

        float cos1 = cos(theta1);
        float sin1 = sin(theta1);
        float cosTot = cos(totalAngle);
        float sinTot = sin(totalAngle);

        pos.y = c1 - L * cos1 - d2 * cosTot;
        pos.z = L * sin1 + d2 * sinTot + botThickness;

        norm.x = normal.x;
        norm.y = sinTot;
        norm.z = cosTot;
    }

    // Distance to nearest fold crease for soft contact shadows
    float dist1 = abs(position.y - c1);
    float dist2 = abs(position.y - c2);
    vCreaseDist = min(dist1, dist2);

    // Subtle tactile paper curl at edges
    float curl = sin(position.x * 2.5) * cos(position.y * 2.0) * 0.003 * (1.0 - uProgress);
    pos.z += curl;

    vNormal = normalize(normalMatrix * norm);
    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;

    gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

/**
 * GLSL Front Fragment Shader: Clean high-key editorial stationery.
 */
const frontFragmentShader = `
vec4 renderFront(sampler2D frontTex, vec2 uv, vec3 normal, vec3 worldPos, float creaseDist, vec3 lightPos) {
    vec4 texColor = texture2D(frontTex, uv);

    vec3 N = normalize(normal);
    vec3 L = normalize(vec3(0.4, 0.8, 2.5));

    // High-key paper lighting (always bright, warm, and legible; never ash grey)
    float diff = max(dot(N, L), 0.0);
    float paperLight = diff * 0.08 + 0.94;

    // Subtle soft ambient occlusion along the fold creases
    float creaseShadow = smoothstep(0.0, 0.12, creaseDist);
    float foldAO = mix(0.88, 1.0, creaseShadow);

    vec3 color = texColor.rgb * paperLight * foldAO;
    return vec4(color, texColor.a);
}
`;

/**
 * GLSL Back Fragment Shader: Clean tactile stationery back face.
 */
const backFragmentShader = `
vec4 renderBack(sampler2D backTex, vec2 uv, vec3 normal, vec3 worldPos, float creaseDist, vec3 lightPos) {
    vec2 backUv = vec2(1.0 - uv.x, uv.y);
    vec4 texColor = texture2D(backTex, backUv);

    vec3 N = normalize(-normal);
    vec3 L = normalize(vec3(0.4, 0.8, 2.5));

    float diff = max(dot(N, L), 0.0);
    float paperLight = diff * 0.08 + 0.94;

    float creaseShadow = smoothstep(0.0, 0.11, creaseDist);
    float foldAO = mix(0.88, 1.0, creaseShadow);

    vec3 color = texColor.rgb * paperLight * foldAO;
    return vec4(color, texColor.a);
}
`;

/**
 * Unified double-sided fragment shader selecting front or back pass via gl_FrontFacing
 */
const mainFragmentShader = `
uniform sampler2D uFrontTexture;
uniform sampler2D uBackTexture;
uniform vec3 uLightPos;
uniform float uProgress;
uniform float uFold1;
uniform float uFold2;

varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vWorldPos;
varying float vCreaseDist;

${frontFragmentShader}
${backFragmentShader}

void main() {
    bool isFront = gl_FrontFacing;

    // Safety guard: In Three.js PlaneGeometry, vUv.y < 0.333 is the BOTTOM panel (pos.y < c2).
    // When the bottom panel is folded inside (uFold2 > 0.15 and uFold1 > 0.15),
    // ensure its front-facing text is never rendered on the outside of the folded paper.
    if (isFront && vUv.y < 0.333 && uFold2 > 0.15 && uFold1 > 0.15) {
        isFront = false;
    }

    if (isFront) {
        gl_FragColor = renderFront(uFrontTexture, vUv, vNormal, vWorldPos, vCreaseDist, uLightPos);
    } else {
        gl_FragColor = renderBack(uBackTexture, vUv, vNormal, vWorldPos, vCreaseDist, uLightPos);
    }
}
`;

const paperWidth = 2.4;
const paperHeight = 3.4;

function drawParagraph(ctx: CanvasRenderingContext2D, text: string, y: number) {
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (line && ctx.measureText(next).width > 1070) {
      ctx.fillText(line, 165, y);
      y += 64;
      line = word;
    } else {
      line = next;
    }
  }
  ctx.fillText(line, 165, y);
  return y + 116;
}

function drawPaper(front: boolean) {
  const paper = document.createElement('canvas');
  paper.width = 1400;
  paper.height = 2000;
  const ctx = paper.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = front ? '#fbf9f5' : '#f7f5f0';
  ctx.fillRect(0, 0, paper.width, paper.height);
  ctx.strokeStyle = 'rgba(24, 24, 24, 0.055)';
  ctx.lineWidth = 2;
  for (const crease of [paper.height / 3, paper.height * 2 / 3]) {
    ctx.beginPath();
    ctx.moveTo(0, crease);
    ctx.lineTo(paper.width, crease);
    ctx.stroke();
  }
  if (front) {
    ctx.fillStyle = '#201a16';
    ctx.font = 'italic 67px Georgia, serif';
    ctx.fillText(title, 165, 231);
    ctx.font = '48px Georgia, serif';
    ctx.fillText(salutation, 165, 361);
    let y = 470;
    for (const paragraph of paragraphs) y = drawParagraph(ctx, paragraph, y);
    ctx.fillText(closing, 165, y);
    ctx.fillStyle = '#8e341b';
    ctx.font = 'bold 49px Georgia, serif';
    ctx.fillText(signature, 165, y + 77);
  }
  return paper;
}

function mountFold(
  wrapper: HTMLDivElement,
  stage: HTMLDivElement,
  canvas: HTMLCanvasElement,
  motion: MediaQueryList,
  THREE: typeof import('three'),
  gsap: typeof import('gsap').default,
  ScrollTrigger: typeof import('gsap/ScrollTrigger').ScrollTrigger,
) {
  let renderer: InstanceType<typeof THREE.WebGLRenderer>;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  } catch {
    return;
  }

  const makeTexture = (face: boolean) => {
    const paper = drawPaper(face);
    if (!paper) return null;
    const texture = new THREE.CanvasTexture(paper);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  };
  const front = makeTexture(true);
  const back = makeTexture(false);
  if (!front || !back) {
    front?.dispose();
    back?.dispose();
    renderer.dispose();
    return;
  }

  gsap.registerPlugin(ScrollTrigger);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  const geometry = new THREE.PlaneGeometry(paperWidth, paperHeight, 48, 160);
  const uniforms = {
    uProgress: { value: 0 },
    uFold1: { value: 1 },
    uFold2: { value: 1 },
    uPaperSize: { value: new THREE.Vector2(paperWidth, paperHeight) },
    uFrontTexture: { value: front },
    uBackTexture: { value: back },
    uLightPos: { value: new THREE.Vector3(1.2, 2.5, 4) },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: mainFragmentShader, uniforms, side: THREE.DoubleSide,
  });
  const paper = new THREE.Mesh(geometry, material);
  scene.add(paper);
  const ease = gsap.parseEase('power2.inOut');

  function draw(progress: number) {
    uniforms.uProgress.value = progress;
    uniforms.uFold1.value = 1 - ease(THREE.MathUtils.clamp((progress - 0.05) / 0.47, 0, 1));
    uniforms.uFold2.value = 1 - ease(THREE.MathUtils.clamp((progress - 0.48) / 0.44, 0, 1));
    paper.position.y = THREE.MathUtils.lerp(-0.95, 0, progress);
    paper.rotation.set((1 - progress) * 0.12, (1 - progress) * -0.06, (1 - progress) * 0.02);
    renderer.render(scene, camera);
  }

  wrapper.dataset.motion = 'ready';
  function resize() {
    if (!stage) return;
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const vertical = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const fillX = aspect < 1 ? 0.86 : 0.85;
    const fillY = aspect < 1 ? 0.82 : 0.76;
    camera.aspect = aspect;
    camera.position.z = Math.max(paperWidth / (aspect * vertical * fillX), paperHeight / (vertical * fillY));
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    draw(uniforms.uProgress.value);
  }

  resize();
  // A tween supplies the reference's damped scrub and renders only while moving.
  const timeline = { progress: 0 };
  const tween = gsap.fromTo(timeline, { progress: 0 }, {
    progress: 1,
    ease: 'none',
    onUpdate: () => draw(timeline.progress),
    scrollTrigger: {
      trigger: stage,
      start: 'top top',
      end: () => '+=' + Math.round(window.innerHeight * 2.2),
      pin: true,
      scrub: 1,
      anticipatePin: 1,
      invalidateOnRefresh: true,
    },
  });
  const refresh = requestAnimationFrame(() => tween.scrollTrigger?.refresh());

  function onMotionChange(event: MediaQueryListEvent) {
    if (event.matches) stop();
  }

  let active = true;
  function stop() {
    if (!active) return;
    active = false;
    cancelAnimationFrame(refresh);
    window.removeEventListener('resize', resize);
    canvas?.removeEventListener('webglcontextlost', stop);
    motion.removeEventListener('change', onMotionChange);
    tween.scrollTrigger?.kill();
    tween.kill();
    geometry.dispose();
    material.dispose();
    front?.dispose();
    back?.dispose();
    renderer.dispose();
    if (wrapper) delete wrapper.dataset.motion;
  }

  window.addEventListener('resize', resize);
  canvas.addEventListener('webglcontextlost', stop);
  motion.addEventListener('change', onMotionChange);
  return stop;
}

export default function NotesPaperFold() {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrapper = wrapperRef.current;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!wrapper || !stage || !canvas || motion.matches) return;

    let cancelled = false;
    let stop: (() => void) | undefined;
    void Promise.all([import('three'), import('gsap'), import('gsap/ScrollTrigger')])
      .then(([three, { default: animation }, { ScrollTrigger: trigger }]) => {
        if (!cancelled && !motion.matches) {
          stop = mountFold(wrapper, stage, canvas, motion, three, animation, trigger);
        }
      })
      .catch(() => {
        delete wrapper.dataset.motion;
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, []);

  return (
    <div ref={wrapperRef} className="notes-fold">
      <div className="notes-fold-intro" aria-hidden="true">
        <p>{title}</p>
        <span>Scroll to unfold the letter</span>
      </div>
      <div ref={stageRef} className="notes-fold-stage" aria-hidden="true">
        <canvas ref={canvasRef} />
      </div>
      <section className="notes-letter page-width" aria-labelledby="letter-title">
        <h1 id="letter-title">{title}</h1>
        <p>{salutation}</p>
        {paragraphs.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
        <p className="notes-letter-signature">{closing}<br /><strong>{signature}</strong></p>
      </section>
    </div>
  );
}
